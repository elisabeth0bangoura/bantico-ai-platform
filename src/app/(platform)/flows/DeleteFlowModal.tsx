"use client";

import React from "react";
import { createPortal } from "react-dom";
import { Loader2 } from "lucide-react";

type DeleteFlowModalProps = {
  open: boolean;
  flowName?: string | null;
  loading?: boolean;
  onClose: () => void;
  onDelete: () => void | Promise<void>;
};

const BRAND_RED = "#FF3B30";
const BRAND_RED_SOFT = "#FFE9E7";

function SoftButton({
  children,
  onClick,
  disabled = false,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="select-none flex h-11 w-full items-center justify-center gap-2 rounded-full bg-black/[0.04] px-5 text-sm font-medium text-[#666666] transition-all hover:bg-black/[0.07] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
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
      ? "Delete flow"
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

export default function DeleteFlowModal({
  open,
  flowName,
  loading = false,
  onClose,
  onDelete,
}: DeleteFlowModalProps) {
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
    <div
      className="fixed inset-0 z-[9999999]"
      onMouseDown={() => {
        if (!loading) {
          onClose();
        }
      }}
    >
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/15 backdrop-blur-[2px]" />

      {/* Scroll container */}
      <div className="absolute inset-0 overflow-y-auto">
        <div className="flex min-h-[100dvh] w-full items-center justify-center px-4 py-8">
          {/* Modal */}
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-flow-title"
            className="grid w-full max-w-[360px] gap-4 rounded-3xl bg-white shadow-[0_16px_45px_rgba(0,0,0,0.12),0_1px_3px_rgba(0,0,0,0.06)] outline-none"
            onMouseDown={(event) => {
              event.stopPropagation();
            }}
          >
            <div className="flex flex-col items-center gap-2.5 px-6 pb-0 pt-6 text-center">
              <span className="flex h-6 items-center justify-center rounded-full bg-black/[0.04] px-2 text-sm font-medium text-[#999999]">
                Delete flow
              </span>

              <h2
                id="delete-flow-title"
                className="text-center text-xl font-medium leading-tight text-[#181925]"
              >
                You are about to delete this flow
              </h2>

              <p className="max-w-xs text-center text-[15px] leading-snug text-[#666666]">
                <strong className="font-medium text-[#181925]">
                  This action cannot be undone.
                </strong>{" "}
                The automation flow will be permanently removed.
              </p>

              {flowName ? (
                <div className="mt-1 max-w-[280px] truncate rounded-full bg-black/[0.04] px-3 py-1 text-sm font-medium text-[#666666]">
                  {flowName}
                </div>
              ) : null}
            </div>

            <div className="grid grid-cols-1 gap-3 px-6 pb-6 sm:grid-cols-2">
              <SoftButton onClick={onClose} disabled={loading}>
                Cancel
              </SoftButton>

              <TapAgainDeleteButton
                onComplete={() => void onDelete()}
                disabled={loading}
                loading={loading}
              />
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
