"use client";

/**
 * Shared Bantico pricing screen used by the header's Go Premium action and the
 * seven-day trial access gate.
 *
 * Plans: Starter ($49, 200 social outreach) and Growth ($99, 600 social outreach
 * + email with 1 warm inbox). Growth has a slider to add warm inboxes / email
 * volume; the chosen number is passed to onCheckout as extraEmailInboxes.
 *
 * Layout: centered plan cards on top, full feature comparison below with a
 * sticky plan/price header, AI agents, channels, and a LinkedIn vs Sales
 * Navigator explainer.
 *
 * Logos:
 *  - Third-party logos come from the Brandfetch Logo API (hotlinked CDN, as
 *    Brandfetch requires). Set NEXT_PUBLIC_BRANDFETCH_CLIENT_ID.
 *  - Bantico logo is loaded from NEXT_PUBLIC_BANTICO_LOGO_URL or /Bantico_Logo.svg (public folder).
 *
 * Billing is handled by the caller and verified server-side by Stripe.
 */
import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowRight, Bot, Check, CreditCard, Flame, Hash, Info, Layers, LockKeyhole,
  LogOut, Mail, MessageCircle, Radar, Send, ShieldCheck, Swords, X,
} from "lucide-react";

export type BanticoPaidPlan = "individual" | "team";

type Cell = "included" | "unavailable" | "planned" | "configuring" | string;
type FeatureRow = { name: string; trial?: Cell; individual: Cell; team: Cell; note?: string; logo?: string; icon?: React.ReactNode };
type FeatureSection = { title: string; rows: FeatureRow[] };
type FeatureGroup = { title: string; sections: FeatureSection[] };
type CardFeature = { icon: React.ReactNode; strong: string; rest: string; info?: string };

type PlanItem = {
  id: BanticoPaidPlan;
  label: string;
  badge: string;
  tagline: string;
  price: string;
  featured?: boolean;
  features: CardFeature[];
};

// ---------------------------------------------------------------------------
// Logos
// ---------------------------------------------------------------------------
// The Brandfetch client ID is public by design (it's sent in every logo URL),
// so a hardcoded fallback is safe. Env var still wins if set.
const BRANDFETCH_CLIENT_ID = process.env.NEXT_PUBLIC_BRANDFETCH_CLIENT_ID || "1idHhyM4UatCQKFblcg";
const BANTICO_LOGO_URL = process.env.NEXT_PUBLIC_BANTICO_LOGO_URL || "/Bantico_Logo.svg";

function brandfetchIcon(domain: string, px: number) {
  // Request 3x the display size for crisp retina rendering.
  const s = px * 3;
  return `https://cdn.brandfetch.io/domain/${domain}/w/${s}/h/${s}/fallback/lettermark/type/icon?c=${BRANDFETCH_CLIENT_ID}`;
}

function BrandLogo({ domain, name, size = 22 }: { domain: string; name: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  if (!BRANDFETCH_CLIENT_ID || failed) {
    return (
      <span className="bpm-logo-fallback" style={{ width: size, height: size }} aria-hidden="true">
        {name.charAt(0)}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img className="bpm-logo" src={brandfetchIcon(domain, size)} alt={`${name} logo`}
      width={size} height={size} loading="lazy" onError={() => setFailed(true)} />
  );
}

function BanticoLogo() {
  const size = 28;
  return (
    <span className="bpm-brand">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={BANTICO_LOGO_URL} alt="" aria-hidden="true" width={size} height={size} draggable={false}
        style={{ display: "block", width: size, height: size, minWidth: size, minHeight: size, objectFit: "contain" }} />
      <span className="bpm-wordmark">Bantico</span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Plans. Plan ids stay "individual" / "team" so your Stripe wiring keeps working:
//   individual = Starter ($49), team = Growth ($99 + optional email add-on).
// Make sure the Stripe prices match these numbers.
// ---------------------------------------------------------------------------
const TRIAL_DAYS = 7;
const TRIAL_OUTREACH_PER_WEEK = 5;     // free trial: 5 outreach per week
const STARTER_PRICE = 49;
const GROWTH_PRICE = 99;
const STARTER_SOCIAL_OUTREACH = 200;   // LinkedIn / Reddit / X outreach per month
const GROWTH_SOCIAL_OUTREACH = 600;

// Email on Growth: 1 warm inbox included, more can be added with the slider.
const EMAIL_INCLUDED_INBOXES = 1;
const EMAILS_PER_INBOX = 500;          // monthly sends per warm inbox
const EXTRA_INBOX_PRICE = 29;          // $ per extra warm inbox per month
const EMAIL_MAX_EXTRA_INBOXES = 10;    // slider steps

const fmt = (n: number) => n.toLocaleString("en-US");

const PLAN_ITEMS: PlanItem[] = [
  {
    id: "individual", label: "Starter", badge: "Starter", tagline: "For founders landing their first customers",
    price: String(STARTER_PRICE),
    features: [
      { icon: <Send />, strong: `${fmt(STARTER_SOCIAL_OUTREACH)} outreach`, rest: " per month on LinkedIn, Reddit and X" },
      { icon: <Radar />, strong: "Outreach and Opportunities", rest: " agents" },
      { icon: <Swords />, strong: "Competitor, brand and keyword", rest: " agents" },
      { icon: <Bot />, strong: "Follow-ups", rest: " that keep conversations moving" },
    ],
  },
  {
    id: "team", label: "Growth", badge: "Growth", tagline: "Social and email outreach that scales with you",
    price: String(GROWTH_PRICE),
    featured: true,
    features: [
      { icon: <Layers />, strong: "Everything in Starter", rest: "" },
      { icon: <Send />, strong: `${fmt(GROWTH_SOCIAL_OUTREACH)} outreach`, rest: " per month on LinkedIn, Reddit and X" },
      { icon: <Mail />, strong: "Email outreach", rest: ` with ${EMAIL_INCLUDED_INBOXES} warm inbox included` },
      { icon: <Flame />, strong: "Warm inboxes only", rest: ", never cold", info: "Every inbox is warmed up before it sends, so your emails land in the inbox." },
    ],
  },
];

// ---------------------------------------------------------------------------
// AI models in the coverage block. `domain` is used for the Brandfetch logo.
// ---------------------------------------------------------------------------
type ModelItem = { name: string; domain: string; plans: BanticoPaidPlan[] };
const AI_MODELS: ModelItem[] = [
  { name: "ChatGPT", domain: "chatgpt.com", plans: ["individual", "team"] },
  { name: "Claude", domain: "claude.ai", plans: ["individual", "team"] },
];

const COVERAGE_ROWS: FeatureRow[] = [
  { name: "Social outreach", note: "LinkedIn, Reddit and X", trial: `${TRIAL_OUTREACH_PER_WEEK} / week`, individual: `${fmt(STARTER_SOCIAL_OUTREACH)} / month`, team: `${fmt(GROWTH_SOCIAL_OUTREACH)} / month` },
  { name: "Emails per month", individual: "unavailable", team: `${fmt(EMAIL_INCLUDED_INBOXES * EMAILS_PER_INBOX)} included` },
  { name: "Warm email inboxes", note: "Warmed up before they send. Never cold.", individual: "unavailable", team: `${EMAIL_INCLUDED_INBOXES} included` },
  { name: "Add inboxes and email volume", individual: "unavailable", team: `$${EXTRA_INBOX_PRICE} / inbox / mo` },
  { name: "Automatic model selection per workflow", individual: "included", team: "included" },
];

const FEATURE_GROUPS: FeatureGroup[] = [
  { title: "AI agents", sections: [
    { title: "Agents", rows: [
      { name: "Outreach", icon: <Send />, note: "Find and reach ideal customers", individual: "included", team: "included" },
      { name: "Opportunities", icon: <Radar />, note: "Find people looking for solutions", individual: "included", team: "included" },
      { name: "Competitors", icon: <Swords />, note: "Find unhappy competitor customers", individual: "included", team: "included" },
      { name: "Brand mentions", icon: <MessageCircle />, note: "Track what people say about you", individual: "included", team: "included" },
      { name: "Follow-ups", icon: <Bot />, note: "Keep conversations moving", individual: "included", team: "included" },
      { name: "Keywords", icon: <Hash />, note: "Monitor topics and phrases", individual: "included", team: "included" },
    ]},
    { title: "Every agent includes", rows: [
      { name: "AI-assisted prospect research", individual: "included", team: "included" },
      { name: "AI-assisted message drafting", individual: "included", team: "included" },
      { name: "Lead and message approvals", individual: "included", team: "included" },
      { name: "Conversation and reply tracking", individual: "included", team: "included" },
      { name: "LinkedIn profile-trust check", individual: "included", team: "included" },
    ]},
  ]},
  { title: "Channels", sections: [
    { title: "Sources and outreach channels", rows: [
      { name: "LinkedIn", logo: "linkedin.com", individual: "included", team: "included" },
      { name: "LinkedIn Sales Navigator", logo: "linkedin.com", individual: "included", team: "included",
        note: "Requires your own Sales Navigator subscription." },
      { name: "Reddit", logo: "reddit.com", individual: "included", team: "included" },
      { name: "X", logo: "x.com", individual: "included", team: "included" },
      { name: "Email", logo: undefined, icon: <Mail />, note: "Sent from warm inboxes", individual: "unavailable", team: "included" },
    ]},
  ]},
];

// ---------------------------------------------------------------------------
// LinkedIn classic vs Sales Navigator — what the customer gets with each.
// ---------------------------------------------------------------------------
type LinkedInRow = { name: string; classic: Cell; salesNav: Cell; note?: string };
const LINKEDIN_ROWS: LinkedInRow[] = [
  { name: "Find leads", classic: "Standard LinkedIn search",
    salesNav: "Advanced filters: seniority, company size, function, job changes" },
  { name: "Results per search", classic: "Up to 1,000", salesNav: "Up to 2,500" },
  { name: "Connection requests", classic: "included", salesNav: "included",
    note: "Sent within LinkedIn's weekly limits to keep your account safe." },
  { name: "Personal note on connection requests", classic: "Limited on free accounts", salesNav: "included" },
  { name: "Messages to your connections", classic: "included", salesNav: "included" },
  { name: "Message people you're not connected to", classic: "unavailable", salesNav: "InMail credits" },
  { name: "Follow-ups and reply tracking", classic: "included", salesNav: "included" },
];

export type PricingPlansModalProps = {
  open: boolean;
  blocking?: boolean;
  trialEnded?: boolean;
  selectedPlan: BanticoPaidPlan;
  onSelectPlan: (plan: BanticoPaidPlan) => void;
  /** extraEmailInboxes is only set for Growth ("team"); 0 when none were added. */
  onCheckout: (plan: BanticoPaidPlan, options?: { extraEmailInboxes: number }) => void;
  onClose?: () => void;
  onPortal?: () => void;
  onLogout?: () => void;
  busy?: boolean;
  error?: string;
  hasStripeCustomer?: boolean;
  canManageBilling?: boolean;
  adminPreview?: boolean;
};

function ComparisonCell({ value }: { value: Cell }) {
  if (value === "included") {
    return <span className="bpm-check" aria-label="Included"><Check size={20} strokeWidth={1.75} /></span>;
  }
  if (value === "unavailable") return <span className="bpm-dash" aria-label="Not included">—</span>;
  if (value === "planned" || value === "configuring") return <span className="bpm-pending">Coming soon</span>;
  return <span className="bpm-value">{value}</span>;
}

/** The free trial gets what Starter gets unless a row says otherwise. */
const trialCell = (row: { trial?: Cell; individual: Cell }) => row.trial ?? row.individual;

function ModelList({ plan }: { plan: BanticoPaidPlan }) {
  const models = AI_MODELS.filter((m) => m.plans.includes(plan));
  if (!models.length) return <span className="bpm-dash">—</span>;
  return (
    <ul className="bpm-models">
      {models.map((m) => (
        <li key={m.name}>
          <BrandLogo domain={m.domain} name={m.name} />
          <span>{m.name}</span>
        </li>
      ))}
    </ul>
  );
}

function FeatureLabel({ name, note, logo, icon }: { name: string; note?: string; logo?: string; icon?: React.ReactNode }) {
  return (
    <span className="bpm-feature">
      {icon ? <span className="bpm-agent-icon" aria-hidden="true">{icon}</span> : null}
      {logo ? <BrandLogo domain={logo} name={name} size={20} /> : null}
      <span>
        <span className="bpm-feature-label">{name}</span>
        {note && <span className="bpm-feature-note">{note}</span>}
      </span>
    </span>
  );
}

function EmailVolumeSlider({ value, onChange, disabled }: { value: number; onChange: (v: number) => void; disabled?: boolean }) {
  const steps = EMAIL_MAX_EXTRA_INBOXES;
  const p = value / steps;
  const inboxes = EMAIL_INCLUDED_INBOXES + value;
  const emails = inboxes * EMAILS_PER_INBOX;
  return (
    <div className="bpm-email">
      <div className="bpm-email-head">
        <span className="bpm-email-label">Email volume</span>
        <span className="bpm-email-sub">{inboxes} warm {inboxes === 1 ? "inbox" : "inboxes"}</span>
      </div>
      <div className="bpm-email-amount">
        <span className="bpm-email-big">{fmt(emails)}</span>
        <span className="bpm-email-unit">emails / month</span>
      </div>
      <div className="bpm-slider">
        <div className="bpm-slider-track" aria-hidden="true">
          {/* The blob always shows (40px at the start), then a 4px gap, then the thumb. */}
          {Array.from({ length: steps }, (_, i) => i + 1).map((i) => (
            <span key={i} className="bpm-slider-dot" style={{ left: `calc(44px + (100% - 76px) * ${i / steps} + 12px)` }} />
          ))}
          <span className="bpm-slider-fill" style={{ width: `calc(40px + (100% - 76px) * ${p})` }} />
          <span className="bpm-slider-thumb" style={{ left: `calc(44px + (100% - 76px) * ${p})` }} />
        </div>
        <input className="bpm-slider-input" type="range" min={0} max={steps} step={1} value={value}
          disabled={disabled} onChange={(e) => onChange(Number(e.target.value))}
          aria-label="Email volume"
          aria-valuetext={`${fmt(emails)} emails per month, ${inboxes} warm inboxes`} />
      </div>
      <p className="bpm-email-note">
        {value === 0
          ? `Included in Growth. Add inboxes for +${fmt(EMAILS_PER_INBOX)} emails each.`
          : `+${value} ${value === 1 ? "inbox" : "inboxes"} · +$${value * EXTRA_INBOX_PRICE}/mo`}
      </p>
    </div>
  );
}

const STYLES = `
.bpm-root,.bpm-root *,.bpm-root *::before,.bpm-root *::after{box-sizing:border-box}
.bpm-root{position:fixed;inset:0;z-index:2147483645;overflow-y:auto;overscroll-behavior:contain;background:#f2f2f2;color:#171717;font-family:Geist,Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale}
.bpm-root :where(h1,h2,h3,p,ul){margin:0;padding:0}.bpm-root :where(ul){list-style:none}
.bpm-root :where(button){font:inherit;cursor:pointer}.bpm-root :where(button:disabled){cursor:not-allowed;opacity:.5}

.bpm-close{position:fixed;top:24px;left:24px;z-index:5;width:40px;height:40px;border:0;border-radius:999px;background:#fff;color:#171717;display:grid;place-items:center;box-shadow:0 1px 2px #0000000a,0 3px 6px -2px #0000000a;transition:background .15s}
.bpm-close:hover{background:#f2f2f2}.bpm-close:focus-visible{outline:2px solid #0072f5;outline-offset:2px}

.bpm-shell{max-width:1256px;margin:0 auto;padding:0 32px 96px}

/* Logos */
.bpm-logo{display:block;flex-shrink:0;border-radius:6px;object-fit:contain}
.bpm-logo-fallback{display:inline-grid;place-items:center;flex-shrink:0;border-radius:6px;background:#171717;color:#fff;font-size:11px;font-weight:600}
.bpm-brand{display:inline-flex;align-items:center;gap:7px}
.bpm-wordmark{font-size:24px;line-height:24px;font-weight:500;letter-spacing:-.6px}

/* Hero */
.bpm-hero{min-height:100svh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:48px;padding:64px 0 48px}
.bpm-header{display:flex;flex-direction:column;align-items:center;gap:24px;text-align:center;padding:0 16px}
.bpm-heading{display:flex;flex-direction:column;align-items:center;gap:10px}
.bpm-title{max-width:32rem;text-wrap:balance;font-family:"Reckless Standard","Instrument Serif",Georgia,serif;font-weight:400;font-size:40px;line-height:50px;letter-spacing:-.8px}
.bpm-sub{max-width:32rem;text-wrap:balance;font-size:20px;line-height:24px;color:#666}
.bpm-guarantees{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:16px 24px;padding:6px 0}
.bpm-guarantees span{display:inline-flex;align-items:center;gap:6px;font-size:15px;line-height:20px;font-weight:500;letter-spacing:-.28px}
.bpm-guarantees svg{width:16px;height:16px;flex-shrink:0}

/* Plan cards */
.bpm-cards{display:flex;align-items:stretch;justify-content:center;gap:32px;width:100%}
.bpm-card{display:flex;flex-direction:column;justify-content:space-between;gap:24px;width:408px;max-width:100%;padding:24px;border-radius:32px;background:#fafafa;box-shadow:0 1px 2px #0000000a,0 4px 8px -2px #0000000f}
.bpm-card-top{display:flex;flex-direction:column;gap:16px}
.bpm-card-head{display:flex;flex-direction:column;gap:6px}
.bpm-card-brandrow{display:flex;align-items:center;gap:8px}
.bpm-badge{display:inline-flex;align-items:center;white-space:nowrap;border-radius:999px;padding:2px 8px;font-size:12px;line-height:16px;font-weight:500;letter-spacing:.12px;background:#f2f2f2;color:#171717}
.bpm-badge.dark{background:#171717;color:#fff}
.bpm-card-pricing{display:flex;align-items:baseline;gap:6px;margin-top:10px}
.bpm-card-amount{font-size:40px;line-height:44px;font-weight:600;letter-spacing:-1.5px;font-variant-numeric:tabular-nums}
.bpm-card-per{font-size:15px;color:#8f8f8f}
.bpm-card-price{font-size:15px;line-height:20px;letter-spacing:-.28px;color:#666}
.bpm-card-price strong{color:#171717;font-weight:600}
.bpm-card-features{display:flex;flex-direction:column}
.bpm-card-features li{display:flex;align-items:center;gap:12px;padding:12px 0}
.bpm-card-icon{display:flex;align-items:center;justify-content:center;width:20px;height:20px;flex-shrink:0;color:#171717}
.bpm-card-icon svg{width:16px;height:16px}
.bpm-card-text{font-size:15px;line-height:20px;letter-spacing:-.28px}
.bpm-card-text strong{font-weight:600}
.bpm-info-btn{position:relative;display:flex;align-items:center;justify-content:center;width:14px;height:14px;flex-shrink:0;border:0;padding:0;background:none;color:#8f8f8f}
.bpm-info-btn svg{width:14px;height:14px}
.bpm-info-btn::after{content:attr(data-tip);position:absolute;bottom:calc(100% + 8px);left:50%;transform:translateX(-50%);width:max-content;max-width:220px;padding:8px 10px;border-radius:8px;background:#171717;color:#fff;font-size:12px;line-height:16px;font-weight:400;text-align:left;white-space:normal;opacity:0;pointer-events:none;transition:opacity .15s;z-index:3}
.bpm-info-btn:hover::after,.bpm-info-btn:focus-visible::after{opacity:1}
.bpm-card-cta{height:48px;width:100%;display:inline-flex;align-items:center;justify-content:center;gap:8px;border:0;border-radius:999px;padding:0 24px;font-size:17px;line-height:24px;font-weight:500;letter-spacing:-.34px;background:#f2f2f2;color:#171717;transition:background .15s}
.bpm-card-cta:hover:not(:disabled){background:#ebebeb}
.bpm-card[data-featured="true"] .bpm-card-cta{background:#171717;color:#f2f2f2}
.bpm-card[data-featured="true"] .bpm-card-cta:hover:not(:disabled){background:#333}
.bpm-card-cta:focus-visible{outline:2px solid #0072f5;outline-offset:2px}

.bpm-email{display:flex;flex-direction:column;gap:10px;padding:16px;border-radius:20px;background:#fff;box-shadow:0 0 0 1px #ebebeb}
.bpm-email-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.bpm-email-label{font-size:13px;font-weight:600;letter-spacing:-.1px}
.bpm-email-sub{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:999px;background:#f1f1fe;color:#6f6ae8;font-size:12px;font-weight:500}
.bpm-email-amount{display:flex;align-items:baseline;gap:8px}
.bpm-email-big{font-size:36px;line-height:40px;font-weight:600;letter-spacing:-1.2px;color:#918df6;font-variant-numeric:tabular-nums}
.bpm-email-unit{font-size:15px;color:#8f8f8f}
.bpm-email-note{font-size:12px;line-height:16px;color:#8f8f8f}
.bpm-slider{position:relative;height:48px;user-select:none}
.bpm-slider-track{position:absolute;inset:0}
.bpm-slider-dot{position:absolute;top:50%;width:8px;height:8px;margin-top:-4px;border-radius:999px;background:#00000014}
.bpm-slider-fill{position:absolute;top:8px;left:0;height:32px;border-radius:999px;background:linear-gradient(90deg,#bed5fe,#bed5fe 35%,#00c4ff);box-shadow:inset 0 0 0 1px #ffffff40;transition:width .12s ease-out}
.bpm-slider-thumb{position:absolute;top:8px;width:32px;height:32px;border-radius:999px;background:#fff;box-shadow:0 1px 3px #0000001f,0 4px 10px #00000014;transition:left .12s ease-out}
.bpm-slider-input{position:absolute;top:0;bottom:0;left:44px;width:calc(100% - 44px);height:100%;margin:0;opacity:0;cursor:grab;-webkit-appearance:none;appearance:none}
.bpm-slider-input:active{cursor:grabbing}
.bpm-slider-input:disabled{cursor:not-allowed}
.bpm-slider-input::-webkit-slider-thumb{-webkit-appearance:none;width:32px;height:32px}
.bpm-slider-input::-moz-range-thumb{width:32px;height:32px;border:0}
.bpm-slider:has(.bpm-slider-input:focus-visible) .bpm-slider-thumb{outline:2px solid #0072f5;outline-offset:2px}
@media(prefers-reduced-motion:reduce){.bpm-slider-fill,.bpm-slider-thumb{transition:none}}

.bpm-trial{display:flex;align-items:center;gap:10px;max-width:848px;width:100%;margin-bottom:-16px;padding:12px 16px;border-radius:16px;background:#fff;box-shadow:0 0 0 1px #ebebeb;font-size:15px;line-height:20px;letter-spacing:-.28px;color:#666}
.bpm-trial strong{color:#171717;font-weight:600}
.bpm-trial-tag{flex-shrink:0;padding:2px 8px;border-radius:999px;background:#f1f1fe;color:#6f6ae8;font-size:12px;line-height:16px;font-weight:500}
@media(max-width:720px){.bpm-trial{flex-direction:column;align-items:flex-start;margin-bottom:0}}

.bpm-meta{display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center}
.bpm-meta-status{font-size:13px;color:#8f8f8f}
.bpm-meta-actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:8px 20px}
.bpm-link{border:0;background:none;padding:0;display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:500;color:#666}
.bpm-link:hover:not(:disabled){color:#171717}
.bpm-alert{max-width:560px;border:1px solid #facaca;background:#fff0f0;color:#cb2a2f;border-radius:12px;padding:11px 14px;font-size:13px;line-height:1.5}
.bpm-scroll-hint{font-size:13px;color:#8f8f8f}

/* Comparison */
.bpm-compare{max-width:1120px;margin:0 auto}
.bpm-compare + .bpm-compare{margin-top:96px}
.bpm-compare-head{text-align:center;margin:0 0 32px;display:flex;flex-direction:column;gap:10px;align-items:center}
.bpm-compare-head h2{font-family:"Reckless Standard","Instrument Serif",Georgia,serif;font-weight:400;font-size:36px;line-height:48px;letter-spacing:-.72px}
.bpm-compare-head p{max-width:36rem;font-size:17px;line-height:24px;color:#666;letter-spacing:-.34px}
.bpm-table-wrap{border:1px solid #e5e5e5;border-radius:16px;background:#fff}
.bpm-table{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed}
.bpm-table col.bpm-col-feature{width:31%}
.bpm-table thead th{position:sticky;top:0;z-index:2;background:#fff;padding:22px;border-bottom:1px solid #ebebeb;font-weight:400;text-align:center;vertical-align:middle}
.bpm-table thead th:first-child{text-align:left;font-size:15px;font-weight:600;border-top-left-radius:16px}
.bpm-table thead th:last-child{border-top-right-radius:16px}
.bpm-plan-col{display:inline-flex;align-items:center;gap:10px;font-size:15px;color:#8f8f8f;letter-spacing:-.28px}
.bpm-plan-col i{width:4px;height:4px;border-radius:999px;background:#c9c9c9}
.bpm-plan-col b{font-weight:500;color:#171717}
.bpm-table thead th[data-selected="true"] .bpm-plan-col{color:#171717}
.bpm-head-logo{display:inline-flex;align-items:center;gap:10px;font-size:15px;font-weight:500;color:#171717}
.bpm-table td{padding:20px 22px;border-top:1px solid #ebebeb;font-size:16px;line-height:22px;text-align:center;vertical-align:middle}
.bpm-table tbody tr:first-child td{border-top:0}
.bpm-table td:first-child{text-align:left}
.bpm-table td + td{border-left:1px solid #ebebeb}
.bpm-row-models td{vertical-align:top;padding-top:24px;padding-bottom:28px}
.bpm-row-models td:first-child{font-size:18px}
.bpm-group-row td{background:#fafafa;padding:44px 22px 18px;font-size:24px;line-height:32px;font-weight:600;letter-spacing:-.4px;border-left:0!important}
.bpm-section-row td{background:#f2f2f2;color:#8f8f8f;padding:16px 22px;font-size:16px;border-left:0!important}
.bpm-table tbody tr:last-child td:first-child{border-bottom-left-radius:16px}
.bpm-table tbody tr:last-child td:last-child{border-bottom-right-radius:16px}
.bpm-feature{display:flex;align-items:center;gap:12px}
.bpm-agent-icon{display:grid;place-items:center;width:36px;height:36px;flex-shrink:0;border-radius:10px;background:#f2f2f2;color:#171717}
.bpm-agent-icon svg{width:18px;height:18px}
.bpm-feature-label{font-weight:400}
.bpm-feature-note{display:block;margin-top:3px;color:#8f8f8f;font-size:13px;line-height:18px}
.bpm-check{display:inline-grid;place-items:center;color:#171717}
.bpm-dash{font-size:18px;color:#a8a8a8}
.bpm-pending{font-size:14px;color:#8f8f8f}
.bpm-value{font-size:15px;color:#171717}

.bpm-models{display:flex;flex-direction:column;gap:14px;align-items:flex-start;text-align:left;padding-left:8px}
.bpm-models li{display:flex;align-items:center;gap:10px;font-size:15px;line-height:20px}

.bpm-foot-note{margin:28px auto 0;max-width:640px;text-align:center;font-size:13px;line-height:1.6;color:#8f8f8f}

@media(max-width:1024px){.bpm-cards{flex-direction:column-reverse;align-items:center}.bpm-card{width:100%;max-width:408px}}
@media(max-width:720px){
  .bpm-shell{padding:0 16px 64px}
  .bpm-hero{padding:72px 0 40px;gap:32px;min-height:auto}
  .bpm-title{font-size:34px;line-height:40px;letter-spacing:-.64px}
  .bpm-sub{font-size:18px}
  .bpm-close{top:12px;right:16px;left:auto}
  .bpm-guarantees{gap:10px 16px}
  .bpm-card{padding:16px;border-radius:24px}
  .bpm-compare-head h2{font-size:28px;line-height:36px}
  .bpm-compare + .bpm-compare{margin-top:64px}
  .bpm-table-wrap{overflow-x:auto}
  .bpm-table{min-width:620px}
  .bpm-table thead th{position:static}
}
`;

export default function PricingPlansModal(props: PricingPlansModalProps) {
  const {
    open, blocking = false, trialEnded = false, selectedPlan, onSelectPlan,
    onCheckout, onClose, onPortal, onLogout, busy = false, error = "",
    hasStripeCustomer = false, canManageBilling = true, adminPreview = false,
  } = props;
  const [mounted, setMounted] = useState(false);
  const [extraInboxes, setExtraInboxes] = useState(0);

  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const original = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !blocking && !busy) onClose?.();
    };
    document.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = original; document.removeEventListener("keydown", onKey); };
  }, [open, blocking, busy, onClose]);

  if (!open || !mounted) return null;
  const actionBlocked = busy || !canManageBilling || adminPreview;

  const planTotal = (plan: BanticoPaidPlan) =>
    plan === "team" ? GROWTH_PRICE + extraInboxes * EXTRA_INBOX_PRICE : STARTER_PRICE;

  const startCheckout = (plan: BanticoPaidPlan) => {
    onSelectPlan(plan);
    if (!actionBlocked) onCheckout(plan, { extraEmailInboxes: plan === "team" ? extraInboxes : 0 });
  };

  // Shown to team members who can't pay. Admin preview stays silent (button is just disabled).
  const statusText = !adminPreview && !canManageBilling ? "Ask your workspace owner to upgrade." : "";
  const showPortal = hasStripeCustomer && onPortal && !adminPreview && canManageBilling;

  return createPortal(
    <div className="bpm-root" role="dialog" aria-modal="true" aria-labelledby="bpm-title" aria-describedby="bpm-subtitle">
      <style>{STYLES}</style>
      {!blocking && onClose ? (
        <button className="bpm-close" type="button" aria-label="Close plans" onClick={onClose} disabled={busy}>
          <X size={16} />
        </button>
      ) : null}

      <div className="bpm-shell">
        {/* ---------- Hero: header + plan cards ---------- */}
        <section className="bpm-hero">
          <header className="bpm-header">
            <div className="bpm-heading">
              <h1 className="bpm-title" id="bpm-title">{trialEnded ? "Your free trial has ended" : "Choose your plan"}</h1>
              <p className="bpm-sub" id="bpm-subtitle">{trialEnded
                ? `Your ${TRIAL_DAYS}-day trial is over. Pick a plan to keep your agents running. Your leads, settings and conversations stay saved.`
                : "Pick the plan that fits your customer acquisition workflow."}</p>
            </div>
            <div className="bpm-guarantees">
              <span><CreditCard /> Secure Stripe checkout</span>
              <span><ShieldCheck /> Workspace data stays saved</span>
              <span><LockKeyhole /> Access tied to your subscription</span>
            </div>
          </header>

          {!trialEnded ? (
            <div className="bpm-trial">
              <span className="bpm-trial-tag">Free trial</span>
              <span>
                Every account starts with a <strong>{TRIAL_DAYS}-day free trial</strong> with{" "}
                <strong>{TRIAL_OUTREACH_PER_WEEK} outreach per week</strong>. Upgrade any time to reach more people.
              </span>
            </div>
          ) : null}

          <div className="bpm-cards" role="group" aria-label="Subscription plans">
            {PLAN_ITEMS.map((plan) => (
              <article className="bpm-card" key={plan.id}
                data-featured={plan.featured ? "true" : "false"}
                data-selected={selectedPlan === plan.id ? "true" : "false"}>
                <div className="bpm-card-top">
                  <div className="bpm-card-head">
                    <div className="bpm-card-brandrow">
                      <BanticoLogo />
                      <span className={`bpm-badge${plan.featured ? " dark" : ""}`}>{plan.badge}</span>
                    </div>
                    <div className="bpm-card-pricing">
                      <span className="bpm-card-amount">${planTotal(plan.id)}</span>
                      <span className="bpm-card-per">/ month</span>
                    </div>
                    <p className="bpm-card-price">{plan.tagline}</p>
                  </div>
                  <ul className="bpm-card-features">
                    {plan.features.map((f) => (
                      <li key={f.strong}>
                        <span className="bpm-card-icon" aria-hidden="true">{f.icon}</span>
                        <span className="bpm-card-text"><strong>{f.strong}</strong>{f.rest}</span>
                        {f.info ? (
                          <button type="button" className="bpm-info-btn" aria-label={f.info} data-tip={f.info}>
                            <Info />
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                  {plan.id === "team" ? (
                    <EmailVolumeSlider value={extraInboxes} onChange={setExtraInboxes} disabled={busy} />
                  ) : null}
                </div>
                <button type="button" className="bpm-card-cta" disabled={actionBlocked}
                  aria-pressed={selectedPlan === plan.id} onClick={() => startCheckout(plan.id)}>
                  {busy && selectedPlan === plan.id ? "Opening checkout…" : `Continue with ${plan.label} · $${planTotal(plan.id)}/mo`}
                  {!busy ? <ArrowRight size={17} /> : null}
                </button>
              </article>
            ))}
          </div>

          <div className="bpm-meta">
            {error ? <p className="bpm-alert" role="alert">{error}</p> : null}
            {statusText ? <p className="bpm-meta-status">{statusText}</p> : null}
            {showPortal || onLogout ? (
              <div className="bpm-meta-actions">
                {showPortal ? (
                  <button type="button" className="bpm-link" disabled={busy} onClick={onPortal}>
                    <CreditCard size={13} /> Manage billing
                  </button>
                ) : null}
                {onLogout ? (
                  <button type="button" className="bpm-link" disabled={busy} onClick={onLogout}>
                    <LogOut size={13} /> Log out
                  </button>
                ) : null}
              </div>
            ) : null}
            <p className="bpm-scroll-hint">Compare every feature below</p>
          </div>
        </section>

        {/* ---------- Plan comparison ---------- */}
        <section className="bpm-compare" aria-labelledby="bpm-comparison-title">
          <div className="bpm-compare-head">
            <h2 id="bpm-comparison-title">Compare plans</h2>
            <p>Every AI agent, channel and model, side by side.</p>
          </div>

          <div className="bpm-table-wrap">
            <table className="bpm-table">
              <colgroup><col className="bpm-col-feature" /><col /><col /><col /></colgroup>
              <thead>
                <tr>
                  <th scope="col">Plan coverage</th>
                  <th scope="col">
                    <span className="bpm-plan-col">Free trial<i aria-hidden="true" /><b>{TRIAL_DAYS} days</b></span>
                  </th>
                  {PLAN_ITEMS.map((p) => (
                    <th scope="col" key={p.id} data-selected={selectedPlan === p.id}>
                      <span className="bpm-plan-col">
                        {p.label}<i aria-hidden="true" /><b>${p.price} /mo</b>
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr className="bpm-row-models">
                  <td>Available AI models</td>
                  <td><ModelList plan="individual" /></td>
                  <td><ModelList plan="individual" /></td>
                  <td><ModelList plan="team" /></td>
                </tr>
                {COVERAGE_ROWS.map((row) => (
                  <tr key={row.name}>
                    <td><FeatureLabel {...row} /></td>
                    <td><ComparisonCell value={trialCell(row)} /></td>
                    <td><ComparisonCell value={row.individual} /></td>
                    <td><ComparisonCell value={row.team} /></td>
                  </tr>
                ))}
                {FEATURE_GROUPS.map((group) => (
                  <React.Fragment key={group.title}>
                    <tr className="bpm-group-row"><td colSpan={4}>{group.title}</td></tr>
                    {group.sections.map((section) => (
                      <React.Fragment key={section.title}>
                        <tr className="bpm-section-row"><td colSpan={4}>{section.title}</td></tr>
                        {section.rows.map((row) => (
                          <tr key={row.name}>
                            <td><FeatureLabel {...row} /></td>
                            <td><ComparisonCell value={trialCell(row)} /></td>
                            <td><ComparisonCell value={row.individual} /></td>
                            <td><ComparisonCell value={row.team} /></td>
                          </tr>
                        ))}
                      </React.Fragment>
                    ))}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* ---------- LinkedIn vs Sales Navigator ---------- */}
        <section className="bpm-compare" aria-labelledby="bpm-linkedin-title">
          <div className="bpm-compare-head">
            <h2 id="bpm-linkedin-title">LinkedIn or Sales Navigator?</h2>
            <p>Bantico works with both. Here is what changes when you connect a Sales Navigator account.</p>
          </div>

          <div className="bpm-table-wrap">
            <table className="bpm-table">
              <colgroup><col className="bpm-col-feature" /><col /><col /></colgroup>
              <thead>
                <tr>
                  <th scope="col">What you get</th>
                  <th scope="col"><span className="bpm-head-logo"><BrandLogo domain="linkedin.com" name="LinkedIn" size={20} /> LinkedIn</span></th>
                  <th scope="col"><span className="bpm-head-logo"><BrandLogo domain="linkedin.com" name="LinkedIn" size={20} /> Sales Navigator</span></th>
                </tr>
              </thead>
              <tbody>
                {LINKEDIN_ROWS.map((row) => (
                  <tr key={row.name}>
                    <td><FeatureLabel name={row.name} note={row.note} /></td>
                    <td><ComparisonCell value={row.classic} /></td>
                    <td><ComparisonCell value={row.salesNav} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="bpm-foot-note">
            Sales Navigator is a separate LinkedIn subscription and isn't included in Bantico plans.
            Payments for Bantico are processed securely by Stripe.
          </p>
        </section>
      </div>
    </div>,
    document.body,
  );
}