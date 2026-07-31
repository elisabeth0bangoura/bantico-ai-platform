"use client";

import React from "react";
import { createPortal } from "react-dom";
import { Loader2, MoreHorizontal, Trash2 } from "lucide-react";
import { deleteDoc, doc } from "firebase/firestore";
import { useSearchParams } from "next/navigation";

import { auth, db } from "@/lib/firebaseClient";

const BRAND_RED = "#FF3B30";

type DeleteOutreachListButtonProps = {
  ownerUidForReads: string;
  projectId?: string | null;
  outreachListId: string;
  listName?: string | null;
  disabled?: boolean;
  className?: string;
  variant?: "menuItem" | "icon";
  onDeleted?: () => void;
  onBeforeOpen?: () => void;
};

function clsx(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

function cleanText(value: unknown): string {
  return String(value ?? "").trim();
}

function cleanId(value: unknown): string {
  if (Array.isArray(value)) return cleanId(value[0]);

  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;

    return (
      cleanId(record.id) ||
      cleanId(record.projectIdForReads) ||
      cleanId(record.projectId) ||
      cleanId(record.currentProjectId) ||
      cleanId(record.selectedProjectId) ||
      cleanId(record.outreachListId) ||
      cleanId(record.listId) ||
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
    raw === "." ||
    raw === ".." ||
    raw === "/" ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "false" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function getStoredProjectId() {
  if (typeof window === "undefined") return "";

  const keys = [
    "projectIdForReads",
    "projectId",
    "selectedProjectId",
    "currentProjectId",
    "activeProjectId",
    "bantico:selectedProjectId",
  ];

  for (const key of keys) {
    const value = cleanId(window.localStorage.getItem(key));
    if (value) return value;
  }

  return "";
}

async function deleteOutreachListFromFirebase(body: {
  ownerUidForReads: string;
  projectId: string;
  outreachListId: string;
}) {
  const user = auth.currentUser;

  if (!user) {
    throw new Error("Please sign in again before deleting this outreach list.");
  }

  if (!body.ownerUidForReads) {
    throw new Error("No workspace selected.");
  }

  if (!body.projectId) {
    throw new Error("No project selected.");
  }

  if (!body.outreachListId) {
    throw new Error("No outreach list selected.");
  }

  const listRef = doc(
    db,
    "businesses",
    body.ownerUidForReads,
    "Projects",
    body.projectId,
    "OutreachLists",
    body.outreachListId,
  );

  await deleteDoc(listRef);

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("bantico:outreach-list-deleted", {
        detail: {
          ownerUidForReads: body.ownerUidForReads,
          projectId: body.projectId,
          outreachListId: body.outreachListId,
          firestorePath: `businesses/${body.ownerUidForReads}/Projects/${body.projectId}/OutreachLists/${body.outreachListId}`,
        },
      }),
    );
  }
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
        className,
      )}
    >
      {children}
    </button>
  );
}

function TapAgainDeleteButton({
  onComplete,
  targetName,
  disabled = false,
  loading = false,
}: {
  onComplete: () => void;
  targetName?: string;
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

  const cleanTargetName = cleanText(targetName);
  const finalDeleteLabel = cleanTargetName
    ? `Delete ${cleanTargetName}`
    : "Delete list";
  const loadingLabel = cleanTargetName
    ? `Deleting ${cleanTargetName}...`
    : "Deleting...";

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
    ? loadingLabel
    : tapCount >= REQUIRED_TAPS - 1
      ? finalDeleteLabel
      : "Tap again";

  return (
    <button
      type="button"
      disabled={disabled || loading}
      onClick={handleClick}
      className="relative flex h-11 w-full cursor-pointer select-none items-center justify-center overflow-hidden rounded-full bg-[#FFE9E7] px-5 text-sm font-medium text-[#D93025] transition-all active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
      title={finalDeleteLabel}
    >
      <div
        className="absolute bottom-0 left-0 top-0 rounded-full transition-[width] duration-200 ease-out"
        style={{
          width: `${progress}%`,
          background: BRAND_RED,
        }}
      />

      <span
        className="absolute inset-0 z-20 flex min-w-0 items-center justify-center px-4 text-white transition-[clip-path] duration-200 ease-out"
        style={{
          clipPath: `inset(0px ${rightClip} 0px 0px)`,
          WebkitClipPath: `inset(0px ${rightClip} 0px 0px)`,
        }}
      >
        {loading ? (
          <Loader2 className="mr-2 h-4 w-4 shrink-0 animate-spin" />
        ) : null}
        <span className="min-w-0 truncate">{label}</span>
      </span>

      <span className="relative z-10 flex min-w-0 items-center justify-center px-4">
        {loading ? (
          <Loader2 className="mr-2 h-4 w-4 shrink-0 animate-spin" />
        ) : null}
        <span className="min-w-0 truncate">{label}</span>
      </span>
    </button>
  );
}

function DeleteOutreachListModal({
  open,
  loading,
  error,
  listName,
  onClose,
  onDelete,
}: {
  open: boolean;
  loading: boolean;
  error: string;
  listName?: string | null;
  onClose: () => void;
  onDelete: () => void;
}) {
  const [mounted, setMounted] = React.useState(false);

  const cleanListName = cleanText(listName);
  const title = cleanListName
    ? `You are about to delete ${cleanListName}`
    : "You are about to delete this outreach list";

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
                Delete list
              </span>

              <h2 className="text-center text-xl font-medium leading-tight text-[#181925]">
                {title}
              </h2>

              <p className="max-w-xs text-center text-[15px] leading-snug text-[#666666]">
                <strong className="font-medium text-[#181925]">
                  This action cannot be undone.
                </strong>{" "}
                This will delete the list from:
              </p>

              <div className="max-w-[300px] rounded-[14px] bg-black/[0.04] px-3 py-2 text-center text-[12px] font-medium leading-5 text-[#777]">
                businesses / user / Projects / project / OutreachLists / list
              </div>

              {cleanListName ? (
                <div className="mt-1 max-w-[280px] truncate rounded-full bg-black/[0.04] px-3 py-1 text-sm font-medium text-[#666666]">
                  {cleanListName}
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
                targetName={cleanListName}
                onComplete={onDelete}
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

export default function DeleteOutreachListButton({
  ownerUidForReads,
  projectId,
  outreachListId,
  listName,
  disabled = false,
  className,
  variant = "menuItem",
  onDeleted,
  onBeforeOpen,
}: DeleteOutreachListButtonProps) {
  const searchParams = useSearchParams();

  const [open, setOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");

  const resolvedOwnerUidForReads = cleanId(ownerUidForReads);
  const resolvedProjectId = React.useMemo(() => {
    return (
      cleanId(projectId) ||
      cleanId(searchParams.get("projectIdForReads")) ||
      cleanId(searchParams.get("projectId")) ||
      getStoredProjectId()
    );
  }, [projectId, searchParams]);

  const resolvedOutreachListId = cleanId(outreachListId);
  const resolvedListName = cleanText(listName);

  async function handleConfirmDelete() {
    setError("");

    if (!resolvedOwnerUidForReads) {
      setError("No workspace selected.");
      return;
    }

    if (!resolvedProjectId) {
      setError("No project selected. The list is saved under Projects/{projectId}.");
      return;
    }

    if (!resolvedOutreachListId) {
      setError("No outreach list selected.");
      return;
    }

    try {
      setLoading(true);

      await deleteOutreachListFromFirebase({
        ownerUidForReads: resolvedOwnerUidForReads,
        projectId: resolvedProjectId,
        outreachListId: resolvedOutreachListId,
      });

      setOpen(false);
      onDeleted?.();
    } catch (deleteError) {
      console.error("Failed to delete outreach list:", deleteError);
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : "Could not delete this outreach list. Please try again.",
      );
    } finally {
      setLoading(false);
    }
  }

  function handleOpen(event: React.MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();

    if (disabled || loading) return;

    onBeforeOpen?.();
    setError("");
    setOpen(true);
  }

  const deleteLabel = resolvedListName
    ? `Delete ${resolvedListName}`
    : "Delete outreach list";

  return (
    <>
      {variant === "icon" ? (
        <button
          type="button"
          disabled={disabled || loading}
          onClick={handleOpen}
          className={clsx(
            "flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[#A8A8A8] transition hover:bg-white hover:text-[#181925] active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50",
            className,
          )}
          aria-label={deleteLabel}
          title={deleteLabel}
        >
          <MoreHorizontal className="h-3.5 w-3.5" strokeWidth={2.1} />
        </button>
      ) : (
        <button
          type="button"
          disabled={disabled || loading}
          onClick={handleOpen}
          className={clsx(
            "flex h-[34px] w-full items-center gap-2.5 px-3 text-left text-[13px] font-medium text-[#D04545] hover:bg-[#FFF5F5] disabled:cursor-not-allowed disabled:opacity-50",
            className,
          )}
          aria-label={deleteLabel}
          title={deleteLabel}
        >
          <Trash2 className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 truncate">{deleteLabel}</span>
        </button>
      )}

      <DeleteOutreachListModal
        open={open}
        loading={loading}
        error={error}
        listName={resolvedListName}
        onClose={() => {
          if (loading) return;
          setOpen(false);
        }}
        onDelete={handleConfirmDelete}
      />
    </>
  );
}