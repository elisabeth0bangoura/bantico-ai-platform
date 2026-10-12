"use client";

import React, { useEffect, useMemo, useState } from "react";
import { getFunctions, httpsCallable } from "firebase/functions";
import { auth, db } from "@/lib/firebaseClient";
import { doc, getDoc } from "firebase/firestore";
import { Check, RefreshCw, Sparkles, X } from "lucide-react";

type Decision = "keep" | "check" | "remove";
type Evidence = { currentRole?: string; currentEmployer?: string; roleFit?: string; organizationFit?: string; geographyFit?: string; geographyEvidence?: string };
// source "rule" = a hard rule changed the AI's Keep to Remove; reason then names the rule.
type Result = { id: string; decision: Decision; reason: string; source?: "ai" | "rule"; rule?: string | null; aiDecision?: Decision; evidence?: Evidence };
type Requirements = {
  summary: string;
  industries: string[];
  locations: string[];
  decisionMakers: string[];
  exclude: string[];
  goal: string;
};
type Review = { criteria: Requirements; results: Result[]; total: number; reviewedAt: number };
type Lead = { id: string; displayName?: string; username?: string; headline?: string; jobTitle?: string; companyName?: string; location?: string; platform?: string; outreachStatus?: string; excluded?: boolean };
type Props = { open: boolean; onClose: () => void; organisationId: string; workspaceId: string; leads: Lead[] };
type Reply = { chat?: string; review?: Review | null; removed?: string[]; skipped?: string[] };
const tones: Record<Decision, { label: string; className: string }> = {
  keep: { label: "Keep", className: "bg-[#eaf8ef] text-[#177245]" },
  check: { label: "Check", className: "bg-[#fff5df] text-[#8a6200]" },
  remove: { label: "Remove", className: "bg-[#fceeee] text-[#ad3838]" },
};
const FIT_LABELS: Record<string, string> = {
  decision_maker: "Decision-maker", influencer: "Influencer", not_a_buyer: "Not a buyer", no_identifiable_role: "No clear role",
  target_customer_type: "Target organization", vendor_or_service_provider: "Vendor / provider", association_or_nonprofit_body: "Association",
  unrelated_industry: "Unrelated industry", in_target: "In target area", outside_target: "Outside target area",
};
const evidenceChips = (e?: Evidence) => [e?.roleFit, e?.organizationFit, e?.geographyFit]
  .map(v => (v ? FIT_LABELS[v] : "")).filter(Boolean);
const formatError = (err: unknown) => {
  const e = err as { message?: string; details?: string };
  return e?.message || "Something went wrong. Please try again.";
};

export default function LeadQualityReview({ open, onClose, organisationId, workspaceId, leads }: Props) {
  const [chat, setChat] = useState("");
  const [review, setReview] = useState<Review | null>(null);
  const [busy, setBusy] = useState<"" | "loading" | "reviewing" | "removing">("");
  const [removingId, setRemovingId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<"all" | Decision>("remove");
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [hrEnabled, setHrEnabled] = useState(false);
  const [hrLoading, setHrLoading] = useState(false);
  const [hrAuditBusy, setHrAuditBusy] = useState(false);
  const [hrAuditNotice, setHrAuditNotice] = useState("");
  const [hrAuditError, setHrAuditError] = useState("");
  const workspaceKey = `${organisationId}/${workspaceId}`;
  const callable = (action: string, args: Record<string, unknown> = {}) => {
    const fn = httpsCallable<Record<string, unknown>, Reply>(
      getFunctions(auth.app, "europe-west3"),
      "reviewLinkedInLeadQuality",
      { timeout: 540000 },
    );
    return fn({ action, organisationId, workspaceId, ...args });
  };
  useEffect(() => {
    if (!open || !organisationId || !workspaceId) return;
    let active = true;
    setBusy("loading");
    setError("");
    setNotice("");
    setReview(null);
    setChat("");
    setDismissed([]);
    void callable("load")
      .then(({ data }) => {
        if (!active) return;
        setChat(data.chat || "");
        setReview(data.review || null);
      })
      .catch((err) => { if (active) setError(formatError(err)); })
      .finally(() => { if (active) setBusy(""); });
    return () => { active = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, workspaceKey]);
  // This is a workspace-specific option set in Knowledge, OFF by default.
  // The HR action is deliberately located here with other lead-review actions.
  useEffect(() => {
    if (!open || !organisationId || !workspaceId) return;
    let active = true;
    setHrEnabled(false);
    setHrLoading(true);
    setHrAuditNotice("");
    setHrAuditError("");
    void getDoc(doc(db, "Organisation", organisationId, "WorkSpace", workspaceId))
      .then((snapshot) => {
        if (active) setHrEnabled(snapshot.data()?.linkedinDiscoveryFilters?.requireNoInternalHr === true);
      })
      .catch((err) => {
        if (active) setHrAuditError(`Could not load the HR filter setting: ${formatError(err)}`);
      })
      .finally(() => { if (active) setHrLoading(false); });
    return () => { active = false; };
  }, [open, workspaceKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy && !hrAuditBusy) onClose(); };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, onClose, busy, hrAuditBusy]);

  const indexed = useMemo(() => new Map(leads.map(l => [l.id, l])), [leads]);
  const results = useMemo(() => (review?.results || []).filter(r => (["keep", "check", "remove"] as string[]).includes(r.decision) && !dismissed.includes(r.id)), [review, dismissed]);
  const counts = useMemo(() => ({ keep: results.filter(r => r.decision === "keep").length,
    check: results.filter(r => r.decision === "check").length,
    remove: results.filter(r => r.decision === "remove").length }), [results]);
  const visible = useMemo(() => results.filter(r => tab === "all" || r.decision === tab), [results, tab]);

  const runReview = async () => {
    if (!chat.trim() || busy) return;
    setError(""); setNotice(""); setBusy("reviewing");
    try {
      const { data } = await callable("review", { chat: chat.trim() });
      if (!data.review) throw new Error("The review returned no results.");
      setReview(data.review); setDismissed([]); setTab("remove");
      setNotice(`Reviewed ${data.review.total} existing LinkedIn leads. Nothing was deleted or sent.`);
    } catch (err) { setError(formatError(err)); }
    finally { setBusy(""); }
  };
  // Fast, deterministic cleanup for known generic employers. Unlike the
  // AI review, this checks CURRENT companyName in Firestore before excluding.
  const excludeStealth = async () => {
    if (busy || removingId) return;
    const confirmed = window.confirm(
      'Exclude ALL unsent LinkedIn leads in this workspace whose current employer is listed as "Stealth Startup", "Stealth Mode", or another generic stealth placeholder?\n\nThis blocks outreach but does not permanently delete the records. Already contacted or queued leads will be skipped.',
    );
    if (!confirmed) return;
    setError(""); setNotice(""); setBusy("removing");
    try {
      const { data } = await callable("excludeStealth", { confirm: true });
      const removed = Array.isArray(data.removed) ? data.removed : [];
      const skipped = Array.isArray(data.skipped) ? data.skipped : [];
      setDismissed(prev => [...new Set([...prev, ...removed])]);
      setNotice(`${removed.length} Stealth Startup leads excluded from outreach.${skipped.length ? ` ${skipped.length} skipped (contacted, queued, or changed).` : ""} The leads list may take a moment to refresh.`);
    } catch (err) { setError(formatError(err)); }
    finally { setBusy(""); }
  };
  // Bulk HR screening is *optional* and only runs for the selected customer.
  // This callable only checks existing unsent LinkedIn leads; it never sends outreach.
  const runExistingLeadHrAudit = async () => {
    if (busy || hrAuditBusy || !hrEnabled || !organisationId || !workspaceId) return;
    if (!window.confirm(
      "Check existing unsent LinkedIn leads for internal HR / People / Talent / Recruiting employees?\n\nCompanies with current internal HR staff will be excluded. Leads without enough evidence are held. No outreach will be sent."
    )) return;
    setHrAuditBusy(true);
    setHrAuditError("");
    setHrAuditNotice("");
    try {
      const fn = httpsCallable<
        { organisationId: string; workspaceId: string; confirm: boolean },
        { examined: number; excluded: number; noPublicHrFound: number; unknown: number;
          skipped: number; remainingNotExamined: number }
      >(getFunctions(auth.app, "europe-west3"), "auditLinkedInInternalHr", { timeout: 540000 });
      const { data } = await fn({ organisationId, workspaceId, confirm: true });
      setHrAuditNotice(
        `Checked ${data.examined} unsent prospects. ${data.excluded} excluded (HR found), ` +
        `${data.noPublicHrFound} with no public HR match, ${data.unknown} held for missing evidence.` +
        (data.skipped ? ` ${data.skipped} skipped.` : "") +
        (data.remainingNotExamined ? ` ${data.remainingNotExamined} still pending.` : "")
      );
    } catch (err) {
      setHrAuditError(formatError(err));
    } finally {
      setHrAuditBusy(false);
    }
  };

  const removeSelected = async (ids: string[]) => {
    if (!ids.length || busy || removingId) return;
    const confirmed = window.confirm(`Remove ${ids.length} suggested ${ids.length === 1 ? "lead" : "leads"} from outreach? This excludes them in Firestore but does not permanently delete them.`);
    if (!confirmed) return;
    setError(""); setNotice("");
    if (ids.length === 1) setRemovingId(ids[0]); else setBusy("removing");
    try {
      const { data } = await callable("exclude", { leadIds: ids });
      const removed = Array.isArray(data.removed) ? data.removed : [];
      const skipped = Array.isArray(data.skipped) ? data.skipped : [];
      setDismissed(prev => [...new Set([...prev, ...removed])]);
      setNotice(`${removed.length} removed from outreach.${skipped.length ? ` ${skipped.length} skipped (already contacted, queued, or unavailable).` : ""}`);
    } catch (err) { setError(formatError(err)); }
    finally { setBusy(""); setRemovingId(""); }
  };
  if (!open) return null;
  const disabled = Boolean(busy || removingId || hrAuditBusy);
  const btnBase = "inline-flex items-center justify-center gap-2 rounded-full px-4 py-2.5 text-[13px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-40";
  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/40 p-3" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !disabled) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-label="Lead quality review" className="flex h-[min(92dvh,920px)] w-full max-w-[860px] flex-col overflow-hidden rounded-[14px] border border-[#e8e8e8] bg-white text-[#181925] shadow-2xl">
        <header className="flex shrink-0 items-center justify-between border-b border-black/10 px-6 py-4">
          <div className="flex items-center gap-2"><Sparkles size={19}/><h2 className="m-0 text-[19px] font-semibold">Lead quality review</h2></div>
          <button onClick={onClose} disabled={disabled} aria-label="Close" className="rounded-full bg-[#f4f4f4] p-2 hover:bg-[#eaeaea] disabled:opacity-40"><X size={18}/></button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <p className="mb-4 text-[13px] leading-5 text-[#676767]">Paste the entire customer email or chat. Bantico will extract the latest agreed targeting and compare it with the LinkedIn leads already saved in this workspace. It will not search LinkedIn or send messages.</p>
          <label htmlFor="bantico-customer-chat" className="mb-2 block text-[13px] font-semibold">Customer conversation</label>
          <textarea id="bantico-customer-chat" value={chat} onChange={(e) => setChat(e.target.value)} disabled={disabled} rows={6} maxLength={60000} placeholder="Paste the full Reddit conversation, email thread, or customer instructions here..." className="block w-full resize-y rounded-[9px] border border-black/10 bg-[#fafafa] px-3 py-3 text-[13px] leading-5 text-[#242424] outline-none focus:border-black/30" />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-[#8b8b8b]">Saved when you run a review, so you won't need to paste it again next time. {chat.length.toLocaleString()}/60,000 characters.</span>
            <button onClick={() => void runReview()} disabled={disabled || chat.trim().length < 30} className={`${btnBase} bg-black text-white hover:bg-black/80`}>
              {busy === "reviewing" ? <RefreshCw size={15} className="animate-spin"/> : <Sparkles size={15}/>}{busy === "reviewing" ? "Reviewing…" : "Review existing leads"}
            </button>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-black/10 bg-[#fafafa] px-3 py-3">
            <p className="m-0 max-w-[450px] text-[12px] leading-5 text-[#666]">Need to clean up generic employers? Exclude all unsent Stealth Startup leads without running AI quality review.</p>
            <button type="button" onClick={() => void excludeStealth()} disabled={disabled} className={`${btnBase} border border-[#e6b3b3] bg-[#fceeee] text-[#a63838] hover:bg-[#f8dddd]`}>
              {busy === "removing" ? "Excluding…" : "Exclude Stealth Startup leads"}
            </button>
          </div>
          {hrEnabled && !hrLoading ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-black/10 bg-[#fafafa] px-3 py-3">
              <div className="max-w-[470px]">
                <p className="m-0 text-[12px] font-semibold text-[#333]">Company HR screening</p>
                <p className="m-0 mt-1 text-[12px] leading-5 text-[#666]">Check existing unsent LinkedIn leads for current internal HR staff. Uses this customer's saved optional HR filter.</p>
              </div>
              <button type="button" onClick={() => void runExistingLeadHrAudit()} disabled={disabled} className={`${btnBase} bg-black text-white hover:bg-black/80`}>
                {hrAuditBusy ? <RefreshCw size={15} className="animate-spin"/> : <Sparkles size={15}/>}
                {hrAuditBusy ? "Checking companies…" : "Check existing unsent leads"}
              </button>
              {hrAuditNotice && <p role="status" className="w-full text-[12px] leading-5 text-[#226544]">{hrAuditNotice}</p>}
              {hrAuditError && <p role="alert" className="w-full text-[12px] leading-5 text-red-700">{hrAuditError}</p>}
            </div>
          ) : null}
          {!hrEnabled && hrAuditError && <p role="alert" className="mt-3 text-[12px] text-red-700">{hrAuditError}</p>}
          {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-[12px] text-red-700">{error}</p>}
          {notice && <p className="mt-4 rounded-lg bg-[#f2f7f4] p-3 text-[12px] text-[#226544]">{notice}</p>}
          {busy === "loading" && <p className="mt-4 text-[13px] text-[#777]">Loading the saved customer conversation…</p>}
          {review ? <>
            <div className="mt-6 rounded-lg border border-black/10 bg-[#fafafa] p-4">
              <div className="mb-1 text-[12px] font-semibold">What the customer wants</div>
              <p className="m-0 text-[13px] leading-5 text-[#5e5e5e]">{review.criteria?.summary || "See the customer conversation above."}</p>
              <p className="mt-2 text-[12px] text-[#777]">{[...(review.criteria?.industries || []), ...(review.criteria?.locations || [])].join(" · ")}</p>
            </div>
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-2">
                {(["remove", "check", "keep", "all"] as const).map(v => <button key={v} type="button" onClick={() => setTab(v)} className={`rounded-full border px-3 py-1.5 text-[12px] ${tab === v ? "border-black bg-black text-white" : "border-black/10 bg-white text-[#666] hover:bg-[#f6f6f6]"}`}>
                  {v === "all" ? "All" : tones[v].label} ({v === "all" ? results.length : counts[v]})
                </button>)}
              </div>
              <button type="button" onClick={() => void removeSelected(results.filter(r => r.decision === "remove").map(r => r.id))} disabled={disabled || !counts.remove} className={`${btnBase} bg-[#fceeee] text-[#a63838] hover:bg-[#f8dddd]`}>
                {busy === "removing" ? "Removing…" : `Remove all suggested (${counts.remove})`}
              </button>
            </div>
            <p className="mt-2 text-[11px] text-[#999]">Keep = qualified with available evidence. Check = required details still need verification. Remove = confirmed mismatch. Only explicit Remove actions exclude leads; contacted or queued leads cannot be removed here.</p>
            <div className="mt-3 overflow-hidden rounded-[9px] border border-black/10">
              {visible.length ? visible.map(r => {
                const lead = indexed.get(r.id);
                return <div key={r.id} className="flex flex-wrap items-center gap-3 border-b border-black/[0.07] px-4 py-3 last:border-0">
                  <div className="min-w-[180px] flex-1">
                    <div className="text-[13px] font-semibold">{lead?.displayName || lead?.username || "LinkedIn lead"}</div>
                    <div className="mt-0.5 text-[12px] text-[#777]">{lead?.headline || [lead?.jobTitle, lead?.companyName].filter(Boolean).join(" · ") || "Profile details unavailable"}</div>
                    <div className="mt-1 text-[12px] leading-5 text-[#5e5e5e]">{r.reason}</div>
                    {(r.source === "rule" || evidenceChips(r.evidence).length > 0) && <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {r.source === "rule" && <span className="rounded-full bg-[#f1ecfb] px-2 py-0.5 text-[10.5px] font-medium text-[#5b3fa0]">Rule override</span>}
                      {evidenceChips(r.evidence).map(c => <span key={c} className="rounded-full bg-[#f4f4f4] px-2 py-0.5 text-[10.5px] text-[#666]">{c}</span>)}
                    </div>}
                  </div>
                  <span className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${tones[r.decision].className}`}>{tones[r.decision].label}</span>
                  {r.decision === "remove" && <button type="button" disabled={disabled} onClick={() => void removeSelected([r.id])} className="rounded-full border border-black/10 px-3 py-1.5 text-[12px] text-black hover:bg-[#f6f6f6] disabled:opacity-40">{removingId === r.id ? "Removing…" : "Remove"}</button>}
                </div>;
              }) : <p className="p-5 text-center text-[13px] text-[#999]">No leads in this category.</p>}
            </div>
          </> : null}
        </div>
        <footer className="shrink-0 border-t border-black/10 px-6 py-3 text-[11px] text-[#858585]">Quality review is optional and does not change Unipile discovery, customer approval, or outreach.</footer>
      </section>
    </div>
  );
}
