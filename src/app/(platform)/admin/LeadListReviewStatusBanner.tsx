"use client";

import { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "@/lib/firebaseClient";

export type LeadListReview = {
  status: "pending" | "approved" | "declined";
  reviewId: string;
  internalOnly: boolean;
  actorType: "customer" | "internal_preview" | "";
  decidedByName: string;
  declineReason: string;
  decidedAtMs: number;
};

const EMPTY: LeadListReview | null = null;

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function millis(value: unknown): number {
  if (value && typeof value === "object" && "toMillis" in value && typeof value.toMillis === "function") {
    return value.toMillis();
  }
  return 0;
}

export function useLeadListReview(organisationId?: string, workspaceId?: string) {
  const [review, setReview] = useState<LeadListReview | null>(EMPTY);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    setReview(null);
    setLoadError(false);
    if (!organisationId || !workspaceId) return;

    return onSnapshot(
      doc(db, "Organisation", organisationId, "WorkSpace", workspaceId),
      (snap) => {
        const raw = snap.data()?.leadListReview;
        if (!raw || typeof raw !== "object") {
          setReview(null);
          return;
        }
        const data = raw as Record<string, unknown>;
        const status = asText(data.status);
        if (!["pending", "approved", "declined"].includes(status)) {
          setReview(null);
          return;
        }
        setReview({
          status: status as LeadListReview["status"],
          reviewId: asText(data.reviewId),
          internalOnly: data.internalOnly === true,
          actorType: asText(data.actorType) === "customer" ? "customer" :
            asText(data.actorType) === "internal_preview" ? "internal_preview" : "",
          decidedByName: asText(data.decidedByName),
          declineReason: asText(data.declineReason),
          decidedAtMs: millis(data.decidedAt),
        });
        setLoadError(false);
      },
      () => { setLoadError(true); setReview(null); },
    );
  }, [organisationId, workspaceId]);

  return { review, loadError };
}

/** Operational-only banner: reflects an authenticated, stored decision, never an email click. */
export default function LeadListReviewStatusBanner({
  organisationId,
  workspaceId,
}: {
  organisationId?: string;
  workspaceId?: string;
}) {
  const { review, loadError } = useLeadListReview(organisationId, workspaceId);
  if (loadError || !review) return null;

  const approved = review.status === "approved";
  const declined = review.status === "declined";
  const background = approved ? "#edf9f0" : declined ? "#fff0f0" : "#f5f5f5";
  const foreground = approved ? "#177447" : declined ? "#b42318" : "#575757";
  const title = approved ? "Lead list approved" : declined ? "Lead list declined" : "Waiting for lead list approval";
  const isPreview = review.actorType === "internal_preview" || review.internalOnly;
  const subtitle = review.status === "pending"
    ? (review.internalOnly ? "Email sent to the internal address only. No customer decision yet." : "The customer has not responded yet.")
    : (isPreview ? "Internal preview only. This is not a customer decision."
      : `Customer decision recorded${review.decidedByName ? ` by ${review.decidedByName}` : ""}.`);
  const timestamp = review.decidedAtMs
    ? new Date(review.decidedAtMs).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
    : "";

  return (
    <div role="status" aria-live="polite" style={{
      border: `1px solid ${approved ? "#c2ebce" : declined ? "#f4cbcb" : "#e2e2e2"}`,
      borderRadius: 12, padding: "14px 18px", marginBottom: 20,
      background, color: foreground, display: "flex", alignItems: "flex-start", gap: 12,
      fontFamily: "inherit", textAlign: "left",
    }}>
      <span aria-hidden="true" style={{ fontSize: 19, lineHeight: "22px", flexShrink: 0 }}>
        {approved ? "✓" : declined ? "×" : "◷"}
      </span>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontSize: 14, fontWeight: 700 }}>
          {isPreview && review.status !== "pending" ? "Internal preview · " : ""}{title}
        </div>
        <div style={{ fontSize: 12, lineHeight: "19px", marginTop: 3, color: "#535353" }}>
          {subtitle}{timestamp ? ` · ${timestamp}` : ""}
        </div>
        {declined && review.declineReason ? (
          <div style={{ marginTop: 8, fontSize: 13, color: "#7a2020", whiteSpace: "pre-wrap" }}>
            {isPreview ? "Preview feedback" : "Customer feedback"}: {review.declineReason}
          </div>
        ) : null}
      </div>
    </div>
  );
}
