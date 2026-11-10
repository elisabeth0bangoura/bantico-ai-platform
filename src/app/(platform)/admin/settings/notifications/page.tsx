"use client";

/*
 * Settings → Notifications (Supabase settings layout, full width).
 * Approvals: "Approve every list" switch (WorkSpace.leadApproval.mode each_batch | automatic),
 *   saved through setOutreachEmailPreferences (functions/Emails/LeadApprovalBatches.js),
 *   plus the open list waiting for approval and how the last list was decided.
 * Emails: "Weekly report" switch for the open customer base.
 *   Reads  WorkSpace.weeklyOutreachUpdates (enabled, lastSentAt) and ownerEmail live.
 *   Writes through setWeeklyReportPreference (functions/Emails/WeeklyOutreachUpdates.js).
 *   On unless someone switched it off (enabled === false), same rule as the Monday email.
 */

import React, { useEffect, useState } from "react";
import { doc, getDoc, onSnapshot } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";

import { db, functions } from "@/lib/firebaseClient";
import { useWorkspace } from "@/app/(platform)/WorkspaceContext";

type WeeklyState = { enabled: boolean; lastSentMs: number; recipient: string };
type ReviewPerson = {
  id: string; name: string; role: string; company: string; location: string;
  linkedinUrl: string; why: string; companySize: string; companyIndustry: string; approvalStatus: string;
};
type ReviewBatch = {
  id: string; status: string; emailedAtMs: number; emailedTo: string; emailError: string; people: ReviewPerson[];
};
type ApprovalState = {
  awaitingAdmin: boolean;
  everyList: boolean;
  openBatchId: string;
  openCount: number;
  lastApprovedMs: number;
  lastApproved: number;
  lastRemoved: number;
  requestsOnly: boolean | null;
  notes: string;
};

function toMs(value: unknown): number {
  if (!value) return 0;
  if (typeof value === "number") return value < 1e12 ? value * 1000 : value;
  const t = value as { toMillis?: () => number; seconds?: number };
  if (typeof t.toMillis === "function") return t.toMillis();
  return typeof t.seconds === "number" ? t.seconds * 1000 : 0;
}

function Switch({ checked, disabled, onChange, label }: { checked: boolean; disabled?: boolean; onChange: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={[
        "relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b5a5f2]/40 focus-visible:ring-offset-2",
        "disabled:cursor-not-allowed disabled:opacity-50",
        checked ? "bg-[#3ecf8e]" : "bg-[#e4e4e7] hover:bg-[#d4d4d8]",
      ].join(" ")}
    >
      <span
        className={[
          "h-[18px] w-[18px] rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.15)] transition-transform duration-150",
          checked ? "translate-x-[18px]" : "translate-x-[2px]",
        ].join(" ")}
      />
    </button>
  );
}

function Row({ label, hint, children, last = false }: { label: string; hint?: React.ReactNode; children: React.ReactNode; last?: boolean }) {
  return (
    <div className={`flex items-center justify-between gap-6 px-5 py-4 ${last ? "" : "border-b border-[#f0f0f2]"}`}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-[13px] text-[#18181b]">{label}</span>
        {hint ? <span className="text-[12px] leading-[18px] text-[#8a8a91]">{hint}</span> : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export default function NotificationSettingsPage() {
  const workspace = useWorkspace() as { organisationId?: string; workspaceId?: string; loading?: boolean };
  const organisationId = typeof workspace?.organisationId === "string" ? workspace.organisationId : "";
  const workspaceId = typeof workspace?.workspaceId === "string" ? workspace.workspaceId : "";

  const [weekly, setWeekly] = useState<WeeklyState | null>(null);
  const [approval, setApproval] = useState<ApprovalState | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [legacyApprovalOnly, setLegacyApprovalOnly] = useState(false);
  const [notesDraft, setNotesDraft] = useState<string | null>(null);
  // Bantico team only: the list to check before it goes to the customer.
  const [review, setReview] = useState<ReviewBatch | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const openBatchKey = `${approval?.openBatchId || ""}:${approval?.awaitingAdmin ? 1 : 0}`;

  useEffect(() => {
    if (!organisationId || !workspaceId) return;
    let cancelled = false;
    httpsCallable(functions, "getAdminReviewList")({ organisationId, workspaceId })
      .then((res) => {
        if (cancelled) return;
        const data = (res.data || {}) as { isAdmin?: boolean; batch?: ReviewBatch | null };
        setIsAdmin(data.isAdmin === true);
        setReview(data.batch || null);
        setRemoved(new Set());
      })
      .catch(() => { if (!cancelled) { setIsAdmin(false); setReview(null); } });
    return () => { cancelled = true; };
  }, [organisationId, workspaceId, openBatchKey]);

  // Older approval-only workspaces were marked by a fixed agent; they count as
  // "requests only" until the switch is saved once.
  useEffect(() => {
    if (!organisationId || !workspaceId) return;
    getDoc(doc(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Agents", "9TZos679CewPuptJVKwn"))
      .then((snap) => setLegacyApprovalOnly(snap.exists()))
      .catch(() => setLegacyApprovalOnly(false));
  }, [organisationId, workspaceId]);

  // Live: the customer base's weekly report setting.
  useEffect(() => {
    if (!organisationId || !workspaceId) return;
    return onSnapshot(
      doc(db, "Organisation", organisationId, "WorkSpace", workspaceId),
      (snap) => {
        const data = (snap.data() || {}) as Record<string, unknown>;
        const pref = (data.weeklyOutreachUpdates && typeof data.weeklyOutreachUpdates === "object"
          ? data.weeklyOutreachUpdates : {}) as Record<string, unknown>;
        setWeekly({
          enabled: pref.enabled !== false,
          lastSentMs: toMs(pref.lastSentAt),
          recipient: typeof data.ownerEmail === "string" ? data.ownerEmail : "",
        });
        const la = (data.leadApproval && typeof data.leadApproval === "object"
          ? data.leadApproval : {}) as Record<string, unknown>;
        setApproval({
          // No saved choice = every list is approved first (the backend's default too).
          everyList: la.mode !== "automatic",
          openBatchId: typeof la.openBatchId === "string" ? la.openBatchId : "",
          awaitingAdmin: la.openBatchAwaitingAdmin === true,
          openCount: Number(la.openBatchCount || 0),
          lastApprovedMs: toMs(la.lastApprovedAtMs),
          lastApproved: Number(la.lastApprovedCount || 0),
          lastRemoved: Number(la.lastRemovedCount || 0),
          notes: typeof (data.outreachPolicy as Record<string, unknown> | undefined)?.customerNotes === "string"
            ? String((data.outreachPolicy as Record<string, unknown>).customerNotes) : "",
          requestsOnly: (() => {
            const policy = (data.outreachPolicy && typeof data.outreachPolicy === "object"
              ? data.outreachPolicy : {}) as Record<string, unknown>;
            return policy.approvalOnly === true ? true : policy.approvalOnly === false ? false : null;
          })(),
        });
      },
      () => setError("Couldn't load your notification settings."),
    );
  }, [organisationId, workspaceId]);

  async function toggleWeekly() {
    if (!weekly || saving || !organisationId || !workspaceId) return;
    const next = !weekly.enabled;
    setSaving(true);
    setError("");
    setNotice("");
    setWeekly({ ...weekly, enabled: next }); // instant; reverted if saving fails
    try {
      await httpsCallable(functions, "setWeeklyReportPreference")({ organisationId, workspaceId, enabled: next });
      setNotice(next ? "Weekly report turned on." : "Weekly report turned off.");
    } catch (err) {
      setWeekly((current) => (current ? { ...current, enabled: !next } : current));
      const message = err instanceof Error ? err.message : "";
      setError(/not.?found|internal/i.test(message)
        ? "Couldn't save. The setting isn't deployed yet."
        : message || "Couldn't save. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleEveryList() {
    if (!approval || !weekly || saving || !organisationId || !workspaceId) return;
    const next = !approval.everyList;
    setSaving(true);
    setError("");
    setNotice("");
    setApproval({ ...approval, everyList: next });
    try {
      await httpsCallable(functions, "setOutreachEmailPreferences")({
        organisationId,
        workspaceId,
        mode: next ? "each_batch" : "automatic",
        weeklyUpdatesEnabled: weekly.enabled,
      });
      setNotice(next
        ? "You'll approve every list before we send anything."
        : "We'll send requests to people who match your targeting. People we're not sure about still come to you first.");
    } catch (err) {
      setApproval((current) => (current ? { ...current, everyList: !next } : current));
      const message = err instanceof Error ? err.message : "";
      setError(/not.?found|internal/i.test(message)
        ? "Couldn't save. The setting isn't deployed yet."
        : message || "Couldn't save. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  const requestsOnly = approval
    ? (approval.requestsOnly === null ? legacyApprovalOnly : approval.requestsOnly)
    : false;

  async function toggleRequestsOnly() {
    if (!approval || saving || !organisationId || !workspaceId) return;
    const next = !requestsOnly;
    setSaving(true);
    setError("");
    setNotice("");
    setApproval({ ...approval, requestsOnly: next, everyList: next ? true : approval.everyList });
    try {
      await httpsCallable(functions, "setOutreachApprovalOnly")({ organisationId, workspaceId, enabled: next });
      setNotice(next
        ? "You approve every list. Approved people get a connection request without a note, and you write every message yourself."
        : "Messages and follow-ups can be sent for you again.");
    } catch (err) {
      setApproval((current) => (current ? { ...current, requestsOnly: !next } : current));
      const message = err instanceof Error ? err.message : "";
      setError(/not.?found|internal/i.test(message)
        ? "Couldn't save. The setting isn't deployed yet."
        : message || "Couldn't save. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function saveNotes() {
    if (notesDraft === null || saving || !organisationId || !workspaceId) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await httpsCallable(functions, "setCustomerDiscoveryNotes")({ organisationId, workspaceId, notes: notesDraft });
      setNotesDraft(null);
      setNotice("Saved. The next search follows these notes.");
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      setError(/not.?found|internal/i.test(message)
        ? "Couldn't save. The setting isn't deployed yet."
        : message || "Couldn't save. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  function toggleRemoved(id: string) {
    setRemoved((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function sendToCustomer() {
    if (!review || saving || !organisationId || !workspaceId) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const res = await httpsCallable(functions, "releaseLeadApprovalBatch")({
        organisationId, workspaceId, batchId: review.id, removedLeadIds: [...removed],
      });
      const data = (res.data || {}) as { sentCount?: number; sentTo?: string };
      setNotice(data.sentCount
        ? `Sent ${data.sentCount} people to ${data.sentTo || "the customer"}. They answer Yes or No in the email.`
        : "Everyone was removed. Nothing was sent.");
      setReview(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      setError(message || "Couldn't send. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  const lastDecided = approval?.lastApprovedMs
    ? new Date(approval.lastApprovedMs).toLocaleDateString(undefined, { day: "numeric", month: "short" })
    : "";

  const lastSent = weekly?.lastSentMs
    ? new Date(weekly.lastSentMs).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })
    : "";

  return (
    <div className="min-h-screen w-full bg-white text-[#18181b]">
      <div className="w-full px-6 pb-24 pt-12 xl:px-10">
        <div className="flex flex-col gap-1">
          <h1 className="text-[22px] font-medium tracking-[-0.01em]">Notifications</h1>
          <p className="text-[14px] text-[#71717a]">The emails we send you about your outreach</p>
        </div>

        {error ? (
          <div className="mt-6 rounded-lg border border-[#fecdca] bg-[#fef3f2] px-4 py-3 text-[13px] text-[#b42318]">{error}</div>
        ) : null}
        {notice ? (
          <div className="mt-6 rounded-lg border border-[#ececee] bg-white px-4 py-3 text-[13px] text-[#3f3f46]">{notice}</div>
        ) : null}

        <section className="flex flex-col gap-4 pt-10">
          <h2 className="text-[15px] font-medium">Approvals</h2>
          <div className="overflow-hidden rounded-lg border border-[#ececee] bg-white">
            <Row
              label="Approve every list"
              hint={approval?.everyList
                ? "We email you each list of new people. Nobody gets a connection request until you approve them."
                : "We send requests to people who match your targeting. People we're not sure about still come to you first."}
            >
              <Switch
                checked={requestsOnly || (approval?.everyList ?? true)}
                disabled={!approval || !weekly || saving || requestsOnly}
                onChange={() => void toggleEveryList()}
                label="Approve every list"
              />
            </Row>
            <Row
              label="Connection requests only"
              hint={requestsOnly
                ? "Approved people get a connection request without a note. We send no messages, follow-ups or replies. You write those yourself."
                : "Off: after someone accepts, we can send your messages and follow-ups for you."}
            >
              <Switch
                checked={requestsOnly}
                disabled={!approval || saving}
                onChange={() => void toggleRequestsOnly()}
                label="Connection requests only"
              />
            </Row>
            <Row
              label="What to look for"
              hint="Notes from your emails, e.g. “No more YC companies”. New searches also learn from the people you approve and remove."
            >
              <div className="flex w-[360px] max-w-full flex-col items-end gap-2">
                <textarea
                  value={notesDraft ?? approval?.notes ?? ""}
                  onChange={(e) => setNotesDraft(e.target.value)}
                  rows={3}
                  maxLength={1500}
                  disabled={!approval || saving}
                  placeholder="No more YC companies. Prefer companies outside the Bay Area."
                  className="w-full resize-y rounded-md border border-[#e4e4e7] px-3 py-2 text-[13px] text-[#18181b] outline-none placeholder:text-[#a1a1aa] focus:border-[#a1a1aa]"
                />
                {notesDraft !== null && notesDraft !== (approval?.notes ?? "") ? (
                  <button
                    type="button"
                    onClick={() => void saveNotes()}
                    disabled={saving}
                    className="inline-flex h-[30px] items-center rounded-md border border-[#e4e4e7] bg-[#b5a5f2] px-3 text-[13px] font-medium text-[#18181b] shadow-[0_1px_2px_rgba(0,0,0,0.05)] hover:bg-[#a897ec] disabled:opacity-60"
                  >
                    Save
                  </button>
                ) : null}
              </div>
            </Row>
            <Row
              label="Waiting for you"
              hint={approval?.openBatchId
                ? approval.awaitingAdmin
                  ? "Our team is checking a new list. You'll get it by email."
                  : `${approval.openCount} ${approval.openCount === 1 ? "person is" : "people are"} waiting for your approval.`
                : "No list waiting right now."}
              last={!lastDecided}
            >
              {approval?.openBatchId && !approval.awaitingAdmin ? (
                <a
                  href={`/dashboard?approval=${encodeURIComponent(approval.openBatchId)}`}
                  className="inline-flex h-[30px] items-center rounded-md border border-[#e4e4e7] bg-[#b5a5f2] px-3 text-[13px] font-medium text-[#18181b] shadow-[0_1px_2px_rgba(0,0,0,0.05)] hover:bg-[#a897ec]"
                >
                  Review list
                </a>
              ) : (
                <span className="text-[12px] text-[#8a8a91]">—</span>
              )}
            </Row>
            {lastDecided ? (
              <Row label="Last list" hint={`Decided ${lastDecided}.`} last>
                <span className="font-mono text-[12px] text-[#52525b]">
                  <span className="text-[#1f7a52]">{approval?.lastApproved} approved</span>
                  {" · "}
                  {approval?.lastRemoved} removed
                </span>
              </Row>
            ) : null}
          </div>
        </section>

        {isAdmin && review ? (
          <section className="flex flex-col gap-4 pt-10">
            <div className="flex items-end justify-between gap-4">
              <div className="flex flex-col gap-1">
                <h2 className="text-[15px] font-medium">Check before it goes to the customer</h2>
                <p className="text-[13px] text-[#71717a]">
                  {review.status === "awaiting_admin"
                    ? "Only our team sees this. Untick anyone who doesn't fit, then send. The customer answers Yes or No per person in the email."
                    : `Sent${review.emailedTo ? ` to ${review.emailedTo}` : ""}${review.emailedAtMs ? ` on ${new Date(review.emailedAtMs).toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : ""}. Waiting for their answers.`}
                </p>
              </div>
              {review.status === "awaiting_admin" ? (
                <button
                  type="button"
                  onClick={() => void sendToCustomer()}
                  disabled={saving || review.people.length - removed.size <= 0}
                  className="inline-flex h-[30px] shrink-0 items-center rounded-md border border-[#e4e4e7] bg-[#b5a5f2] px-3 text-[13px] font-medium text-[#18181b] shadow-[0_1px_2px_rgba(0,0,0,0.05)] hover:bg-[#a897ec] disabled:opacity-60"
                >
                  Send {review.people.length - removed.size} to customer
                </button>
              ) : null}
            </div>
            <div className="overflow-hidden rounded-lg border border-[#ececee] bg-white">
              {review.people.length ? review.people.map((p, i) => {
                const off = removed.has(p.id);
                const status = p.approvalStatus.toLowerCase();
                return (
                  <div
                    key={p.id}
                    className={`flex items-start gap-3 px-4 py-3 ${i < review.people.length - 1 ? "border-b border-[#f0f0f2]" : ""} ${off ? "opacity-50" : ""}`}
                  >
                    {review.status === "awaiting_admin" ? (
                      <input
                        type="checkbox"
                        checked={!off}
                        onChange={() => toggleRemoved(p.id)}
                        className="mt-1 h-4 w-4 accent-[#3ecf8e]"
                        aria-label={`Keep ${p.name}`}
                      />
                    ) : null}
                    <div className="min-w-0 flex-1">
                      <div className="text-[14px] text-[#18181b]">
                        {p.linkedinUrl ? (
                          <a href={p.linkedinUrl} target="_blank" rel="noopener noreferrer" className="hover:underline">{p.name}</a>
                        ) : p.name}
                      </div>
                      <div className="text-[13px] text-[#71717a]">{[p.role, p.company].filter(Boolean).join(" · ")}</div>
                      {p.why || p.companyIndustry || p.companySize ? (
                        <div className="text-[12px] text-[#8a8a91]">
                          {[p.companyIndustry, p.companySize ? `${p.companySize} employees` : "", p.why].filter(Boolean).join(" · ")}
                        </div>
                      ) : null}
                    </div>
                    {review.status !== "awaiting_admin" && (status === "approved" || status === "rejected") ? (
                      <span className={`inline-flex h-[22px] shrink-0 items-center rounded-full border px-2 text-[11px] font-medium ${status === "approved" ? "border-[#a7e3c4] text-[#1f7a52]" : "border-[#e4e4e7] text-[#71717a]"}`}>
                        {status === "approved" ? "Yes" : "No"}
                      </span>
                    ) : null}
                  </div>
                );
              }) : (
                <div className="px-4 py-3 text-[13px] text-[#8a8a91]">No people in this list.</div>
              )}
            </div>
            {review.emailError ? <p className="text-[12px] text-[#b42318]">{review.emailError}</p> : null}
          </section>
        ) : null}

        <section className="flex flex-col gap-4 pt-10">
          <h2 className="text-[15px] font-medium">Emails</h2>
          <div className="overflow-hidden rounded-lg border border-[#ececee] bg-white">
            <Row
              label="Weekly report"
              hint={
                <>
                  Every Monday while a campaign is running: who we reached, who replied and the message they got.
                  {weekly?.recipient ? <> Sent to <span className="text-[#52525b]">{weekly.recipient}</span>.</> : null}
                  {lastSent ? <> Last sent {lastSent}.</> : null}
                </>
              }
            >
              <Switch
                checked={weekly?.enabled ?? true}
                disabled={!weekly || saving}
                onChange={() => void toggleWeekly()}
                label="Weekly report"
              />
            </Row>
            <Row
              label="Replies and account issues"
              hint="When someone is interested, or your LinkedIn needs attention. These always go out so nothing gets missed."
              last
            >
              <span className="inline-flex h-[22px] items-center rounded-full border border-[#a7e3c4] px-2 text-[11px] font-medium text-[#1f7a52]">
                Always on
              </span>
            </Row>
          </div>
        </section>
      </div>
    </div>
  );
}