"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { getFunctions, httpsCallable } from "firebase/functions";
import { auth } from "@/lib/firebaseClient";
import { useLeadListReview } from "./LeadListReviewStatusBanner";

type Decision = "approve" | "decline";

export default function LeadListDecisionPanel({
  organisationId,
  workspaceId,
}: {
  organisationId?: string;
  workspaceId?: string;
}) {
  const params = useSearchParams();
  const action = params.get("leadListAction");
  const decision: Decision | null = action === "approve" || action === "decline" ? action : null;
  const reviewId = params.get("reviewId") || "";
  const expectedOrg = params.get("approvalOrgId") || "";
  const expectedWorkspace = params.get("approvalWorkspaceId") || "";
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const { review, loadError } = useLeadListReview(organisationId, workspaceId);

  useEffect(() => { setResult(""); setError(""); setReason(""); }, [action, reviewId, organisationId, workspaceId]);
  if (!decision) return null;

  const wrongWorkspace = Boolean(expectedOrg && expectedWorkspace &&
    (expectedOrg !== organisationId || expectedWorkspace !== workspaceId));
  const oldLink = Boolean(review && reviewId && review.reviewId !== reviewId);
  const alreadyDecided = Boolean(review && review.status !== "pending" && review.reviewId === reviewId);

  const submit = async () => {
    if (!organisationId || !workspaceId || !reviewId || wrongWorkspace || busy || oldLink || alreadyDecided) return;
    if (decision === "decline" && reason.trim().length < 3) {
      setError("Please explain what you would like changed.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const callable = httpsCallable<{
        organisationId: string; workspaceId: string; reviewId: string; decision: Decision; reason: string;
      }, { status: string; actorType: string }>(getFunctions(auth.app, "europe-west3"), "submitLeadListReviewDecision");
      const response = await callable({ organisationId, workspaceId, reviewId, decision, reason: reason.trim() });
      setResult(response.data.actorType === "internal_preview"
        ? `Internal preview saved as ${response.data.status}. This does not count as customer approval.`
        : `Your list has been ${response.data.status}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save your decision. Please retry.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Lead list decision" style={{
      border: "1px solid #dedede", background: "#fafafa", borderRadius: 12,
      padding: "18px 20px", marginBottom: 24, color: "#171717",
    }}>
      <div style={{ fontSize: 16, fontWeight: 700 }}>
        {decision === "approve" ? "Approve your lead list" : "Request changes to your lead list"}
      </div>
      <p style={{ fontSize: 13, lineHeight: "20px", color: "#626262", marginTop: 6 }}>
        {decision === "approve"
          ? "Review the leads below first. Confirm only when you're happy with the list. Approval will not automatically start outreach."
          : "Tell us what needs changing. Your feedback will be saved for the Bantico team."}
      </p>
      {decision === "decline" ? (
        <textarea aria-label="Changes requested" placeholder="What would you like us to change?"
          value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1500} rows={3}
          style={{ display: "block", marginTop: 12, padding: 12, width: "100%", maxWidth: 600,
            font: "inherit", fontSize: 13, borderRadius: 8, border: "1px solid #ccc", background: "white" }} />
      ) : null}
      {wrongWorkspace ? <p style={{ color: "#b42318", marginTop: 10, fontSize: 13 }}>
        This email is for another customer base. Switch to that customer base before responding.
      </p> : null}
      {(!reviewId || (!expectedOrg && !expectedWorkspace)) ? <p style={{ color: "#b42318", marginTop: 10, fontSize: 13 }}>
        This is an older email link. Please use the latest lead-list notification.
      </p> : null}
      {oldLink ? <p style={{ color: "#b42318", marginTop: 10, fontSize: 13 }}>
        A newer lead list was sent. Please use the latest email.
      </p> : null}
      {alreadyDecided ? <p style={{ color: "#177447", marginTop: 10, fontSize: 13 }}>
        This list has already been {review?.status}.
      </p> : null}
      {loadError ? <p style={{ color: "#b42318", marginTop: 10, fontSize: 13 }}>Unable to load approval status.</p> : null}
      {error ? <p role="alert" style={{ color: "#b42318", marginTop: 10, fontSize: 13 }}>{error}</p> : null}
      {result ? <p role="status" style={{ color: "#177447", marginTop: 10, fontSize: 13 }}>{result}</p> : null}
      <button type="button" onClick={() => void submit()}
        disabled={busy || !!result || !reviewId || !expectedOrg || !expectedWorkspace || wrongWorkspace || oldLink || alreadyDecided || loadError || !review}
        style={{ display: "inline-block", marginTop: 13, border: 0, borderRadius: 999, padding: "10px 18px",
          color: "#fff", background: decision === "approve" ? "#177447" : "#b42318",
          fontSize: 13, fontWeight: 600, cursor: busy ? "wait" : "pointer", opacity: busy ? .6 : 1 }}>
        {busy ? "Saving…" : decision === "approve" ? "Confirm approval" : "Submit changes"}
      </button>
    </section>
  );
}
