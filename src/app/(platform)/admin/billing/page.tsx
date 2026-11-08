"use client";

/**
 * Bantico Billing — on-demand outreach (single-file page)
 * Intended route: src/app/(platform)/billing/page.tsx
 * Also works at src/app/(platform)/admin/billing/page.tsx because imports use aliases.
 *
 * Loads only real workspace billing data, currently from Payments, Orders and Invoices.
 * Historical Campaigns are deliberately NOT treated as purchases or receipts.
 * Does not create charges, open a fictional Stripe portal, or make up receipt URLs.
 */

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeft, ArrowRight, Check, ChevronRight, CircleHelp,
  CreditCard, ExternalLink, FileText, HelpCircle, Mail, Receipt,
  Search, ShieldCheck, ShoppingBag, Wallet, X,
} from "lucide-react";
import { collection, onSnapshot } from "firebase/firestore";
import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "@/app/(platform)/WorkspaceContext";

type RecordData = Record<string, unknown>;
type State = "paid" | "pending" | "refunded" | "failed" | "other";
type Source = "Payments" | "Orders" | "Invoices";
type BillingItem = {
  id: string;
  source: Source;
  name: string;
  state: State;
  rawStatus: string;
  amountMinor: number | null;
  currency: string;
  date: number;
  orderId: string;
  paymentKey: string;
  reference: string;
  receiptUrl: string;
  invoiceUrl: string;
  invoicePdfUrl: string;
  cardBrand: string;
  cardLast4: string;
  description: string;
};
type Filter = "all" | "paid" | "pending" | "refunded" | "failed";
type BillingTab = "payments" | "methods";

const words = (v: unknown): string => typeof v === "string" ? v.trim() : "";
const obj = (v: unknown): RecordData => v && typeof v === "object" && !Array.isArray(v) ? v as RecordData : {};
function first(...values: unknown[]): string {
  for (const val of values) { const s = words(val); if (s) return s; }
  return "";
}
function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return null;
}
function asDate(v: unknown): number {
  if (typeof v === "number") return v > 10_000_000_000 ? v : v * 1000;
  if (typeof v === "string") { const ms = Date.parse(v); return Number.isFinite(ms) ? ms : 0; }
  if (v && typeof v === "object") {
    const t = v as { toMillis?: () => number; seconds?: number; _seconds?: number };
    if (typeof t.toMillis === "function") return t.toMillis();
    if (typeof t.seconds === "number") return t.seconds * 1000;
    if (typeof t._seconds === "number") return t._seconds * 1000;
  }
  return 0;
}
const fullDate = (ms: number) => ms ? new Date(ms).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : "Date unavailable";
const shortDate = (ms: number) => ms ? new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—";
function money(minor: number | null, currency: string): string {
  if (minor === null) return "Amount unavailable";
  const code = currency.toUpperCase() || "USD";
  try {
    const formatter = new Intl.NumberFormat("en-US", { style: "currency", currency: code });
    // Some TypeScript Intl definitions allow this option to be undefined.
    const fractionDigits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
    return formatter.format(minor / Math.pow(10, fractionDigits));
  } catch {
    return `${code} ${(minor / 100).toFixed(2)}`;
  }
}
function verifiedUrl(v: unknown): string {
  const s = words(v);
  try { const u = new URL(s); return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : ""; } catch { return ""; }
}
function normalizedState(raw: unknown): State {
  const s = words(raw).toLowerCase().replace(/[\s-]+/g, "_");
  if (["paid", "succeeded", "success", "complete", "completed", "captured", "settled"].includes(s)) return "paid";
  if (["pending", "unpaid", "requires_payment_method", "requires_action", "processing", "open", "draft", "incomplete", "awaiting_payment"].includes(s)) return "pending";
  if (["refunded", "partially_refunded", "refund", "credited"].includes(s)) return "refunded";
  if (["failed", "canceled", "cancelled", "void", "voided", "declined"].includes(s)) return "failed";
  return "other";
}

function amountFrom(data: RecordData, source: Source): number | null {
  const payment = obj(data.payment);
  // Unit-explicit fields only; guessing whether `amount: 4900` means $49 or $4,900 is unsafe.
  const minor = [
    data.amountMinor, data.amountCents, data.totalCents, data.totalAmountCents,
    data.amount_total, data.amountTotal, data.amount_received, data.amountReceived,
    payment.amountMinor, payment.amountCents, payment.amount_total, payment.amountTotal,
  ].map(num).find(v => v !== null);
  if (minor !== undefined) return Math.round(minor);
  const major = [data.amountDollars, data.totalDollars, data.priceUSD, payment.amountDollars].map(num).find(v => v !== null);
  if (major !== undefined) return Math.round(major * 100);
  const explicitUnit = first(data.amountUnit, payment.amountUnit, data.currencyUnit).toLowerCase();
  if (explicitUnit === "minor" || explicitUnit === "cents") {
    const n = num(data.amount ?? payment.amount);
    return n === null ? null : Math.round(n);
  }
  if (explicitUnit === "major" || explicitUnit === "dollars") {
    const n = num(data.amount ?? payment.amount);
    return n === null ? null : Math.round(n * 100);
  }
  // Stripe payment/invoice payloads use amounts in minor units.
  const provider = first(data.provider, data.processor, payment.provider).toLowerCase();
  if (source !== "Orders" && provider === "stripe") {
    const n = num(data.amount ?? payment.amount);
    if (n !== null) return Math.round(n);
  }
  return null;
}
function fromRecord(source: Source, id: string, data: RecordData): BillingItem | null {
  const payment = obj(data.payment);
  const invoice = obj(data.invoice);
  const stripe = obj(data.stripe);
  const amountMinor = amountFrom(data, source);
  const rawStatus = first(data.paymentStatus, payment.status, data.stripePaymentStatus,
    data.invoiceStatus, invoice.status, data.status);
  const state = normalizedState(rawStatus);
  const paymentKey = first(data.paymentIntentId, data.stripePaymentIntentId, data.stripePaymentId,
    stripe.paymentIntentId, payment.paymentIntentId, payment.id);
  const orderId = first(data.orderId, payment.orderId, data.outreachOrderId, source === "Orders" ? id : "");
  const receiptUrl = verifiedUrl(first(data.receiptUrl, data.receipt_url, payment.receiptUrl, payment.receipt_url, stripe.receiptUrl));
  const invoiceUrl = verifiedUrl(first(data.hosted_invoice_url, data.hostedInvoiceUrl, data.invoiceUrl, invoice.url, invoice.hostedInvoiceUrl));
  const invoicePdfUrl = verifiedUrl(first(data.invoice_pdf, data.invoicePdf, data.invoicePdfUrl, invoice.pdfUrl));
  const financialEvidence = amountMinor !== null || Boolean(paymentKey || receiptUrl || invoiceUrl || invoicePdfUrl) ||
    Boolean(first(data.paymentStatus, data.stripePaymentStatus, data.invoiceStatus, payment.status));
  // Orders might also contain operational drafts. Never count those as payments.
  if (source === "Orders" && !financialEvidence) return null;
  const label = first(data.name, data.title, data.orderName, data.campaignName,
    data.description, obj(data.product).name, source === "Invoices" ? "Invoice" : "Outreach order");
  const card = obj(data.card);
  const method = obj(data.paymentMethod);
  const charge = obj(data.charge);
  const date = asDate(data.paidAt) || asDate(data.paymentDate) || asDate(data.createdAt) ||
    asDate(data.created) || asDate(data.updatedAt) || 0;
  const reference = first(data.invoiceNumber, data.receiptNumber, data.number,
    data.displayId, data.orderNumber, paymentKey, id);
  const currency = first(data.currency, payment.currency, invoice.currency, "USD").toUpperCase();
  return {
    id: `${source}:${id}`, source, name: label, state, rawStatus,
    amountMinor, currency, date, orderId, paymentKey, reference,
    receiptUrl, invoiceUrl, invoicePdfUrl,
    cardBrand: first(data.cardBrand, data.paymentMethodBrand, card.brand, method.brand, obj(method.card).brand, obj(charge.payment_method_details).type),
    cardLast4: first(data.cardLast4, data.last4, card.last4, method.last4, obj(method.card).last4),
    description: first(data.description, data.memo, data.productDescription),
  };
}
const STATUS_LABELS: Record<State, string> = {
  paid: "Paid", pending: "Pending", refunded: "Refunded", failed: "Failed", other: "Status unavailable",
};

const CSS = String.raw`
.bantico-billing,.bantico-billing *{box-sizing:border-box}
.bantico-billing{--bill-purple:#7c3aed;--bill-text:#19191c;--bill-muted:#74747b;--bill-border:#e8e8eb;min-height:100vh;background:#fff;color:var(--bill-text);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Arial,sans-serif}
.bantico-billing h1,.bantico-billing h2,.bantico-billing h3,.bantico-billing p{margin:0}
.bantico-billing button,.bantico-billing input{font:inherit}
.bantico-billing button{cursor:pointer}
.bantico-billing button:focus-visible,.bantico-billing a:focus-visible,.bantico-billing input:focus-visible{outline:2px solid var(--bill-purple);outline-offset:2px}
.bil-shell{max-width:1260px;margin:0 auto;padding:24px 46px 100px}
.bil-topline{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--bill-border);padding:0 0 17px;margin-bottom:36px;gap:16px}
.bil-topline strong{font-size:13px;font-weight:700}.bil-topline>span{font-size:13px;color:var(--bill-muted)}
.bil-header{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;margin-bottom:30px}
.bil-heading h1{font-size:34px;letter-spacing:-.055em;line-height:1.17;font-weight:760}.bil-heading p{font-size:14px;color:var(--bill-muted);margin-top:9px}
.bil-black{display:inline-flex;align-items:center;justify-content:center;gap:9px;min-height:41px;padding:0 17px;background:#161616;border:1px solid #161616;border-radius:8px;color:#fff!important;text-decoration:none;font-weight:650;white-space:nowrap}
.bil-black:hover{background:#343434}.bil-soft{display:inline-flex;align-items:center;justify-content:center;gap:8px;background:#f4f4f5;border:0;border-radius:8px;padding:10px 14px;min-height:40px;color:#1b1b1e;font-weight:650;text-decoration:none;white-space:nowrap}
.bil-soft:hover{background:#ebebed}.bil-link{color:#4e36c5;text-decoration:none;font-weight:650}.bil-link:hover{text-decoration:underline}
.bil-tabs{display:flex;align-items:center;gap:24px;border-bottom:1px solid var(--bill-border);margin-bottom:28px}
.bil-tab{border:0;background:none;padding:0 1px 13px;position:relative;font-size:14px;font-weight:650;color:#77777e}
.bil-tab[aria-selected="true"]{color:#161616}.bil-tab[aria-selected="true"]:after{content:"";height:3px;border-radius:3px;background:var(--bill-purple);position:absolute;bottom:-1px;left:0;right:0}
.bil-summary{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px;margin-bottom:32px}
.bil-summaryCard{border:1px solid var(--bill-border);border-radius:12px;padding:22px;min-height:136px;display:flex;flex-direction:column;gap:9px}
.bil-summaryLabel{color:var(--bill-muted);font-size:13px;display:flex;align-items:center;gap:8px}.bil-summaryValue{font-size:30px;font-weight:750;letter-spacing:-.045em;line-height:1.1}
.bil-summarySmall{font-size:12px;color:var(--bill-muted)}
.bil-sectionTop{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;margin-bottom:16px}
.bil-h2{font-size:20px;font-weight:700;letter-spacing:-.03em}
.bil-search{height:39px;min-width:210px;max-width:330px;display:flex;align-items:center;gap:8px;border:1px solid var(--bill-border);border-radius:8px;color:#888;padding:0 11px;background:#fff}
.bil-search input{min-width:0;flex:1;border:0;outline:0!important;color:#19191c;background:transparent;font-size:13px}
.bil-pills{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:15px}
.bil-pill{border:1px solid var(--bill-border);background:white;color:#3e3e43;border-radius:99px;padding:8px 15px;font-weight:650;font-size:13px}
.bil-pill:hover{background:#f8f8f9}.bil-pill[aria-pressed="true"]{background:#171717;color:white;border-color:#171717}
.bil-list{border:1px solid var(--bill-border);border-radius:12px;overflow:hidden;background:#fff}
.bil-listTitle{padding:13px 20px;background:#fafafa;border-bottom:1px solid var(--bill-border);font-size:12px;color:var(--bill-muted)}
.bil-payment{display:flex;width:100%;text-align:left;align-items:center;gap:14px;border:0;background:#fff;padding:17px 20px;border-bottom:1px solid #f0f0f1;color:inherit}
.bil-payment:last-child{border-bottom:0}.bil-payment:hover{background:#fafafa}
.bil-payIcon{height:44px;width:44px;display:flex;align-items:center;justify-content:center;background:#f4f4f5;border-radius:9px;flex:none}
.bil-payBody{flex:1;min-width:0}.bil-payName{font-weight:700;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bil-payMeta{color:var(--bill-muted);font-size:12px;margin-top:4px;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.bil-status{display:inline-flex;align-items:center;gap:5px;border-radius:99px;padding:4px 9px;font-size:11px;font-weight:700;background:#f2f2f3;color:#66666b}
.bil-status.is-paid{background:#e8f7ee;color:#16643d}.bil-status.is-pending{background:#fff4df;color:#80550f}.bil-status.is-refunded{background:#edeafa;color:#5540a3}.bil-status.is-failed{background:#fce9e7;color:#9c3838}
.bil-payAside{display:flex;align-items:center;gap:20px;flex:none}.bil-payAmount{font-weight:750;font-size:15px;white-space:nowrap}.bil-payArrow{color:#8b8b90}
.bil-empty{padding:65px 24px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:13px}.bil-emptyMark{height:68px;width:68px;background:#f6f5fc;border-radius:50%;display:flex;align-items:center;justify-content:center;color:#6e42dc}
.bil-empty h3{font-size:20px;font-weight:730;letter-spacing:-.03em}.bil-empty p{max-width:420px;color:var(--bill-muted);font-size:14px}.bil-empty .bil-black{margin-top:5px}
.bil-footnote{font-size:12px;color:var(--bill-muted);margin-top:14px;line-height:1.6}
.bil-notice{border:1px solid #e6d9fd;background:#faf7ff;padding:12px 14px;border-radius:9px;color:#4b3772;font-size:13px;margin-bottom:18px}
.bil-error{border-color:#f0c2bd;background:#fff6f4;color:#8c372f}
.bil-detail{max-width:790px;margin:0 auto}.bil-back{border:0;background:transparent;color:#333;font-size:13px;font-weight:650;display:inline-flex;gap:8px;align-items:center;margin:0 0 30px;padding:3px 0}
.bil-detailTitle{font-size:34px;letter-spacing:-.04em;font-weight:760;line-height:1.2}.bil-detailSubtitle{margin:9px 0 27px!important;color:var(--bill-muted)}
.bil-detailHero{border:1px solid var(--bill-border);border-radius:12px;padding:25px;margin-bottom:25px}
.bil-detailTotal{font-size:38px;font-weight:770;letter-spacing:-.055em;margin:14px 0 10px}.bil-detailActions{display:flex;gap:8px;flex-wrap:wrap;margin-top:20px}
.bil-detailSection{border-top:1px solid var(--bill-border);padding:22px 0}.bil-detailSection h3{font-size:17px;font-weight:720;margin-bottom:14px}
.bil-def{display:grid;grid-template-columns:minmax(110px,200px) minmax(0,1fr);gap:12px;padding:10px 0;font-size:13px}
.bil-def dt{color:var(--bill-muted)}.bil-def dd{margin:0;font-weight:630;overflow-wrap:anywhere}
.bil-helpRow{width:100%;padding:19px 0;border:0;border-top:1px solid var(--bill-border);display:flex;align-items:center;gap:12px;background:#fff;text-align:left;font-size:14px}
.bil-helpRow span{flex:1}.bil-helpRow:hover{color:#5d36c5}
.bil-methodLayout{max-width:820px}.bil-methodCard{border:1px solid var(--bill-border);border-radius:12px;padding:24px;margin-bottom:18px}
.bil-methodTitle{display:flex;align-items:center;gap:10px;font-size:17px;font-weight:720;margin-bottom:13px}.bil-methodCard p{color:var(--bill-muted);font-size:14px;max-width:610px}
.bil-cardChip{padding:15px;border:1px solid var(--bill-border);border-radius:9px;margin-top:12px;display:flex;align-items:center;gap:12px;font-weight:650}
.bil-cardChip small{font-size:12px;color:var(--bill-muted);display:block;font-weight:400;margin-top:2px}
.bil-miniLine{display:flex;align-items:center;gap:9px;font-size:12px;color:#71717a;margin-top:17px}
.bil-skeleton{padding:16px 20px;border-bottom:1px solid #efeff0;display:flex;gap:15px;align-items:center}.bil-bone{background:#efeff1;border-radius:5px;height:13px;animation:bil-pulse 1.5s ease-in-out infinite alternate}@keyframes bil-pulse{from{opacity:.6}to{opacity:1}}
@media(max-width:800px){.bil-shell{padding:18px 22px 65px}.bil-heading h1,.bil-detailTitle{font-size:30px}.bil-topline{margin-bottom:28px}.bil-summary{gap:10px}.bil-summaryCard{padding:17px;min-height:125px}.bil-summaryValue{font-size:25px}.bil-detailHero{padding:20px}}
@media(max-width:570px){.bil-header{align-items:flex-start;flex-direction:column}.bil-summary{grid-template-columns:1fr}.bil-payIcon{width:38px;height:38px}.bil-payment{padding:14px 12px;gap:10px}.bil-payAside{gap:8px}.bil-payAmount{font-size:13px}.bil-payArrow{width:14px}.bil-sectionTop{align-items:stretch}.bil-search{min-width:0;width:100%;max-width:none}.bil-tabs{gap:17px}.bil-listTitle{padding:12px}.bil-detailHero{padding:17px}.bil-def{grid-template-columns:110px minmax(0,1fr)}}
`;

function linkFor(source: string, url: string): React.ReactNode {
  if (!url) return null;
  return <a href={url} target="_blank" rel="noreferrer" className="bil-soft"><ExternalLink size={15} />{source}</a>;
}

export default function BillingPage() {
  const { organisationId, workspaceId, loading: workspaceLoading, user } = useWorkspace();
  const pathname = usePathname() || "";
  const orderRoute = pathname.startsWith("/admin/") ? "/admin/orders" : "/orders";
  const [payments, setPayments] = useState<BillingItem[]>([]);
  const [orders, setOrders] = useState<BillingItem[]>([]);
  const [invoices, setInvoices] = useState<BillingItem[]>([]);
  const [loaded, setLoaded] = useState<Record<Source, boolean>>({ Payments: false, Orders: false, Invoices: false });
  const [errors, setErrors] = useState<Partial<Record<Source, string>>>({});
  const [tab, setTab] = useState<BillingTab>("payments");
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!organisationId || !workspaceId) return;
    let active = true;
    setPayments([]); setOrders([]); setInvoices([]);
    setLoaded({ Payments: false, Orders: false, Invoices: false });
    setErrors({});
    const sources: Array<{ name: Source; setter: (value: BillingItem[]) => void }> = [
      { name: "Payments", setter: setPayments },
      { name: "Orders", setter: setOrders },
      { name: "Invoices", setter: setInvoices },
    ];
    const unsubs = sources.map(({ name, setter }) => onSnapshot(
      collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, name),
      snap => {
        if (!active) return;
        setter(snap.docs.map(d => fromRecord(name, d.id, d.data() as RecordData)).filter((v): v is BillingItem => v !== null));
        setLoaded(prev => ({ ...prev, [name]: true }));
        setErrors(prev => { const next = { ...prev }; delete next[name]; return next; });
      },
      error => {
        if (!active) return;
        console.error(`[Bantico Billing] Cannot read ${name}`, error);
        setter([]);
        setErrors(prev => ({ ...prev, [name]: error.message || "Access denied" }));
        setLoaded(prev => ({ ...prev, [name]: true }));
      },
    ));
    return () => { active = false; unsubs.forEach(fn => fn()); };
  }, [organisationId, workspaceId]);

  const items = useMemo(() => {
    // Prefer a payment record over an order or invoice referencing the same payment.
    const all = [...payments, ...invoices, ...orders];
    const seenPayments = new Set<string>();
    const seenOrders = new Set<string>();
    const result: BillingItem[] = [];
    for (const item of all) {
      const pay = item.paymentKey.trim().toLowerCase();
      const order = item.orderId.trim().toLowerCase();
      if (pay && seenPayments.has(pay)) continue;
      if (order && seenOrders.has(order)) continue;
      result.push(item);
      if (pay) seenPayments.add(pay);
      if (order) seenOrders.add(order);
    }
    return result.sort((a, b) => b.date - a.date || a.id.localeCompare(b.id));
  }, [payments, orders, invoices]);
  const chosen = items.find(item => item.id === selected) ?? null;
  const filtered = items.filter(item =>
    (filter === "all" || item.state === filter) &&
    (!search.trim() || `${item.name} ${item.reference} ${item.orderId} ${item.rawStatus}`.toLowerCase().includes(search.trim().toLowerCase()))
  );
  const loadingData = Boolean(organisationId && workspaceId) && !Object.values(loaded).every(Boolean);
  const anyError = Object.keys(errors).length > 0;
  const allLoaded = !loadingData && !workspaceLoading;
  const paid = items.filter(item => item.state === "paid");
  const currencies = [...new Set(paid.filter(i => i.amountMinor !== null).map(i => i.currency))];
  const paidAmount = paid.filter(item => item.amountMinor !== null).reduce((sum, item) => sum + (item.amountMinor ?? 0), 0);
  const completeAmounts = paid.every(item => item.amountMinor !== null);
  const showTotal = allLoaded && !anyError && currencies.length === 1 && completeAmounts;
  const receiptCount = items.filter(item => Boolean(item.receiptUrl || item.invoicePdfUrl || item.invoiceUrl)).length;
  const savedCards = [...new Map(items.filter(i => /^\d{4}$/.test(i.cardLast4)).map(i => [i.cardBrand.toLowerCase() + i.cardLast4, i])).values()];
  function support() {
    setNotice("Use Help & support in the sidebar to contact Bantico about this payment.");
    window.dispatchEvent(new Event("bantico:open-support"));
  }

  return <div className="bantico-billing"><style>{CSS}</style><div className="bil-shell">
    <div className="bil-topline"><strong>Bantico / Billing</strong><span>Outreach on demand</span></div>
    {selected && chosen ? (
      <main className="bil-detail">
        <button type="button" className="bil-back" onClick={() => setSelected(null)}><ArrowLeft size={16}/> Back to billing</button>
        <h1 className="bil-detailTitle">Payment details</h1>
        <p className="bil-detailSubtitle">Details for your recorded outreach payment.</p>
        <section className="bil-detailHero">
          <span className={`bil-status is-${chosen.state}`}>{STATUS_LABELS[chosen.state]}</span>
          <div className="bil-detailTotal">{money(chosen.amountMinor, chosen.currency)}</div>
          <strong style={{fontSize:16}}>{chosen.name}</strong>
          <div style={{color:"#75757d",marginTop:5,fontSize:13}}>{fullDate(chosen.date)}</div>
          <div className="bil-detailActions">
            {linkFor("View receipt", chosen.receiptUrl)}
            {linkFor("View invoice", chosen.invoiceUrl)}
            {linkFor("Download invoice", chosen.invoicePdfUrl)}
            {chosen.orderId ? <Link className="bil-soft" href={orderRoute}>View orders <ArrowRight size={15}/></Link> : null}
          </div>
          {!chosen.receiptUrl && !chosen.invoiceUrl && !chosen.invoicePdfUrl ?
            <p style={{fontSize:12,color:"#7a7a81",marginTop:16}}>No receipt or invoice link is stored for this payment yet.</p> : null}
        </section>
        <section className="bil-detailSection"><h3>Payment information</h3><dl>
          <div className="bil-def"><dt>Status</dt><dd>{STATUS_LABELS[chosen.state]}</dd></div>
          <div className="bil-def"><dt>Reference</dt><dd>{chosen.reference}</dd></div>
          <div className="bil-def"><dt>Payment date</dt><dd>{fullDate(chosen.date)}</dd></div>
          <div className="bil-def"><dt>Payment method</dt><dd>{chosen.cardLast4 ? `${chosen.cardBrand || "Card"} ending in ${chosen.cardLast4}` : "Not available"}</dd></div>
          {chosen.description && chosen.description !== chosen.name ? <div className="bil-def"><dt>Details</dt><dd>{chosen.description}</dd></div> : null}
        </dl></section>
        <button type="button" className="bil-helpRow" onClick={support}><HelpCircle size={19}/><span>Get help with this payment</span><ChevronRight size={19}/></button>
        {notice && <p className="bil-notice" role="status">{notice}</p>}
      </main>
    ) : (
      <main>
        <div className="bil-header"><div className="bil-heading"><h1>Billing</h1><p>Payments and receipts for your outreach orders, all in one place.</p></div><Link className="bil-black" href={orderRoute}><ShoppingBag size={17}/> View orders</Link></div>
        <div className="bil-tabs" role="tablist" aria-label="Billing sections">
          <button type="button" role="tab" aria-selected={tab === "payments"} className="bil-tab" onClick={() => setTab("payments")}>Payment history</button>
          <button type="button" role="tab" aria-selected={tab === "methods"} className="bil-tab" onClick={() => setTab("methods")}>Payment methods</button>
        </div>
        {anyError ? <p className="bil-notice bil-error" role="alert">Some billing records could not be loaded. Payment history may be incomplete because this workspace does not have access to all billing collections.</p> : null}
        {!organisationId || !workspaceId ? <p className="bil-notice">Select a workspace to view its billing details.</p> : null}
        {tab === "payments" ? <>
          <div className="bil-summary">
            <div className="bil-summaryCard"><div className="bil-summaryLabel"><Wallet size={17}/> Total recorded payments</div><div className="bil-summaryValue">{!allLoaded || anyError ? "—" : paid.length}</div><div className="bil-summarySmall">Paid orders shown in connected billing records</div></div>
            <div className="bil-summaryCard"><div className="bil-summaryLabel"><Receipt size={17}/> Available receipts</div><div className="bil-summaryValue">{!allLoaded || anyError ? "—" : receiptCount}</div><div className="bil-summarySmall">Payments with a receipt or invoice link</div></div>
          </div>
          {showTotal && paid.length > 0 ? <p style={{margin:"-14px 0 27px",fontSize:13,color:"#66666d"}}>Recorded paid amount: <strong style={{color:"#19191c"}}>{money(paidAmount,currencies[0])}</strong></p> : null}
          <div className="bil-sectionTop"><h2 className="bil-h2">Payment history</h2><label className="bil-search"><Search size={16}/><input aria-label="Search payments" placeholder="Search payments" value={search} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)}/>{search && <button type="button" style={{border:0,background:"none",display:"flex",padding:0}} aria-label="Clear search" onClick={() => setSearch("")}><X size={15}/></button>}</label></div>
          <div className="bil-pills" aria-label="Filter payments">{(["all","paid","pending","refunded","failed"] as Filter[]).map(s => <button key={s} type="button" className="bil-pill" aria-pressed={filter === s} onClick={() => setFilter(s)}>{s === "all" ? "All" : s[0].toUpperCase()+s.slice(1)}</button>)}</div>
          <div className="bil-list"><div className="bil-listTitle">{allLoaded ? `${filtered.length} ${filtered.length === 1 ? "payment" : "payments"}` : "Loading payment history…"}</div>
            {loadingData || workspaceLoading ? Array.from({length:4}).map((_,i) => <div key={i} className="bil-skeleton"><div className="bil-bone" style={{width:43,height:43}}/><div style={{flex:1,display:"grid",gap:10}}><div className="bil-bone" style={{width:"38%"}}/><div className="bil-bone" style={{width:"28%"}}/></div><div className="bil-bone" style={{width:70}}/></div>) :
              filtered.length ? filtered.map(item => <button key={item.id} type="button" className="bil-payment" onClick={() => {setNotice("");setSelected(item.id)}}>
                <span className="bil-payIcon"><Receipt size={20} strokeWidth={1.8}/></span>
                <span className="bil-payBody"><span className="bil-payName" style={{display:"block"}}>{item.name}</span><span className="bil-payMeta"><span>{shortDate(item.date)}</span><span className={`bil-status is-${item.state}`}>{STATUS_LABELS[item.state]}</span></span></span>
                <span className="bil-payAside"><span className="bil-payAmount">{money(item.amountMinor,item.currency)}</span><ChevronRight size={19} className="bil-payArrow"/></span>
              </button>) : <div className="bil-empty"><span className="bil-emptyMark"><Receipt size={29} strokeWidth={1.7}/></span><h3>{items.length && (filter !== "all" || search) ? "No matching payments" : anyError ? "Payment history unavailable" : !organisationId || !workspaceId ? "Select a workspace" : "No payments yet"}</h3><p>{items.length && (filter !== "all" || search) ? "Try changing your search or filters." : anyError ? "Some billing collections could not be read. Check workspace access and try again." : !organisationId || !workspaceId ? "Choose a workspace to see its payments." : "When billing is connected and you place a paid outreach order, its payment details will appear here."}</p>{!items.length ? <Link href={orderRoute} className="bil-black">View orders <ArrowRight size={16}/></Link> : <button type="button" className="bil-soft" onClick={() => {setSearch("");setFilter("all")}}>Clear filters</button>}</div>}
          </div>
          <p className="bil-footnote">This page displays available workspace billing records. Older outreach campaigns are not assumed to be paid orders. Receipt downloads appear only when a verified payment or invoice link has been stored.</p>
        </> : <div className="bil-methodLayout">
          <div className="bil-methodCard"><div className="bil-methodTitle"><CreditCard size={20}/> Payment methods</div>
            {savedCards.length ? <><p>Cards referenced in recorded payments. These are not necessarily saved for future checkout.</p>{savedCards.map(i => <div key={i.id} className="bil-cardChip"><CreditCard size={24}/><div>{i.cardBrand || "Card"} •••• {i.cardLast4}<small>Used for a previous payment</small></div><Check size={16} style={{marginLeft:"auto",color:"#298456"}}/></div>)}</> : <p>Saved payment methods are not available on this page yet. When payment management is connected, you will be able to review or update them securely.</p>}
          </div>
          <div className="bil-methodCard"><div className="bil-methodTitle"><FileText size={20}/> Billing information</div><p>Your payment details and invoices are handled as part of checkout. Billing address and tax details can be managed once the payment integration is connected.</p>
            {words(user?.email) ? <div className="bil-miniLine"><Mail size={15}/> Account email: {words(user?.email)}</div> : null}
          </div>
          <div className="bil-methodCard"><div className="bil-methodTitle"><ShieldCheck size={20}/> Pay only when you order</div><p>Bantico is designed for one-time outreach orders, not a recurring monthly plan. Payment and invoice management will be available once checkout is connected.</p></div>
          <button type="button" className="bil-helpRow" onClick={support}><CircleHelp size={20}/><span>Need help with billing?</span><ChevronRight size={20}/></button>
          {notice && <p className="bil-notice" role="status">{notice}</p>}
        </div>}
      </main>
    )}
  </div></div>;
}
