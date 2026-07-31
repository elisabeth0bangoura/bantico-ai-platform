"use client";

import React from "react";
import { createPortal } from "react-dom";
import { Loader2 } from "lucide-react";
import { doc, serverTimestamp, updateDoc } from "firebase/firestore";

import { db } from "@/lib/firebaseClient";

const BRAND_RED = "#FF3B30";

type PauseEmailSequenseButtonProps = {
  open: boolean;

  ownerUidForReads: string;
  projectId: string;
  sequenceId: string;

  sequenceTitle?: string | null;
  recipientName?: string | null;
  sequenceEnabled?: boolean;

  disabled?: boolean;

  onClose: () => void;
  onCompleted?: () => void;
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
      cleanId(record.sequenceId) ||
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

function TapAgainPauseButton({
  onComplete,
  disabled = false,
  loading = false,
  isResume = false,
}: {
  onComplete: () => void;
  disabled?: boolean;
  loading?: boolean;
  isResume?: boolean;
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
    ? isResume
      ? "Resuming..."
      : "Pausing..."
    : tapCount >= REQUIRED_TAPS - 1
      ? isResume
        ? "Resume sequence"
        : "Pause sequence"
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

export default function PauseEmailSequenseButton({
  open,
  ownerUidForReads,
  projectId,
  sequenceId,
  sequenceTitle,
  recipientName,
  sequenceEnabled = true,
  disabled = false,
  onClose,
  onCompleted,
}: PauseEmailSequenseButtonProps) {
  const [mounted, setMounted] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");

  const resolvedOwnerUidForReads = cleanId(ownerUidForReads);
  const resolvedProjectId = cleanId(projectId);
  const resolvedSequenceId = cleanId(sequenceId);

  const isResume = !sequenceEnabled;
  const targetLabel = [sequenceTitle, recipientName].filter(Boolean).join(" · ");

  React.useEffect(() => {
    if (!open) return;

    const previousOverflow = document.body.style.overflow;
    const previousPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth =
      window.innerWidth - document.documentElement.clientWidth;

    setMounted(true);
    setError("");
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

  async function handlePauseSequence() {
    setError("");

    if (disabled) {
      setError("You do not have permission to update this sequence.");
      return;
    }

    if (!resolvedOwnerUidForReads) {
      setError("No workspace selected.");
      return;
    }

    if (!resolvedProjectId) {
      setError("No project selected.");
      return;
    }

    if (!resolvedSequenceId) {
      setError("No email sequence selected.");
      return;
    }

    try {
      setLoading(true);

      const sequenceRef = doc(
        db,
        "businesses",
        resolvedOwnerUidForReads,
        "Projects",
        resolvedProjectId,
        "EmailSequences",
        resolvedSequenceId
      );

      if (isResume) {
        await updateDoc(sequenceRef, {
          enabled: true,
          pausedAt: null,
          pausedByUid: null,
          resumedAt: serverTimestamp(),
          resumedByUid: resolvedOwnerUidForReads,
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(sequenceRef, {
          enabled: false,
          pausedAt: serverTimestamp(),
          pausedByUid: resolvedOwnerUidForReads,
          resumedAt: null,
          resumedByUid: null,
          updatedAt: serverTimestamp(),
        });
      }

      onCompleted?.();
      onClose();
    } catch (actionError) {
      console.error("Failed to pause/resume email sequence:", actionError);

      setError(
        isResume
          ? "Could not resume this sequence. Please try again."
          : "Could not pause this sequence. Please try again."
      );
    } finally {
      setLoading(false);
    }
  }

  if (!open || !mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-[9999999]">
      <button
        type="button"
        aria-label="Close pause email sequence modal"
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
                {isResume ? "Resume sequence" : "Pause sequence"}
              </span>

              <h2 className="text-center text-xl font-medium leading-tight text-[#181925]">
                {isResume
                  ? "Resume automated emails?"
                  : "Pause automated emails?"}
              </h2>

              <p className="max-w-xs text-center text-[15px] leading-snug text-[#666666]">
                <strong className="font-medium text-[#181925]">
                  This only affects this sequence.
                </strong>{" "}
                {isResume
                  ? "Bantico will allow this sequence to send future automated emails again."
                  : "Bantico will stop future automated emails for this sequence. You can resume it later."}
              </p>

              {targetLabel ? (
                <div className="mt-1 max-w-[280px] truncate rounded-full bg-black/[0.04] px-3 py-1 text-sm font-medium text-[#666666]">
                  {targetLabel}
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

              <TapAgainPauseButton
                onComplete={handlePauseSequence}
                disabled={disabled || loading}
                loading={loading}
                isResume={isResume}
              />
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}