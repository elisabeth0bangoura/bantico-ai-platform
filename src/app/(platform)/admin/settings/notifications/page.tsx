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
type ApprovalState = {
  everyList: boolean;
  openBatchId: string;
  openCount: number;
  lastApprovedMs: number;
  lastApproved: number;
  lastRemoved: number;
  requestsOnly: boolean | null;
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
          openCount: Number(la.openBatchCount || 0),
          lastApprovedMs: toMs(la.lastApprovedAtMs),
          lastApproved: Number(la.lastApprovedCount || 0),
          lastRemoved: Number(la.lastRemovedCount || 0),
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
              label="Waiting for you"
              hint={approval?.openBatchId
                ? `${approval.openCount} ${approval.openCount === 1 ? "person is" : "people are"} waiting for your approval.`
                : "No list waiting right now."}
              last={!lastDecided}
            >
              {approval?.openBatchId ? (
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