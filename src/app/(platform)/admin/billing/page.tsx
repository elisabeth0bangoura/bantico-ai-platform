"use client";

/*
 * Bantico Billing: what you pay, your payments and receipts, cancel.
 * Everything happens here; Stripe stays in the background.
 * Data: getBillingOverview / setBillingCancellation (functions/Billing/createStripePortalSession.js).
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { httpsCallable } from "firebase/functions";
import { ArrowUpRight, CreditCard, Loader2, Receipt } from "lucide-react";

import { functions } from "@/lib/firebaseClient";
import { useWorkspace } from "@/app/(platform)/WorkspaceContext";

type Plan = {
  kind: "subscription" | "one_time" | "none";
  name: string;
  amount: number;
  currency: string;
  interval: string;
  status: string;
  renewsAt: number;
  endsAt: number;
  cancelScheduled: boolean;
};
type Payment = { id: string; date: number; description: string; amount: number; currency: string; status: string; receiptUrl: string };
type Overview = { plan: Plan; payments: Payment[]; hasPaymentMethod: boolean };

const PROJECT_ID = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
const PORTAL_URL =
  process.env.NEXT_PUBLIC_STRIPE_PORTAL_URL ||
  (PROJECT_ID ? `https://europe-west3-${PROJECT_ID}.cloudfunctions.net/createStripePortalSession` : "");

const money = (amount: number, currency: string) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: currency || "USD", maximumFractionDigits: amount % 1 ? 2 : 0 }).format(amount);
const day = (ms: number) => (ms ? new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");

function errorText(error: unknown) {
  const code = String((error as { code?: string })?.code || "").replace("functions/", "");
  const message = error instanceof Error ? error.message.trim() : "";
  if (code === "not-found" || message.toLowerCase() === "internal") return "Billing isn't reachable right now. Please try again in a moment.";
  if (code === "permission-denied") return "Only the account owner can see billing.";
  return message || "Something went wrong. Please try again.";
}

const CSS = `
.bl{max-width:none;min-height:100vh;background:#fff;padding:32px 40px 120px;color:#171717;font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:13px;line-height:1.5;-webkit-font-smoothing:antialiased}
.bl *{box-sizing:border-box}
.bl h1{font-size:22px;line-height:28px;font-weight:450;letter-spacing:-.02em;margin:0}
.bl h2{font-size:15px;font-weight:500;margin:0 0 12px}
.bl-sub{color:#6f6f6f;margin:4px 0 24px}
.bl-card{border:1px solid #ececee;border-radius:10px;background:#fff;padding:16px 18px}
.bl-plan{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap}
.bl-label{font-family:"Source Code Pro",Menlo,monospace;font-size:11px;letter-spacing:.05em;text-transform:uppercase;color:#8f8f8f}
.bl-name{font-size:15px;font-weight:500;margin-top:4px}
.bl-price{font-size:20px;line-height:28px;margin-top:2px}
.bl-price span{font-size:13px;color:#6f6f6f}
.bl-note{color:#6f6f6f;margin-top:4px}
.bl-pill{display:inline-flex;align-items:center;height:20px;padding:0 7px;border-radius:999px;font-size:11px;font-weight:500;background:#fff;border:1px solid rgba(62,207,142,.6);color:#1f7a52;white-space:nowrap}
.bl-pill[data-tone="amber"]{border-color:rgba(224,150,26,.6);color:#a35d00}
.bl-pill[data-tone="red"]{border-color:rgba(229,72,77,.5);color:#b42318}
.bl-pill[data-tone="grey"]{border-color:#e4e4e7;color:#6f6f6f}
.bl-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}
.bl-btn{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 10px;border:1px solid #dfdfdf;border-radius:6px;background:#fff;color:#171717;font:inherit;font-size:13px;font-weight:500;box-shadow:0 1px 2px rgba(0,0,0,.04);cursor:pointer;text-decoration:none}
.bl-btn:hover{background:#fafafa}
.bl-btn:disabled{opacity:.5;cursor:not-allowed}
.bl-btn[data-danger]{color:#b42318}
.bl-btn[data-primary]{background:#b5a5f2;border-color:#a393ec}
.bl-btn[data-primary]:hover{background:#a897ec}
.bl-confirm{margin-top:14px;padding:12px 14px;border:1px solid #ececee;border-radius:8px;background:#fff}
.bl-confirm p{margin:0 0 10px}
.bl-section{margin-top:32px}
.bl-table{border:1px solid #ececee;border-radius:10px;overflow:hidden;background:#fff}
.bl-row{display:grid;grid-template-columns:120px minmax(0,1fr) 110px 100px 90px;gap:12px;align-items:center;padding:11px 16px;border-top:1px solid #ececee}
.bl-row:first-child{border-top:0}
.bl-head{font-family:"Source Code Pro",Menlo,monospace;font-size:11px;letter-spacing:.05em;text-transform:uppercase;color:#8f8f8f;background:#fff}
.bl-row a{color:#171717;display:inline-flex;align-items:center;gap:3px}
.bl-empty{padding:28px 16px;color:#6f6f6f;text-align:center}
.bl-err{margin-bottom:16px;padding:10px 12px;border-radius:6px;border:1px solid rgba(229,72,77,.3);background:#fff;color:#b42318}
.bl-loading{display:flex;align-items:center;gap:8px;color:#8f8f8f;padding:24px 0}
.bl-spin{animation:bl-spin 1s linear infinite}
@keyframes bl-spin{to{transform:rotate(360deg)}}
@media(max-width:760px){.bl{padding:24px 16px 80px}.bl-row{grid-template-columns:1fr 1fr}.bl-row>:nth-child(2){grid-column:1/-1}.bl-head{display:none}}
`;

export default function BillingPage() {
  const { user, organisationId, workspaceId } = useWorkspace() as {
    user?: { getIdToken: () => Promise<string> } | null;
    organisationId?: string;
    workspaceId?: string;
  };
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);

  const load = useCallback(async () => {
    if (!organisationId || !workspaceId) return;
    setLoading(true);
    setError("");
    try {
      const res = await httpsCallable<{ organisationId: string; workspaceId: string }, Overview>(functions, "getBillingOverview")({ organisationId, workspaceId });
      setData(res.data);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [organisationId, workspaceId]);

  useEffect(() => { void load(); }, [load]);

  const setCancellation = async (action: "cancel" | "resume") => {
    if (!organisationId || !workspaceId || busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await httpsCallable<{ organisationId: string; workspaceId: string; action: string }, { cancelScheduled: boolean; endsAt: number }>(
        functions, "setBillingCancellation",
      )({ organisationId, workspaceId, action });
      setData((cur) => cur ? {
        ...cur,
        plan: {
          ...cur.plan,
          cancelScheduled: res.data.cancelScheduled,
          endsAt: res.data.cancelScheduled ? res.data.endsAt : 0,
          renewsAt: res.data.cancelScheduled ? 0 : res.data.endsAt,
        },
      } : cur);
      setConfirming(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  // Changing the card is the one thing Stripe's own page does better.
  const openCardUpdate = async () => {
    if (!user || !PORTAL_URL || opening) return;
    setOpening(true);
    setError("");
    try {
      const token = await user.getIdToken();
      const res = await fetch(PORTAL_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ organisationId, workspaceId, returnUrl: window.location.href }),
      });
      const body = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!res.ok || !body.url) throw new Error(body.error || "Couldn't open card settings.");
      window.location.href = body.url;
    } catch (err) {
      setError(errorText(err));
      setOpening(false);
    }
  };

  const plan = data?.plan;
  const payments = data?.payments || [];
  const ended = plan?.kind === "subscription" && ["canceled", "incomplete_expired"].includes(plan.status);

  const status = !plan || plan.kind === "none" ? null
    : plan.kind === "one_time" ? { label: plan.status === "paid" || payments.some((p) => p.status === "Paid") ? "Paid" : "Pending", tone: plan.status === "paid" || payments.some((p) => p.status === "Paid") ? "green" : "amber" }
      : ended ? { label: "Ended", tone: "grey" }
        : plan.cancelScheduled ? { label: `Ends ${day(plan.endsAt)}`, tone: "amber" }
          : plan.status === "past_due" ? { label: "Payment failed", tone: "red" }
            : { label: "Active", tone: "green" };

  return (
    <div className="bl">
      <style>{CSS}</style>
      <h1>Billing</h1>
      <p className="bl-sub">What you pay, your payments and receipts.</p>

      {error ? <div className="bl-err" role="alert">{error}</div> : null}

      {loading && !data ? (
        <div className="bl-loading"><Loader2 size={14} className="bl-spin" /> Loading billing…</div>
      ) : (
        <>
          {/* Plan */}
          <div className="bl-card">
            {!plan || plan.kind === "none" ? (
              <div>
                <div className="bl-label">Your plan</div>
                <div className="bl-name">No payment yet</div>
                <div className="bl-note">Once you order outreach, your payment shows up here.</div>
                <div className="bl-actions"><Link href="/orders" className="bl-btn" data-primary>Request outreach</Link></div>
              </div>
            ) : (
              <>
                <div className="bl-plan">
                  <div>
                    <div className="bl-label">{plan.kind === "subscription" ? "Your subscription" : "Your order"}</div>
                    <div className="bl-name">{plan.name}</div>
                    <div className="bl-price">
                      {money(plan.amount, plan.currency)}
                      <span>{plan.kind === "subscription" ? ` / ${plan.interval || "month"}` : " one-time"}</span>
                    </div>
                    <div className="bl-note">
                      {plan.kind === "one_time"
                        ? "Paid once. No subscription, nothing renews."
                        : ended
                          ? `Ended${plan.endsAt ? ` on ${day(plan.endsAt)}` : ""}.`
                          : plan.cancelScheduled
                            ? `Cancelled. You keep everything until ${day(plan.endsAt)}, then nothing renews.`
                            : plan.renewsAt ? `Renews on ${day(plan.renewsAt)}.` : ""}
                    </div>
                  </div>
                  {status ? <span className="bl-pill" data-tone={status.tone}>{status.label}</span> : null}
                </div>

                <div className="bl-actions">
                  {plan.kind === "subscription" && !ended && !plan.cancelScheduled && !confirming ? (
                    <button type="button" className="bl-btn" data-danger onClick={() => setConfirming(true)}>Cancel subscription</button>
                  ) : null}
                  {plan.kind === "subscription" && !ended && plan.cancelScheduled ? (
                    <button type="button" className="bl-btn" disabled={busy} onClick={() => void setCancellation("resume")}>
                      {busy ? "Saving…" : "Keep my subscription"}
                    </button>
                  ) : null}
                  {data?.hasPaymentMethod && plan.kind === "subscription" && !ended ? (
                    <button type="button" className="bl-btn" disabled={opening} onClick={() => void openCardUpdate()}>
                      <CreditCard size={14} /> {opening ? "Opening…" : "Change card"}
                    </button>
                  ) : null}
                </div>

                {confirming ? (
                  <div className="bl-confirm">
                    <p>
                      Cancel your subscription? Nothing renews after{" "}
                      <b>{day(plan.renewsAt) || "the current period"}</b>, and running outreach continues until then.
                    </p>
                    <div style={{ display: "flex", gap: 8 }}>
                      <button type="button" className="bl-btn" data-danger disabled={busy} onClick={() => void setCancellation("cancel")}>
                        {busy ? "Cancelling…" : "Yes, cancel"}
                      </button>
                      <button type="button" className="bl-btn" disabled={busy} onClick={() => setConfirming(false)}>Keep it</button>
                    </div>
                  </div>
                ) : null}
              </>
            )}
          </div>

          {/* Payments */}
          <div className="bl-section">
            <h2>Payments</h2>
            <div className="bl-table">
              <div className="bl-row bl-head"><span>Date</span><span>What</span><span>Amount</span><span>Status</span><span>Receipt</span></div>
              {payments.length ? payments.map((p) => (
                <div key={p.id} className="bl-row">
                  <span>{day(p.date)}</span>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.description}</span>
                  <span>{money(p.amount, p.currency)}</span>
                  <span>
                    <span className="bl-pill" data-tone={p.status === "Paid" ? "green" : p.status === "Pending" ? "amber" : p.status === "Refunded" ? "grey" : "red"}>
                      {p.status}
                    </span>
                  </span>
                  <span>
                    {p.receiptUrl ? (
                      <a href={p.receiptUrl} target="_blank" rel="noreferrer"><Receipt size={13} /> View <ArrowUpRight size={12} /></a>
                    ) : "–"}
                  </span>
                </div>
              )) : (
                <div className="bl-empty">No payments yet.</div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}