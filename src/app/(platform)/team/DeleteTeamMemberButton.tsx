"use client";

import React from "react";
import { createPortal } from "react-dom";
import { EllipsisVertical, Loader2 } from "lucide-react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { deleteDoc, doc, writeBatch } from "firebase/firestore";

import { auth, db } from "@/lib/firebaseClient";
import { useBanticoScope } from "@/app/(platform)/BanticoScopeProvider";

type TeamStatus = "pending" | "active";
type TeamRole = "owner" | "admin" | "member" | "client" | string;

type BanticoScopeLike =
  | {
      ownerUidForReads?: string | null;
      ownerUid?: string | null;
      businessId?: string | null;
      workspaceId?: string | null;
      role?: TeamRole | null;
    }
  | null
  | undefined;

type DeleteTeamMemberButtonProps = {
  ownerUidForReads?: string | null;
  workspaceIdForReads?: string | null;

  memberDocId: string;
  memberUid?: string | null;
  memberName?: string | null;
  memberEmail?: string | null;
  memberRole?: TeamRole | null;
  memberStatus: TeamStatus;

  currentRole?: TeamRole | null;
  currentUserUid?: string | null;

  className?: string;
  onDeleted?: () => void;
};

const BRAND_RED = "#FF3B30";

function clsx(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

function cleanId(value: unknown): string {
  if (Array.isArray(value)) return cleanId(value[0]);

  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;

    return (
      cleanId(record.ownerUidForReads) ||
      cleanId(record.ownerUid) ||
      cleanId(record.businessId) ||
      cleanId(record.workspaceId) ||
      cleanId(record.uid) ||
      cleanId(record.memberUid) ||
      cleanId(record.id)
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

function normalizeRole(value: unknown): TeamRole {
  const role = String(value ?? "")
    .trim()
    .toLowerCase();

  if (role === "owner") return "owner";
  if (role === "admin") return "admin";
  if (role === "member") return "member";
  if (role === "client" || role === "read_only") return "client";

  return role || "client";
}

function getInitial(name?: string | null, email?: string | null) {
  const raw = (name || email || "T").trim();
  return raw.charAt(0).toUpperCase() || "T";
}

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
      className="flex h-11 w-full cursor-pointer select-none items-center justify-center rounded-full bg-black/[0.04] px-5 text-sm font-medium text-[#666666] transition-all hover:bg-black/[0.07] disabled:cursor-not-allowed disabled:opacity-60 active:scale-[0.99]"
    >
      {children}
    </button>
  );
}

function TapAgainDeleteButton({
  onComplete,
  disabled = false,
  loading = false,
  label = "Remove",
}: {
  onComplete: () => void;
  disabled?: boolean;
  loading?: boolean;
  label?: string;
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

  const buttonLabel = loading
    ? "Removing..."
    : tapCount >= REQUIRED_TAPS - 1
      ? label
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
        {buttonLabel}
      </span>

      <span className="relative z-10 flex items-center justify-center">
        {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
        {buttonLabel}
      </span>
    </button>
  );
}

function DeleteMemberModal({
  open,
  loading,
  error,
  title,
  confirmTitle,
  confirmDescription,
  displayName,
  initial,
  deleteLabel,
  onClose,
  onDelete,
}: {
  open: boolean;
  loading: boolean;
  error: string;
  title: string;
  confirmTitle: string;
  confirmDescription: string;
  displayName: string;
  initial: string;
  deleteLabel: string;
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
      <div className="absolute inset-0 bg-black/15 backdrop-blur-[2px]" />

      <div
        className="absolute inset-0 overflow-y-auto"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget && !loading) {
            onClose();
          }
        }}
      >
        <div className="flex min-h-[100dvh] w-full items-center justify-center px-4 py-8">
          <div
            role="dialog"
            aria-modal="true"
            className="grid w-full max-w-[360px] gap-4 rounded-3xl bg-white shadow-[0_16px_45px_rgba(0,0,0,0.12),0_1px_3px_rgba(0,0,0,0.06)] outline-none"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="flex flex-col items-center gap-2.5 px-6 pb-0 pt-6 text-center">
              <span className="flex h-6 items-center justify-center rounded-full bg-black/[0.04] px-2 text-sm font-medium text-[#999999]">
                {title}
              </span>

              <div className="mt-1 flex h-10 w-10 items-center justify-center rounded-full bg-[#F5F5F5] text-sm font-medium uppercase text-[#777777]">
                {initial}
              </div>

              <h2 className="max-w-[300px] text-center text-xl font-medium leading-tight text-[#181925]">
                {confirmTitle}
              </h2>

              <p className="max-w-xs text-center text-[15px] leading-snug text-[#666666]">
                <strong className="font-medium text-[#181925]">
                  This action cannot be undone.
                </strong>{" "}
                {confirmDescription}
              </p>

              {displayName ? (
                <div className="mt-1 max-w-[280px] truncate rounded-full bg-black/[0.04] px-3 py-1 text-sm font-medium text-[#666666]">
                  {displayName}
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
                label={deleteLabel}
              />
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

export default function DeleteTeamMemberButton({
  ownerUidForReads,
  workspaceIdForReads,
  memberDocId,
  memberUid,
  memberName,
  memberEmail,
  memberRole,
  memberStatus,
  currentRole,
  currentUserUid,
  className,
  onDeleted,
}: DeleteTeamMemberButtonProps) {
  const scope = useBanticoScope() as BanticoScopeLike;

  const [open, setOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");
  const [user, setUser] = React.useState<User | null>(null);

  React.useEffect(() => {
    return onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
    });
  }, []);

  const resolvedOwnerUidForReads =
    cleanId(ownerUidForReads) ||
    cleanId(scope?.ownerUidForReads) ||
    cleanId(scope?.ownerUid) ||
    cleanId(scope?.businessId) ||
    cleanId(scope?.workspaceId) ||
    cleanId(user?.uid);

  const resolvedWorkspaceId =
    cleanId(workspaceIdForReads) ||
    cleanId(scope?.workspaceId) ||
    cleanId(scope?.businessId) ||
    resolvedOwnerUidForReads;

  const resolvedMemberDocId = cleanId(memberDocId);
  const resolvedMemberUid = cleanId(memberUid) || resolvedMemberDocId;
  const resolvedCurrentUserUid = cleanId(currentUserUid) || cleanId(user?.uid);

  const viewerRole = normalizeRole(currentRole || scope?.role || "client");
  const targetRole = normalizeRole(memberRole || "member");

  const targetIsOwner =
    targetRole === "owner" ||
    (resolvedOwnerUidForReads && resolvedMemberUid === resolvedOwnerUidForReads);

  const canDelete =
    Boolean(
      resolvedCurrentUserUid &&
        resolvedOwnerUidForReads &&
        resolvedWorkspaceId &&
        resolvedMemberDocId
    ) &&
    !targetIsOwner &&
    (viewerRole === "owner" || viewerRole === "admin");

  const displayName =
    memberName?.trim() || memberEmail?.trim() || "this team member";

  const title = memberStatus === "pending" ? "Delete invite" : "Remove member";
  const confirmTitle =
    memberStatus === "pending"
      ? "Delete this team invite?"
      : "Remove this team member?";
  const confirmDescription =
    memberStatus === "pending"
      ? "This will permanently delete the pending invite from this workspace."
      : "This will remove the member from this workspace and revoke their access.";
  const deleteLabel = memberStatus === "pending" ? "Delete invite" : "Remove member";

  async function handleConfirmDelete() {
    setError("");

    if (!resolvedCurrentUserUid) {
      setError("You must be signed in.");
      return;
    }

    if (!resolvedOwnerUidForReads || !resolvedWorkspaceId) {
      setError("No workspace selected.");
      return;
    }

    if (!resolvedMemberDocId) {
      setError("No team member selected.");
      return;
    }

    if (!canDelete) {
      setError("You do not have permission to remove this team member.");
      return;
    }

    try {
      setLoading(true);

      if (memberStatus === "pending") {
        await deleteDoc(
          doc(
            db,
            "businesses",
            resolvedOwnerUidForReads,
            "TeamInvites",
            resolvedMemberDocId
          )
        );
      } else {
        const batch = writeBatch(db);

        batch.delete(
          doc(
            db,
            "businesses",
            resolvedOwnerUidForReads,
            "TeamMembers",
            resolvedMemberDocId
          )
        );

        if (resolvedMemberUid) {
          batch.delete(
            doc(
              db,
              "users",
              resolvedMemberUid,
              "WorkspaceMemberships",
              resolvedWorkspaceId
            )
          );

          if (resolvedWorkspaceId !== resolvedOwnerUidForReads) {
            batch.delete(
              doc(
                db,
                "users",
                resolvedMemberUid,
                "WorkspaceMemberships",
                resolvedOwnerUidForReads
              )
            );
          }
        }

        await batch.commit();
      }

      setOpen(false);

      if (onDeleted) {
        onDeleted();
      }
    } catch (deleteError) {
      console.error("Failed to remove team member/invite:", deleteError);
      setError("Could not remove this item. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={!canDelete}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();

          if (!canDelete) return;

          setError("");
          setOpen(true);
        }}
        title={
          canDelete
            ? memberStatus === "pending"
              ? "Delete invite"
              : "Remove team member"
            : targetIsOwner
              ? "Admins cannot remove the workspace owner"
              : "Only owners and admins can remove team members"
        }
        className={clsx(
          "grid size-7 shrink-0 place-items-center rounded-full text-[#999999] transition-all hover:bg-black/[0.04] hover:text-[#181925] disabled:cursor-not-allowed disabled:opacity-30",
          className
        )}
      >
        <EllipsisVertical size={16} strokeWidth={1.7} />
      </button>

      <DeleteMemberModal
        open={open}
        loading={loading}
        error={error}
        title={title}
        confirmTitle={confirmTitle}
        confirmDescription={confirmDescription}
        displayName={displayName}
        initial={getInitial(memberName, memberEmail)}
        deleteLabel={deleteLabel}
        onClose={() => {
          if (loading) return;
          setOpen(false);
        }}
        onDelete={handleConfirmDelete}
      />
    </>
  );
}