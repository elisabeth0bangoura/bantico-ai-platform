"use client";

/*
 * Bantico Billing: what you pay, your payments and receipts, cancel.
 * Everything happens here; Stripe stays in the background.
 * Data: getBillingOverview / setBillingCancellation (functions/Billing/createStripePortalSession.js).
 */

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { httpsCallable } from "firebase/functions";
import { doc, onSnapshot } from "firebase/firestore";
import { ArrowUpRight, Check, CreditCard, Loader2, Receipt } from "lucide-react";

import { db, functions } from "@/lib/firebaseClient";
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

/** Classic customers (Libby, Soo) keep the normal billing page. Same list as MainSidebar. */
const CLASSIC_USER_IDS = new Set(["3ioPvuEy72SINQvRC456KE8Guaj1", "TaPQKmuwH0fZc7Y1DAfac3mRV3i2"]);
const TRIAL_DAYS = 7;
const TRIAL_REQUESTS = 100;
const PRO_FEATURES = [
  "Unlimited campaigns and follow-ups",
  "Connection requests every day, no 100 cap",
  "Names and titles of everyone in your network",
  "Every reply in one inbox",
  "Cancel anytime",
];

const US_CSS = `
.us{min-height:100%;background:#fdfdfd;color:#171717;font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:20px;-webkit-font-smoothing:antialiased}
.us *{box-sizing:border-box}
.us p{margin:0}
.us-in{max-width:1200px;margin:0 auto;padding:0 40px}
.us h1{margin:0;padding:32px 0 24px;font-size:24px;line-height:32px;font-weight:400}
.us-bar{position:sticky;top:0;z-index:1;border-bottom:1px solid #ededed;background:#fdfdfd}
.us-barIn{display:flex;align-items:center;justify-content:space-between;gap:16px;padding-top:14px;padding-bottom:14px}
.us-plan{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.us-plan b{font-weight:500;color:#7d6cd6}
.us-slash{color:#d4d4d4}
.us-muted{color:#6b6b6b}
.us-grid{display:grid;grid-template-columns:5fr 7fr;gap:24px;padding-top:64px;padding-bottom:64px}
.us-left{position:sticky;top:96px;align-self:start;display:flex;flex-direction:column;gap:24px}
.us-title{font-size:16px;line-height:24px}
.us-text{margin-top:4px !important;padding-right:32px}
.us-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;text-transform:uppercase;letter-spacing:.02em;color:#8f8f8f}
.us-price{margin-top:8px;display:flex;align-items:baseline;gap:6px}
.us-price b{font-size:28px;line-height:1;font-weight:500;letter-spacing:-.01em}
.us-price span{color:#6b6b6b}
.us-feats{margin:14px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:8px}
.us-feats li{display:flex;align-items:center;gap:8px}
.us-feats svg{flex:none;color:#171717}
.us-btn{display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 10px;border-radius:6px;border:1px solid #e4e4e7;background:#fff;color:#171717;font:inherit;font-size:13px;cursor:pointer;box-shadow:0 1px 2px rgba(0,0,0,.04);white-space:nowrap}
.us-btn[data-primary]{background:#b5a5f2;border-color:#a897ec;color:#171717}
.us-btn[data-primary]:hover{background:#a897ec}
.us-btn:disabled{opacity:.6;cursor:default}
.us-btnBig{margin-top:18px;height:34px;padding:0 14px;font-size:14px}
.us-status{font-size:14px}
.us-status b{font-weight:500}
.us-cells{margin-top:12px;display:grid;grid-template-columns:1fr 1fr;gap:1px;background:#ededed}
.us-cell{background:#fdfdfd;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 16px 16px 0;min-height:84px}
.us-cell:nth-child(2n){padding:16px 0 16px 16px}
.us-ring{width:32px;height:32px;flex:none;transform:rotate(-90deg)}
@media (max-width:900px){.us-grid{grid-template-columns:1fr}.us-left{position:static}.us-cells{grid-template-columns:1fr}.us-cell,.us-cell:nth-child(2n){padding:16px 0}}
`;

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
.bl{max-width:none;min-height:100vh;background:#fdfdfd;padding:32px 40px 120px;color:#171717;font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:13px;line-height:1.5;-webkit-font-smoothing:antialiased}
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
.bl-meter{margin-top:14px;max-width:420px}
.bl-meterTop{display:flex;justify-content:space-between;font-size:13px;color:#6f6f6f}
.bl-meterTop b{color:#171717;font-weight:500}
.bl-meterBar{margin-top:6px;height:8px;background:#f2f2f2;border-radius:2px;overflow:hidden}
.bl-meterBar i{display:block;height:100%;background:#3ecf8e}
.bl-feats{margin:14px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px}
.bl-feats li{display:flex;align-items:center;gap:8px}
.bl-feats svg{flex:none;color:#171717}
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
    user?: { uid?: string; getIdToken: () => Promise<string> } | null;
    organisationId?: string;
    workspaceId?: string;
  };
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [checkingOut, setCheckingOut] = useState(false);
  const [ws, setWs] = useState<Record<string, unknown> | null>(null);

  // Trial numbers live on the workspace (requests used, start date).
  useEffect(() => {
    if (!organisationId || !workspaceId) return;
    return onSnapshot(doc(db, "Organisation", organisationId, "WorkSpace", workspaceId),
      (snap) => setWs((snap.data() || null) as Record<string, unknown> | null), () => setWs(null));
  }, [organisationId, workspaceId]);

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

  // Start Pro: Stripe checkout ($49/month). The price is resolved on the server.
  const subscribe = async () => {
    if (!user || !organisationId || !workspaceId || checkingOut) return;
    setCheckingOut(true);
    setError("");
    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/stripe/create-checkout-session", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ organisationId, workspaceId, plan: "team", interval: "month" }),
      });
      const body = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!res.ok || typeof body.url !== "string") throw new Error(body.error || "Checkout could not be opened.");
      const url = new URL(body.url);
      if (url.protocol !== "https:" || !(url.hostname === "stripe.com" || url.hostname.endsWith(".stripe.com"))) throw new Error("Invalid checkout link.");
      window.location.assign(url.toString());
    } catch (err) {
      setError(errorText(err));
      setCheckingOut(false);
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

  const created = ws?.createdAt as { toMillis?: () => number; seconds?: number } | undefined;
  const createdMs = typeof created?.toMillis === "function" ? created.toMillis() : Number(created?.seconds || 0) * 1000;
  const trialEndsMs = createdMs ? createdMs + TRIAL_DAYS * 86_400_000 : 0;
  const daysLeft = trialEndsMs ? Math.max(0, Math.ceil((trialEndsMs - Date.now()) / 86_400_000)) : 0;
  const outreach = (ws?.linkedinOutreach || {}) as { successfulInvitesSentCount?: number };
  const used = Math.min(TRIAL_REQUESTS, Number(outreach.successfulInvitesSentCount || 0));

  const plan = data?.plan;
  const payments = data?.payments || [];
  // Classic customers (customerPortal: "classic") keep the normal billing page.
  const free = !!data && (!plan || plan.kind === "none") && ws?.customerPortal !== "classic" && !CLASSIC_USER_IDS.has(user?.uid || "") && !CLASSIC_USER_IDS.has(String(ws?.ownerUid || ""));
  const ended = plan?.kind === "subscription" && ["canceled", "incomplete_expired"].includes(plan.status);

  const status = !plan || plan.kind === "none" ? null
    : plan.kind === "one_time" ? { label: plan.status === "paid" || payments.some((p) => p.status === "Paid") ? "Paid" : "Pending", tone: plan.status === "paid" || payments.some((p) => p.status === "Paid") ? "green" : "amber" }
      : ended ? { label: "Ended", tone: "grey" }
        : plan.cancelScheduled ? { label: `Ends ${day(plan.endsAt)}`, tone: "amber" }
          : plan.status === "past_due" ? { label: "Payment failed", tone: "red" }
            : { label: "Active", tone: "green" };

  if (free) {
    const daysUsed = Math.min(TRIAL_DAYS, TRIAL_DAYS - daysLeft);
    const startDay = createdMs ? day(createdMs) : "";
    const endDay = trialEndsMs ? day(trialEndsMs) : "";
    const reached = used >= TRIAL_REQUESTS || daysLeft <= 0;
    const ring = (value: number, max: number) => {
      const c = 75.398;
      const pct = max ? Math.min(1, value / max) : 0;
      return (
        <svg className="us-ring" viewBox="0 0 30 30" aria-hidden="true">
          <circle cx="15" cy="15" r="12" fill="transparent" stroke="#ededed" strokeWidth="4" />
          <circle cx="15" cy="15" r="12" fill="transparent" stroke={pct >= 1 ? "#e5484d" : "#3ecf8e"} strokeWidth="4" strokeDasharray={c} strokeDashoffset={c - pct * c} />
        </svg>
      );
    };
    const upgradeBtn = (
      <button type="button" className="us-btn" data-primary disabled={checkingOut} onClick={() => void subscribe()}>
        {checkingOut ? "Opening…" : "Upgrade"}
      </button>
    );
    const cells: { label: string; value: string; right: ReactNode }[] = [
      { label: "Connection requests", value: `${used} / ${TRIAL_REQUESTS} (${Math.round((used / TRIAL_REQUESTS) * 100)}%)`, right: ring(used, TRIAL_REQUESTS) },
      { label: "Trial days", value: `${daysUsed} / ${TRIAL_DAYS} days`, right: ring(daysUsed, TRIAL_DAYS) },
      { label: "Requests per day", value: "Up to 25", right: null },
      { label: "Campaigns running", value: "1 at a time", right: null },
      { label: "Follow-ups running", value: "1 at a time", right: null },
      { label: "Unlimited campaigns", value: "Unavailable in plan", right: upgradeBtn },
      { label: "Network names and titles", value: "Unavailable in plan", right: upgradeBtn },
    ];
    return (
      <div className="us">
        <style>{US_CSS}</style>
        <div className="us-in"><h1>Billing</h1></div>
        <div className="us-bar">
          <div className="us-in us-barIn">
            <span />
            <div className="us-plan">
              <span>Workspace is on the <b>Free trial</b></span>
              {startDay && endDay ? <><span className="us-slash">/</span><span className="us-muted">{startDay} - {endDay}</span></> : null}
            </div>
          </div>
        </div>
        {error ? <div className="us-in"><div className="bl-err" role="alert">{error}</div></div> : null}
        <div className="us-in us-grid">
          <div className="us-left">
            <p className="us-title">Usage Summary</p>
            <p className="us-muted us-text">
              Your free trial includes a limited amount of outreach. When it runs out, outreach pauses until you subscribe.
            </p>
            <div className="us-pro">
              <p className="us-mono">Bantico Pro</p>
              <div className="us-price"><b>$49</b><span>/ month</span></div>
              <ul className="us-feats">{PRO_FEATURES.map((f) => <li key={f}><Check size={14} strokeWidth={2} aria-hidden="true" />{f}</li>)}</ul>
              <button type="button" className="us-btn us-btnBig" data-primary disabled={checkingOut} onClick={() => void subscribe()}>
                {checkingOut ? "Opening checkout…" : "Subscribe for $49/month"}
              </button>
            </div>
          </div>
          <div className="us-right">
            <p className="us-status">
              {reached
                ? <>You have reached the limits of your <b>free trial</b>.</>
                : <>You have not reached the limits of your <b>free trial</b>.</>}
            </p>
            <div className="us-cells">
              {cells.map((c) => (
                <div key={c.label} className="us-cell">
                  <div>
                    <p className="us-muted">{c.label}</p>
                    <p>{c.value}</p>
                  </div>
                  {c.right}
                </div>
              ))}
              {cells.length % 2 ? <div className="us-cell" /> : null}
            </div>
          </div>
        </div>
      </div>
    );
  }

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
            {!plan || plan.kind === "none" ? null : (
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
                  {ended ? (
                    <button type="button" className="bl-btn" data-primary disabled={checkingOut} onClick={() => void subscribe()}>
                      {checkingOut ? "Opening checkout…" : "Subscribe again"}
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
                      <b>{day(plan.renewsAt) || "the current period"}</b>, and your outreach keeps running until then.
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

          {/* Payments (subscribers only; the trial view is just the Pro card) */}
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