"use client";

/**
 * Bantico /signup/onboarding — streamlined, Lovable-inspired UI flow.
 * Customer-owned Organisation / WorkSpace / People bootstrap, matching
 * CreateCustomerBasePanel and existing Firestore signup rules.
 */
import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";
import {
  collection, doc, getDoc, getDocs, limit, query, serverTimestamp, where, writeBatch,
} from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import { app, db } from "../../../lib/firebaseClient";
import {
  ArrowRight, Check, ChevronDown, ChevronRight,
  Plus, Radar, ShieldCheck,
  UsersRound, X,
} from "lucide-react";

type Goal = "outreach" | "signals";
type Channel = "linkedin" | "reddit" | "x";
type CompanySize = "solo" | "2-9" | "10-99" | "100-999" | "1000+";
type Page = 0 | 1 | 2 | 3 | 4;
type WorkspaceIds = { organisationId: string; workspaceId: string };
type ConnectionStatus = Record<Channel, boolean>;
type PendingConnection = WorkspaceIds & { integration: Channel; startedAt: number; uid: string };
const FIREBASE_FUNCTIONS_REGION = "europe-west3";
// This is the same HTTP Cloud Function used by CreateCustomerBasePanel.
// The Firebase app config is a fallback when the public project env var is omitted.
const ANALYZE_OFFERING_URL =
  process.env.NEXT_PUBLIC_ANALYZE_OFFERING_URL ||
  (process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || app.options.projectId
    ? `https://europe-west1-${process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || app.options.projectId}.cloudfunctions.net/analyzeOfferingWebsite`
    : "");
const PENDING_CONNECTION_KEY = "bantico:pending-integration-connect";
// Set by /signup when the Stripe Payment Link redirects there with ?session_id=…
const STRIPE_SESSION_KEY = "bantico.stripe.sessionId";
// LinkedIn's company headcount buckets (same keys as the admin Agents page).
const TARGET_SIZES = ["1-10", "11-50", "51-200", "201-500", "501-1000", "1001-5000", "5001+"];
// Same field names as the admin "Find new customers" agent (Agents page), so the
// backend copies them straight onto the customer's agents.
type ListKey = "titles" | "locations" | "excludedIndustries" | "excludeCompaniesWithStaffTitles" |
  "domains" | "companySizes" | "redditKeywords" | "subreddits" | "redditExcludeKeywords";
type Targeting = Record<ListKey, string[]> & { industry: string; companyNameKeywords: string; bookingLink: string; paymentEmail: string };
const LIST_KEYS: ListKey[] = ["titles", "locations", "excludedIndustries", "excludeCompaniesWithStaffTitles",
  "domains", "companySizes", "redditKeywords", "subreddits", "redditExcludeKeywords"];
const EMPTY_TARGETING: Targeting = {
  industry: "", companyNameKeywords: "", bookingLink: "", paymentEmail: "",
  titles: [], locations: [], excludedIndustries: [], excludeCompaniesWithStaffTitles: [], domains: [],
  companySizes: [], redditKeywords: [], subreddits: [], redditExcludeKeywords: [],
};
// Quick presets for "Skip companies that already employ" (same as the Agents page).
const STAFF_PRESETS: { label: string; titles: string[] }[] = [
  { label: "HR / People", titles: ["Human Resources", "HR Manager", "Head of People", "People Operations", "Talent Acquisition", "Recruiter"] },
  { label: "Marketing", titles: ["Head of Marketing", "Marketing Manager", "CMO", "Growth Marketing"] },
  { label: "Sales", titles: ["Head of Sales", "Sales Manager", "VP Sales", "Business Development"] },
  { label: "Finance", titles: ["CFO", "Finance Manager", "Controller", "Head of Finance"] },
];
const splitList = (value: string) => value.split(/[,;\n]+/).map(v => v.replace(/\s+/g, " ").trim().replace(/[.]+$/, "")).filter(Boolean);
function mergeItems(current: string[], raw: string, max = 40) {
  const merged = [...current];
  splitList(raw).forEach(v => { if (!merged.some(m => m.toLowerCase() === v.toLowerCase())) merged.push(v); });
  return merged.slice(0, max);
}

/** Same "valid" moment as the Agents page: green border flash + a check that pops in and fades. */
function FieldControl({ flash, children }: { flash: number; children: React.ReactNode }) {
  return <div className="lo-f-control" data-flash={flash ? (flash % 2 ? "a" : "b") : undefined}>
    {children}
    {flash ? <Check key={flash} className="lo-f-check" size={16} strokeWidth={2} aria-hidden="true" /> : null}
  </div>;
}

function TextField({ id, label, hint, placeholder, value, onChange, disabled, type = "text" }: {
  id: string; label: string; hint?: string; placeholder: string; value: string;
  onChange: (next: string) => void; disabled?: boolean; type?: string;
}) {
  const [flash, setFlash] = useState(0);
  return <div className="lo-f">
    <label className="lo-f-label" htmlFor={id}>{label}</label>
    {hint && <span className="lo-f-hint">{hint}</span>}
    <FieldControl flash={flash}>
      <input id={id} type={type} className="lo-f-input" placeholder={placeholder} disabled={disabled} value={value}
        onChange={e => onChange(e.target.value)} onBlur={() => { if (value.trim()) setFlash(f => f + 1); }} />
    </FieldControl>
  </div>;
}

/** Chip list input, same behaviour as the Agents page: Enter, comma or paste adds items. */
function ChipField({ id, label, hint, placeholder, values, onChange, disabled, max = 40 }: {
  id: string; label: string; hint?: string; placeholder: string; values: string[];
  onChange: (next: string[]) => void; disabled?: boolean; max?: number;
}) {
  const [draft, setDraft] = useState("");
  const [flash, setFlash] = useState(0);
  const add = (raw: string) => { if (raw.trim()) { onChange(mergeItems(values, raw, max)); setFlash(f => f + 1); } };
  return <div className="lo-f">
    <label className="lo-f-label" htmlFor={id}>{label}</label>
    {hint && <span className="lo-f-hint">{hint}</span>}
    <div className="lo-f-row">
      <FieldControl flash={flash}>
      <input id={id} className="lo-f-input" value={draft} placeholder={placeholder} disabled={disabled}
        onChange={e => {
          const v = e.target.value;
          if (/[,;]/.test(v)) {
            const cut = Math.max(v.lastIndexOf(","), v.lastIndexOf(";"));
            add(v.slice(0, cut)); setDraft(v.slice(cut + 1).trimStart()); return;
          }
          setDraft(v);
        }}
        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); add(draft); setDraft(""); } }}
        onPaste={e => {
          const text = e.clipboardData.getData("text/plain");
          if (!/[,;\n]/.test(text)) return;
          e.preventDefault(); add(text); setDraft("");
        }}
        onBlur={() => { if (draft.trim()) { add(draft); setDraft(""); } }} />
      </FieldControl>
      <button type="button" className="lo-f-add" aria-label={`Add ${label.toLowerCase()}`}
        disabled={disabled || !draft.trim()} onClick={() => { add(draft); setDraft(""); }}>
        <Plus size={16} strokeWidth={2} aria-hidden="true" />
      </button>
    </div>
    {values.length > 0 && <div className="lo-f-chips">
      {values.map(item => <span key={item} className="lo-f-chip">{item}
        <button type="button" aria-label={`Remove ${item}`} disabled={disabled}
          onClick={() => onChange(values.filter(v => v !== item))}><X size={12} strokeWidth={2} aria-hidden="true" /></button>
      </span>)}
    </div>}
  </div>;
}
// The Stripe checkout session proves payment, whatever email the customer signs up with.
// Checked in the URL, then this tab, then the browser (survives the email-verification tab).
function readStripeSessionId() {
  const valid = (v: string | null | undefined) => {
    const id = (v || "").trim();
    return /^cs_(test|live)_[A-Za-z0-9]+$/.test(id) ? id : "";
  };
  let id = "";
  try { id = valid(new URLSearchParams(window.location.search).get("session_id")); } catch {}
  if (!id) try { id = valid(sessionStorage.getItem(STRIPE_SESSION_KEY)); } catch {}
  if (!id) try { id = valid(localStorage.getItem(STRIPE_SESSION_KEY)); } catch {}
  if (id) {
    try { sessionStorage.setItem(STRIPE_SESSION_KEY, id); } catch {}
    try { localStorage.setItem(STRIPE_SESSION_KEY, id); } catch {}
  }
  return id;
}
const PENDING_CONNECTION_TTL = 30 * 60 * 1000;
const CONNECTION_FUNCTIONS: Record<Channel, { start: string; status: string }> = {
  reddit: { start: "startZernioRedditConnect", status: "getMyZernioRedditConnection" },
  linkedin: { start: "connectLinkedInAccount", status: "getLinkedInAccountConnection" },
  x: { start: "startZernioXConnect", status: "getMyZernioXConnection" },
};
const BRAND_ID = "1bfwsmEH20zzEfSNTed"; // Existing Bantico Brandfetch client ID.
const COMPANY_SIZES: { id: CompanySize; label: string; dots: number }[] = [
  { id: "solo", label: "Solo", dots: 1 },
  { id: "2-9", label: "2–9", dots: 3 },
  { id: "10-99", label: "10–99", dots: 5 },
  { id: "100-999", label: "100–999", dots: 9 },
  { id: "1000+", label: "1,000+", dots: 16 },
];
const CHANNELS: { id: Channel; title: string; description: string; domain?: string }[] = [
  { id: "linkedin", title: "LinkedIn", description: "Find leads and send personalized outreach", domain: "linkedin.com" },
  { id: "reddit", title: "Reddit", description: "Find relevant conversations and reach potential customers", domain: "reddit.com" },
  { id: "x", title: "X", description: "Discover relevant posts and engage with prospects", domain: "x.com" },
];

function Logo({ channel }: { channel: Channel }) {
  const [failed, setFailed] = useState(false);
  const source = CHANNELS.find(x => x.id === channel)!;
  if (!failed && source.domain) return <span className="lo-icon lo-brand"><img
    src={`https://cdn.brandfetch.io/domain/${source.domain}/fallback/lettermark/theme/light/h/64/w/64/icon?c=${BRAND_ID}`}
    width={26} height={26} alt="" loading="eager" onError={() => setFailed(true)}
  /></span>;
  return <span className={`lo-icon lo-${channel}`} aria-hidden="true">{channel === "linkedin" ? "in" : channel === "reddit" ? "r" : "𝕏"}</span>;
}

/** A clean, small dot-group illustration for the five company-size options. */
function CompanySizeIcon({ dots }: { dots: number }) {
  if (dots === 1) {
    return <svg viewBox="0 0 28 28" width="24" height="24" aria-hidden="true"><circle cx="14" cy="14" r="8.2" fill="none" stroke="currentColor" strokeWidth="1.6"/></svg>;
  }
  const columns = dots <= 5 ? 3 : dots === 9 ? 3 : 4;
  const spacing = dots === 16 ? 5.0 : 7;
  const rows = Math.ceil(dots / columns);
  const points = Array.from({ length: dots }, (_, index) => {
    const row = Math.floor(index / columns);
    const inRow = Math.min(columns, dots - row * columns);
    const col = index - row * columns;
    return { x: 14 + (col - (inRow - 1) / 2) * spacing, y: 14 + (row - (rows - 1) / 2) * spacing };
  });
  return <svg viewBox="0 0 28 28" width="24" height="24" aria-hidden="true">
    {points.map((p, index) => <circle key={index} cx={p.x} cy={p.y} r={dots === 16 ? 1.45 : 2.0} fill="none" stroke="currentColor" strokeWidth="1.35"/>)}
  </svg>;
}

const STYLES = `
.lo-page {
  --lo-bg:#f2f2f2; --lo-ink:#222124; --lo-muted:#77747b; --lo-line:#e6e2e2;
  --lo-card:rgba(255,255,255,.9); --lo-subtle:#f5f3f2; --lo-accent:#b8a4f8;
  --lo-accent-strong:#8b7bd2; --lo-shadow:0 1px 2px #0000000a,0 4px 12px -5px #00000010;
  min-height:100dvh; background:var(--lo-bg); color:var(--lo-ink);
  isolation:isolate; position:relative; display:flex; flex-direction:column;
  font-family:Inter,"Geist",ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;
  overflow-x:hidden;
}
.lo-page * {box-sizing:border-box}
.lo-page button,.lo-page input {font:inherit}
.lo-page button {cursor:pointer}
.lo-page button:focus-visible,.lo-page input:focus-visible {outline:2px solid var(--lo-accent-strong);outline-offset:3px}
.lo-frame,.lo-bottom-progress {position:relative;z-index:1}
.lo-exit-screen {position:relative;z-index:2;min-height:100dvh;width:100%;display:grid;place-items:center}
.lo-exit-screen img {display:block;width:70px;height:70px;object-fit:contain;animation:lo-logo-appear .36s ease-out both}
@keyframes lo-logo-appear {from{opacity:0;transform:scale(.96)}to{opacity:1;transform:scale(1)}}
.lo-top {display:none}
.lo-track {display:flex;gap:7px;align-items:center;justify-content:center}
.lo-bottom-progress {position:absolute;bottom:30px;left:0;right:0;display:flex;justify-content:center;pointer-events:none}
.lo-bottom-progress .lo-track{pointer-events:auto}
.lo-dot {border:0;padding:0;cursor:pointer}
.lo-dot:disabled {cursor:default}
.lo-dot {height:6px;width:6px;background:#c3bdcb;border-radius:999px;transition:width .2s,background .2s}
.lo-dot.is-current {width:23px;background:#201f22}
.lo-dot.is-past {background:#a99cc7}
.lo-frame {flex:1;display:flex;align-items:center;justify-content:center;padding:32px 20px 100px;min-height:100dvh}
.lo-content {width:min(100%,400px);display:flex;flex-direction:column;align-items:center;position:relative;top:-62px;animation:lo-enter .28s ease both}
@keyframes lo-enter {from{opacity:0;transform:translateY(8px)} to{opacity:1;transform:none}}
.lo-content.lo-content-wide {width:min(100%,590px)}
.lo-content.lo-content-wide .lo-main {width:100%}
.lo-hero-logo {width:54px;height:54px;display:flex;align-items:center;justify-content:center;margin-bottom:16px}
.lo-hero-logo img {width:49px;height:49px;object-fit:contain}
.lo-content h1 {font-size:32px;letter-spacing:-1.4px;line-height:1.18;font-weight:500;text-align:center;margin:0;max-width:420px}
.lo-sub {font-size:14px;line-height:1.55;color:var(--lo-muted);text-align:center;margin:12px 0 25px;max-width:360px}
.lo-main {width:100%}
.lo-stack {display:flex;flex-direction:column;gap:0}
.lo-card {display:flex;align-items:center;width:100%;gap:13px;text-align:left;padding:15px 4px;border:0;border-bottom:1px solid #d7d4d9;border-radius:0;background:transparent;box-shadow:none;color:var(--lo-ink);transition:background-color .16s ease}
/* Lovable-style neutral gray hover instead of purple text or underline. */
.lo-card:hover {background-color:#e4e4e4;color:var(--lo-ink);border-bottom-color:#d7d4d9;border-radius:10px}
/* Keep existing selected logic, but with the same neutral styling. */
.lo-card.is-selected {background-color:#e4e4e4;color:var(--lo-ink);border-bottom-color:#d7d4d9;border-radius:10px;box-shadow:none}
.lo-card-icon {width:32px;height:38px;display:grid;place-items:center;flex:none;background:transparent;border-radius:0;color:var(--lo-muted)}
/* Channel picker: subtle verified state, with no green highlights or badges. */
.lo-content.lo-content-wide {width:min(100%,570px)}
.lo-channel-grid {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;width:100%;max-width:480px;margin:3px auto 0}
.lo-channel-tile {position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;
  gap:9px;min-height:126px;padding:21px 12px 16px;border:1px solid #d7d5d9;border-radius:14px;
  background:rgba(255,255,255,.28);box-shadow:0 2px 9px rgba(0,0,0,.025);
  text-align:center;color:var(--lo-ink);
  transition:background-color .16s ease,border-color .16s ease,box-shadow .16s ease}
.lo-channel-tile:hover {background:#eae9eb;border-color:#c0bec4}
.lo-channel-tile.is-selected {background:rgba(232,231,234,.55);border-color:#bdbbc0;box-shadow:none}
.lo-channel-tile.is-selected:hover {background:#e7e6e8;border-color:#b4b2b7}
.lo-channel-tile .lo-icon {width:33px;height:33px}
.lo-channel-tile .lo-brand img {width:30px;height:30px}
.lo-channel-title {font-size:14px;font-weight:600;line-height:1.25}
.lo-channel-state {display:inline-flex;align-items:center;gap:5px;padding:0;
  background:transparent;color:#6c6971;font-size:11px;font-weight:500;line-height:1.3}
.lo-channel-state svg {flex:none}
.lo-connect-feedback {display:flex;align-items:center;justify-content:center;gap:7px;
  width:fit-content;max-width:100%;margin:18px auto 0;padding:0;
  border:0;background:transparent;color:#65616b;
  font-size:12px;font-weight:500;line-height:1.4;animation:lo-enter .22s ease both}
.lo-connect-feedback-icon {display:inline-flex;align-items:center;justify-content:center;
  color:#65616b;height:auto;width:auto;flex:none}
.lo-channel-next {display:flex;align-items:center;justify-content:center;gap:7px;
  padding:9px 17px;margin:17px auto 0;background:transparent;border:0;border-radius:9px;
  color:#77747b;font-size:13px;font-weight:500;transition:background .16s,color .16s}
.lo-channel-next:hover {background:#e7e6e8;color:#232126}
.lo-channel-next svg {opacity:.75}
/* Lovable-style company-size question — five clean, selectable tiles. */
.lo-content.lo-content-size {width:min(100%,730px)}
.lo-content.lo-content-size h1 {max-width:730px}
.lo-company-size-grid {display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:11px;width:100%;margin-top:37px}
.lo-company-size-tile {display:flex;flex-direction:column;align-items:center;justify-content:center;gap:13px;min-height:100px;padding:13px 8px;
  background:transparent;border:1px solid #d1ced3;border-radius:12px;color:var(--lo-ink);text-align:center;
  transition:background-color .16s ease,border-color .16s ease}
.lo-company-size-tile:hover,.lo-company-size-tile.is-selected {background:#e4e4e4;border-color:#c7c5ca}
.lo-company-size-tile span {font-size:13px;font-weight:600;line-height:1.3}
@media (max-width:650px) {.lo-company-size-grid {grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;margin-top:26px}.lo-company-size-tile {min-height:92px}}
@media (max-width:370px) {.lo-company-size-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}

.lo-connection-confirmed {display:flex;align-items:center;justify-content:center;gap:7px;color:#65616b;font-size:13px;font-weight:500;margin:9px 0}
.lo-connection-error {max-width:420px;margin:15px auto 0}
.lo-provider-actions {display:flex;flex-direction:column;gap:4px;width:100%;margin-top:18px}
.lo-provider-actions button:disabled {cursor:wait;opacity:.65}
.lo-refresh {display:block;margin:6px auto 0;border:0;background:transparent;color:#77747b;font-size:12px;padding:6px 12px}
.lo-refresh:hover {color:#222124;text-decoration:underline}
.lo-channel-after {width:100%;max-width:490px;margin-inline:auto}
.lo-channel-back {display:flex;align-items:center;justify-content:center;gap:7px;margin:21px auto 0;border:0;background:none;color:#78747b;font-size:13px;padding:10px 18px;border-radius:9px;transition:background .16s ease}
.lo-channel-back:hover {background:#e4e4e4;color:#222124}
.lo-channel-skip {display:block;margin:10px auto 0;padding:8px 14px;background:none;border:0;border-radius:9px;color:#77747b;font-size:12.5px}
.lo-channel-skip:hover {background:#e4e4e4;color:#222124}
.lo-card-copy {flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
.lo-card-copy strong {font-size:14px;font-weight:600;line-height:1.3}
.lo-card-copy small {font-size:12.5px;color:var(--lo-muted);line-height:1.4}
.lo-chevron {color:#8a8790;flex:none}
.lo-body {font-size:13px;line-height:1.65;color:var(--lo-muted)}
.lo-field-label {display:block;font-size:13px;font-weight:600;margin-bottom:9px}
.lo-input {height:50px;width:100%;padding:0 15px;border-radius:12px;background:var(--lo-card);border:1px solid var(--lo-line);box-shadow:var(--lo-shadow);color:var(--lo-ink);font-size:15px}
.lo-input::placeholder {color:#aaa4ae}
.lo-hint {margin:12px 0 0;color:var(--lo-muted);font-size:12px;line-height:1.55}
.lo-divider {height:1px;width:100%;background:var(--lo-line);margin:19px 0}
.lo-actions {display:flex;flex-direction:column;gap:10px;margin-top:27px;width:100%}
.lo-primary,.lo-secondary {width:100%;height:46px;border-radius:999px;border:1px solid var(--lo-line);font-size:14px;font-weight:600;display:flex;align-items:center;justify-content:center;gap:8px}
/* The buttons use the normal Bantico primary style; no shader on buttons. */
.lo-primary {background:#b8a4f8;border-color:#b8a4f8;color:#211831}
.lo-primary:hover {filter:brightness(1.035)}
.lo-primary:active {filter:brightness(.97)}
.lo-secondary {background:var(--lo-card);color:var(--lo-ink);box-shadow:var(--lo-shadow)}
.lo-link {border:0;background:transparent;color:var(--lo-muted);font-size:12px;padding:12px 0;align-self:center}
.lo-link:hover {text-decoration:underline}
.lo-privacy {display:flex;align-items:flex-start;gap:9px;font-size:12px;line-height:1.55;color:var(--lo-muted);margin:16px 0 0}
.lo-privacy svg {flex:none;margin-top:2px}
.lo-icon {height:31px;width:31px;border-radius:100%;display:inline-flex;align-items:center;justify-content:center;flex:none;overflow:hidden}
.lo-brand img {height:27px;width:27px;border-radius:999px;object-fit:contain}
.lo-linkedin {background:#0a66c2;color:white;font-size:15px;font-weight:700}
.lo-reddit {background:#ff4500;color:white;font-weight:700;font-size:19px}
.lo-x {background:#161616;color:white;font-size:18px}
.lo-connection-panel {border:0;border-radius:0;background:transparent;box-shadow:none;padding:16px 5px 8px;display:flex;flex-direction:column;align-items:center;text-align:center;gap:10px}
.lo-save-error {color:#af2929;font-size:12px;line-height:1.5;margin:13px 0 0;text-align:center}
/* Both classes are on the same message. Keep its *box* centered, not only the text. */
.lo-save-error.lo-connection-error {width:min(100%,420px);margin:15px auto 0;text-align:center}
.lo-connection-panel strong {font-size:15px}
.lo-connection-panel p {margin:0;color:var(--lo-muted);font-size:13px;line-height:1.6}
.lo-connection-privacy {display:flex;gap:7px;justify-content:center;align-items:center;font-size:12px!important;margin-top:7px!important}
.lo-connection-privacy svg {flex:none}
.lo-chosen {font-size:11px;color:var(--lo-accent-strong);font-weight:600;flex:none}
.lo-finish {display:flex;flex-direction:column;align-items:center;text-align:center;gap:10px}
.lo-finish-badge {height:54px;width:54px;display:grid;place-items:center;border-radius:17px;background:#efe9ff;color:#7567bf;margin-bottom:6px}
.lo-content.lo-content-target {top:0;width:min(100%,540px);padding:24px 0 40px}
.lo-target {display:flex;flex-direction:column;gap:12px}
.lo-form-card {display:flex;flex-direction:column;gap:18px;padding:20px;background:#fff;border:1px solid #e7e5e8;border-radius:16px;box-shadow:0 1px 2px #0000000a}
.lo-form-head {display:flex;align-items:center;gap:11px;padding-bottom:2px}
.lo-form-head .lo-icon {width:28px;height:28px}
.lo-form-head .lo-brand img {width:26px;height:26px}
.lo-form-head strong {display:block;font-size:14px;font-weight:600;line-height:1.3}
.lo-form-head small {display:block;font-size:12.5px;color:var(--lo-muted);line-height:1.4}
.lo-f {display:flex;flex-direction:column;gap:7px}
.lo-f-label {font-size:13.5px;font-weight:500;line-height:20px;letter-spacing:-.15px;color:#171717}
.lo-f-hint {margin-top:-4px;color:#8f8f8f;font-size:12.5px;line-height:18px}
.lo-f-row {display:flex;gap:8px}
.lo-f-control {position:relative;flex:1;min-width:0}
.lo-page .lo-f-input {flex:1;min-width:0;width:100%;height:40px;padding:8px 36px 8px 12px;border:1px solid #e5e5e5;border-radius:10px;background:#fff;color:#171717;font-size:14.5px;outline:none;box-shadow:0 1px 2px #0000000a;transition:border-color .15s,box-shadow .15s}
.lo-f-input::placeholder {color:#a1a1a1}
.lo-page .lo-f-input:focus,.lo-page .lo-f-input:focus-visible {outline:none;border-color:#171717;box-shadow:inset 0 0 0 1px #171717}
.lo-f-control[data-flash="a"] .lo-f-input {animation:loValidA 1.5s ease-out both}
.lo-f-control[data-flash="b"] .lo-f-input {animation:loValidB 1.5s ease-out both}
.lo-f-check {position:absolute;top:50%;right:12px;margin-top:-8px;color:#171717;pointer-events:none;animation:loCheckPop 1.5s ease-out both}
@keyframes loValidA {0%,70%{border-color:#398e4a;box-shadow:0 0 0 2px rgba(57,142,74,.25)}}
@keyframes loValidB {0%,70%{border-color:#398e4a;box-shadow:0 0 0 2px rgba(57,142,74,.25)}}
@keyframes loCheckPop {0%{opacity:0;transform:scale(.5)}12%{opacity:1;transform:scale(1.08)}18%{transform:scale(1)}70%{opacity:1}to{opacity:0}}
@media (prefers-reduced-motion:reduce){.lo-f-control .lo-f-input,.lo-f-check{animation:none!important}.lo-f-check{display:none}}
.lo-page .lo-f-add:focus-visible,.lo-page .lo-f-chip:focus-visible,.lo-page .lo-more:focus-visible {outline:2px solid #171717;outline-offset:2px}
.lo-f-add {display:inline-flex;flex:none;width:40px;height:40px;align-items:center;justify-content:center;border:0;border-radius:999px;background:#f2f2f2;color:#171717;transition:background .15s,opacity .15s}
.lo-f-add:hover {background:#ebebeb}
.lo-f-add:disabled {opacity:.45;cursor:default}
.lo-f-chips {display:flex;flex-wrap:wrap;gap:7px}
.lo-page .lo-f-chip {display:inline-flex;align-items:center;gap:6px;padding:4px 6px 4px 10px;border:0;border-radius:999px;background:#f2f2f2;color:#171717;font-size:12px;line-height:16px;font-weight:500}
.lo-f-chip button {display:inline-flex;width:16px;height:16px;align-items:center;justify-content:center;border:0;padding:0;border-radius:999px;background:transparent;color:#8f8f8f}
.lo-f-chip button:hover {color:#171717}
.lo-page .lo-f-toggle {padding:6px 11px;transition:background .15s,color .15s}
.lo-f-toggle:hover {background:#e8e8e8}
.lo-f-toggle.is-on {background:#171717;color:#fff}
.lo-page .lo-more {display:inline-flex;align-items:center;gap:5px;align-self:flex-start;margin:-4px 0 -2px;padding:4px 0;border:0;background:none;color:#666;font-size:13px;font-weight:500}
.lo-more:hover {color:#171717}
.lo-more svg {transition:transform .2s}
.lo-more svg.is-open {transform:rotate(180deg)}
.lo-more-body {display:flex;flex-direction:column;gap:18px}
.lo-target .lo-actions {margin-top:12px}
.lo-target .lo-save-error {margin-top:2px}
@media (max-width:600px) {.lo-form-card {padding:16px}}
.lo-rec {font-size:12px;color:var(--lo-muted);line-height:1.55;max-width:360px;margin-top:19px;text-align:center}
@media (max-width:600px) {.lo-frame{padding:42px 20px 88px;min-height:100dvh}.lo-content{top:-22px}.lo-content h1{font-size:29px}.lo-channel-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.lo-channel-tile{min-height:110px;padding:19px 6px 12px}.lo-channel-title{font-size:12px}.lo-channel-state{font-size:10px}.lo-bottom-progress{bottom:25px}}
@media (prefers-reduced-motion:reduce){.lo-content{animation:none}.lo-card,.lo-dot{transition:none}}
`;

/** Keep exactly the keys read by the existing login and customer-base screens. */
function persistWorkspaceIds(organisationId: string, workspaceId: string) {
  try {
    sessionStorage.setItem("bantico.signup.organisationId", organisationId);
    sessionStorage.setItem("bantico.signup.workspaceId", workspaceId);
    localStorage.setItem("banticoOrganisationId", organisationId);
    localStorage.setItem("organisationId", organisationId);
    localStorage.setItem("bantico:selectedWorkspaceId", workspaceId);
    localStorage.setItem("workspaceId", workspaceId);
  } catch { /* Browser storage may be unavailable; Firestore remains canonical. */ }
}

function parseWebsite(value: string): string {
  const raw = value.trim();
  if (!raw) return "";
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (!["http:", "https:"].includes(url.protocol) ||
        (!url.hostname.includes(".") && url.hostname !== "localhost")) {
      throw new Error("Invalid URL");
    }
    return url.toString();
  } catch {
    throw new Error("Please enter a valid website URL or choose 'I don't have a website yet'.");
  }
}

function nameFromWebsite(websiteUrl: string): string {
  if (!websiteUrl) return "";
  try {
    const hostname = new URL(websiteUrl).hostname.replace(/^www\./, "");
    const name = hostname.split(".")[0]?.replace(/[-_]+/g, " ").trim() || "";
    return name ? name.charAt(0).toUpperCase() + name.slice(1) : "";
  } catch { return ""; }
}

function textValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function textList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map(textValue).filter(Boolean)
    : [];
}

function signupOwner(user: User) {
  let draft: Record<string, unknown> = {};
  try {
    draft = JSON.parse(sessionStorage.getItem("bantico_signup_draft") || "{}") as Record<string, unknown>;
  } catch { /* Google accounts may have no signup draft. */ }
  // Never use another signed-in user's signup draft from a shared browser.
  if (draft.uid !== user.uid) draft = {};
  const firstFromDraft = typeof draft.firstName === "string" ? draft.firstName.trim() : "";
  const lastFromDraft = typeof draft.lastName === "string" ? draft.lastName.trim() : "";
  const nameParts = (user.displayName || "").trim().split(/\s+/).filter(Boolean);
  const firstName = firstFromDraft || nameParts[0] || "";
  const lastName = lastFromDraft || nameParts.slice(1).join(" ") || "";
  return {
    firstName, lastName,
    fullName: [firstName, lastName].filter(Boolean).join(" "),
    email: (user.email || "").trim().toLowerCase(),
    role: "owner", professionalRole: "", professionalRoleLabel: "", status: "active",
  };
}

const COMPANY_SIZE_VALUES: Record<CompanySize, { value: string; label: string }> = {
  solo: { value: "1", label: "Solo" },
  "2-9": { value: "2-9", label: "2–9" },
  "10-99": { value: "10-99", label: "10–99" },
  "100-999": { value: "100-999", label: "100–999" },
  "1000+": { value: "1000+", label: "1,000+" },
};

function errorForCustomer(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("valid website URL") || message.includes("existing workspace needs attention")) return message;
  const code = typeof error === "object" && error && "code" in error
    ? String((error as { code?: unknown }).code) : "";
  if (code === "permission-denied" || code === "firestore/permission-denied") {
    return "We couldn't save your workspace. Please contact support or try again later.";
  }
  if (code === "unavailable" || code === "firestore/unavailable") {
    return "The connection was interrupted. Please check your internet and try again.";
  }
  return "We couldn't finish creating your workspace. Please try again.";
}

function readPendingConnection(uid: string): PendingConnection | null {
  try {
    const raw = sessionStorage.getItem(PENDING_CONNECTION_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<PendingConnection>;
    if (data.uid === uid && (data.integration === "linkedin" || data.integration === "reddit" || data.integration === "x") &&
        typeof data.organisationId === "string" && typeof data.workspaceId === "string" &&
        typeof data.startedAt === "number" && Date.now() - data.startedAt < PENDING_CONNECTION_TTL) {
      return data as PendingConnection;
    }
    sessionStorage.removeItem(PENDING_CONNECTION_KEY);
  } catch { /* Session storage is best-effort; never assume OAuth succeeded. */ }
  return null;
}

function writePendingConnection(uid: string, integration: Channel, ids: WorkspaceIds) {
  sessionStorage.setItem(PENDING_CONNECTION_KEY, JSON.stringify({
    uid, integration, ...ids, startedAt: Date.now(),
  } satisfies PendingConnection));
}

function clearPendingConnection() {
  try { sessionStorage.removeItem(PENDING_CONNECTION_KEY); }
  catch { /* Storage can be unavailable. */ }
}

function readableConnectionError(error: unknown, channel: Channel): string {
  const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
  if (code.includes("permission-denied") || code.includes("unauthenticated"))
    return "Your session couldn't be verified. Please sign in again and retry.";
  if (code.includes("unavailable") || code.includes("deadline-exceeded"))
    return "The connection service isn't responding. Please try again.";
  const details = error && typeof error === "object" && "details" in error
    ? (error as { details?: { reason?: unknown } }).details : undefined;
  if (channel === "x" && details?.reason === "twitter_passthrough")
    return "X needs additional account setup before it can be connected. Please contact Bantico support.";
  return `We couldn't connect ${channel === "x" ? "X" : channel === "reddit" ? "Reddit" : "LinkedIn"}. Please try again.`;
}

/** Workspace IDs must belong to the current Firebase UID, never an old browser session. */
async function resolveOwnedWorkspaceIds(uid: string): Promise<WorkspaceIds | null> {
  // A missing workspace may return permission-denied under owner-only Firestore rules.
  // That is normal for a brand-new signup, so fall back to the owned Organisation query.
  try {
    const direct = await getDoc(doc(db, "Organisation", uid, "WorkSpace", uid));
    if (direct.exists() && direct.data().ownerUid === uid) {
      persistWorkspaceIds(uid, uid);
      return { organisationId: uid, workspaceId: uid };
    }
  } catch (cause) {
    const code = cause && typeof cause === "object" && "code" in cause ? String(cause.code) : "";
    if (!code.includes("permission-denied")) throw cause;
  }
  const owned = await getDocs(query(collection(db, "Organisation"), where("ownerUid", "==", uid), limit(5)));
  for (const org of owned.docs) {
    const id = org.id;
    const values = org.data();
    const workspaceIds = [values.currentWorkspaceId, values.defaultWorkspaceId].filter(
      (v): v is string => typeof v === "string" && Boolean(v.trim()));
    for (const workspaceId of new Set(workspaceIds)) {
      const snap = await getDoc(doc(db, "Organisation", id, "WorkSpace", workspaceId));
      if (snap.exists() && snap.data().ownerUid === uid) {
        persistWorkspaceIds(id, workspaceId);
        return { organisationId: id, workspaceId };
      }
    }
    const fallback = await getDocs(query(
      collection(db, "Organisation", id, "WorkSpace"), where("ownerUid", "==", uid), limit(1)));
    if (!fallback.empty) {
      const result = { organisationId: id, workspaceId: fallback.docs[0].id };
      persistWorkspaceIds(result.organisationId, result.workspaceId);
      return result;
    }
  }
  return null;
}

export default function OnboardingPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [step, setStep] = useState<Page>(0);
  const [goal, setGoal] = useState<Goal | null>(null);
  // Channels are customer selections, NOT provider OAuth connections.
  const [channels, setChannels] = useState<Channel[]>([]);
  const [verifiedConnections, setVerifiedConnections] = useState<ConnectionStatus>({linkedin:false,reddit:false,x:false});
  const [connectionNames, setConnectionNames] = useState<Record<Channel,string>>({linkedin:"",reddit:"",x:""});
  const [justConnected, setJustConnected] = useState<Channel | null>(null);
  const [checkingConnections, setCheckingConnections] = useState(false);
  const [connecting, setConnecting] = useState<Channel | null>(null);
  const [connectionRefresh, setConnectionRefresh] = useState(0);
  const [pending, setPending] = useState<Channel | null>(null);
  const [website, setWebsite] = useState("");
  const [analyzingWebsite, setAnalyzingWebsite] = useState(false);
  const [analysisCanBeSkipped, setAnalysisCanBeSkipped] = useState(false);
  const [companySize, setCompanySize] = useState<CompanySize | null>(null);
  const [targeting, setTargeting] = useState<Targeting>(EMPTY_TARGETING);
  const [savingTargeting, setSavingTargeting] = useState(false);
  const [moreFilters, setMoreFilters] = useState(false);
  // Show the fields for the channels the customer picked (LinkedIn by default).
  const showRedditTargeting = channels.includes("reddit");
  const showLinkedInTargeting = channels.includes("linkedin") || !showRedditTargeting;
  const setList = (key: ListKey) => (next: string[]) => { setTargeting(t => ({ ...t, [key]: next })); setError(""); };
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const savingRef = useRef(false);

  // Keep the Stripe session if the payment redirect landed here directly.
  useEffect(() => { readStripeSessionId(); }, []);

  useEffect(() => {
    const auth = getAuth(app);
    return onAuthStateChanged(auth, signedInUser => {
      if (!signedInUser) {
        router.replace("/signup");
        return;
      }
      setUser(signedInUser);
    });
  }, [router]);

  useEffect(() => {
    if (!user) return;
    try {
      const value = sessionStorage.getItem(`bantico.onboarding.draft.${user.uid}`);
      if (value) {
        const draft = JSON.parse(value) as Record<string, unknown>;
        if (draft.goal === "outreach" || draft.goal === "signals") setGoal(draft.goal);
        if (Array.isArray(draft.channels)) {
          setChannels(draft.channels.filter((c): c is Channel =>
            c === "linkedin" || c === "reddit" || c === "x"));
        }
        if (typeof draft.website === "string") setWebsite(draft.website);
        if (draft.companySize && typeof draft.companySize === "string" &&
            Object.prototype.hasOwnProperty.call(COMPANY_SIZE_VALUES, draft.companySize)) {
          setCompanySize(draft.companySize as CompanySize);
        }
        if (draft.targeting && typeof draft.targeting === "object") {
          const t = draft.targeting as Record<string, unknown>;
          const next: Targeting = { ...EMPTY_TARGETING };
          LIST_KEYS.forEach(key => { next[key] = textList(t[key]).slice(0, 40); });
          next.companySizes = next.companySizes.filter(v => TARGET_SIZES.includes(v));
          next.industry = textValue(t.industry);
          next.companyNameKeywords = textValue(t.companyNameKeywords);
          next.bookingLink = textValue(t.bookingLink);
          next.paymentEmail = textValue(t.paymentEmail);
          setTargeting(next);
        }
        if (typeof draft.step === "number" && Number.isInteger(draft.step) && draft.step >= 0 && draft.step <= 4) {
          setStep(draft.step as Page);
        }
      }
    } catch { /* Corrupt session draft should not prevent signup. */ }
    setDraftLoaded(true);
  }, [user]);

  useEffect(() => {
    if (!user || !draftLoaded || done) return;
    try {
      sessionStorage.setItem(`bantico.onboarding.draft.${user.uid}`, JSON.stringify({
        step, goal, channels, website, companySize, targeting,
      }));
    } catch { /* Optional session recovery. */ }
  }, [user, draftLoaded, step, goal, channels, website, companySize, targeting, done]);

  // Check genuine backend connections on channel-screen entry and after OAuth returns here.
  // A callback URL or a channel selection alone is never proof of connection.
  useEffect(() => {
    if (!user || !draftLoaded || step !== 1) return;
    let cancelled = false;
    const authUser = user;
    const wait = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms));
    const check = async () => {
      setCheckingConnections(true);
      try {
        const ids = await resolveOwnedWorkspaceIds(authUser.uid);
        if (cancelled || !ids) return;
        const fn = getFunctions(app, FIREBASE_FUNCTIONS_REGION);
        const pending = readPendingConnection(authUser.uid);
        const matches = pending?.organisationId === ids.organisationId && pending.workspaceId === ids.workspaceId;
        const params = new URLSearchParams(window.location.search);
        const xAccountId = params.get("connected") === "twitter" ? params.get("accountId")?.trim() : "";
        // OAuth webhooks may be slightly delayed; retry a returning connection briefly.
        for (let attempt = 0; attempt < (matches ? 6 : 1); attempt++) {
          const result = await Promise.allSettled(CHANNELS.map(async c => {
            const status = httpsCallable<WorkspaceIds & { accountId?: string }, {
              connected?: boolean; username?: string | null; name?: string | null; displayName?: string | null;
            }>(fn, CONNECTION_FUNCTIONS[c.id].status);
            const response = await status({ ...ids, ...(c.id === "x" && xAccountId ? { accountId: xAccountId } : {}) });
            return response.data;
          }));
          if (cancelled) return;
          const verified: ConnectionStatus = {linkedin:false,reddit:false,x:false};
          const names: Record<Channel,string> = {linkedin:"",reddit:"",x:""};
          CHANNELS.forEach((c,index) => {
            const entry = result[index];
            if (entry.status === "fulfilled") {
              verified[c.id] = entry.value.connected === true;
              names[c.id] = String(entry.value.username || entry.value.name || entry.value.displayName || "").trim();
            }
          });
          setVerifiedConnections(verified);
          setConnectionNames(names);
          if (matches && pending && verified[pending.integration]) {
            setJustConnected(pending.integration);
            setChannels(prev => prev.includes(pending.integration) ? prev : [...prev, pending.integration]);
            setPending(null);
            clearPendingConnection();
            // Remove integration callback parameters without affecting onboarding UI state.
            if (window.location.search) window.history.replaceState(null, "", window.location.pathname);
            setError("");
            return;
          }
          if (!matches) {
            // Show an error only if all three status checks failed, not for one unavailable provider.
            if (result.every(entry => entry.status === "rejected"))
              setError("Could not check account connections. Please refresh to try again.");
            return;
          }
          if (attempt < 5) await wait(1300);
        }
        if (!cancelled && matches && pending) {
          clearPendingConnection();
          setError(`We couldn't verify the ${pending.integration === "x" ? "X" : pending.integration === "linkedin" ? "LinkedIn" : "Reddit"} connection. Please try again or continue without it.`);
        }
      } catch (cause) {
        if (!cancelled) setError(errorForCustomer(cause));
      } finally {
        if (!cancelled) setCheckingConnections(false);
      }
    };
    void check();
    return () => { cancelled = true; };
  }, [user, draftLoaded, step, connectionRefresh]);

  // The logo shows during saving, then sends the customer to their dashboard
  // only after their workspace has been committed. Match login's dashboard URL
  // with workspace IDs, so the correct customer base opens on first visit.
  useEffect(() => {
    if (!done || !user) return;
    const redirect = window.setTimeout(() => {
      const organisationId = window.sessionStorage.getItem("bantico.signup.organisationId")?.trim() || "";
      const workspaceId = window.sessionStorage.getItem("bantico.signup.workspaceId")?.trim() || "";
      if (organisationId && workspaceId) {
        const params = new URLSearchParams({ organisationId, workspaceId, userId: user.uid });
        router.replace(`/admin/dashboard?${params.toString()}`);
      } else {
        router.replace("/admin/dashboard");
      }
    }, 1400);
    return () => window.clearTimeout(redirect);
  }, [done, router, user]);

  const selected = pending ? CHANNELS.find(c => c.id === pending)! : null;
  const anyChannelConnected = CHANNELS.some(c => verifiedConnections[c.id]);
  const chooseGoal = (g: Goal) => { setGoal(g); setError(""); setStep(1); };
  const goBack = () => { if (saving || connecting) return; if (pending) { setPending(null); return; } setStep(s => Math.max(0, s - 1) as Page); };
  const openChannel = (id: Channel) => { if (!connecting) { setError(""); setJustConnected(null); setPending(id); } };
  const continueFromChannel = () => {
    setPending(null);
    setError("");
    setStep(2);
  };

  async function analyzeWebsiteAndContinue() {
    if (!user || !draftLoaded || analyzingWebsite || savingRef.current) return;
    let websiteUrl = "";
    try {
      websiteUrl = parseWebsite(website);
      if (!websiteUrl) {
        setError("Enter a website URL, or choose 'I don't have a website yet'.");
        return;
      }
    } catch (cause) {
      setError(errorForCustomer(cause));
      return;
    }

    savingRef.current = true;
    setAnalyzingWebsite(true);
    setAnalysisCanBeSkipped(false);
    setError("");
    const controller = new AbortController();
    // Mirror the 120s timeout in CreateCustomerBasePanel.
    const timeout = window.setTimeout(() => controller.abort(), 120_000);
    try {
      if (!ANALYZE_OFFERING_URL) {
        throw new Error("Website analysis endpoint is not configured.");
      }
      // Analyze the signed-in customer's workspace, NEVER Bantico's admin base.
      // This is safe if OAuth has already created the workspace.
      let ids = await resolveOwnedWorkspaceIds(user.uid);
      if (!ids) {
        await saveCustomerBase(null, false);
        ids = await resolveOwnedWorkspaceIds(user.uid);
      }
      if (!ids) throw new Error("The customer workspace could not be found.");

      const idToken = await user.getIdToken();
      const response = await fetch(ANALYZE_OFFERING_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          websiteUrl,
          organisationId: ids.organisationId,
          workspaceId: ids.workspaceId,
          idToken,
          saveToWorkspace: true,
        }),
        signal: controller.signal,
      });

      const body = await response.text();
      let result: Record<string, unknown> = {};
      try {
        if (body) result = JSON.parse(body) as Record<string, unknown>;
      } catch { /* The handler must return valid analysis JSON. */ }
      if (!response.ok) {
        throw new Error(textValue(result.message) || textValue(result.error) ||
          `Website analysis failed (${response.status}).`);
      }
      if (!textValue(result.name) && !textValue(result.description)) {
        throw new Error("The website analyzer returned no business information.");
      }

      const analyzedUrl = parseWebsite(textValue(result.websiteUrl) || websiteUrl);
      const offeringName = textValue(result.name);
      const description = textValue(result.description);
      const targetCustomers = textList(result.targetCustomers);
      const problemsSolved = textList(result.problemsSolved).length
        ? textList(result.problemsSolved) : textList(result.customerProblems);
      const buyingSignals = textList(result.buyingSignals);
      const targetDetails = textList(result.targetDetails);
      const sourcePages = textList(result.sourcePages);
      const confidence = typeof result.confidence === "number" && Number.isFinite(result.confidence)
        ? result.confidence : null;
      const provider = textValue(result.provider);
      const model = textValue(result.model);
      const industry = textValue(result.industry);
      const offeringType = textValue(result.type);

      // Write the exact customer knowledge schema from CreateCustomerBasePanel.
      // Do not copy this analysis into Bantico's internal admin workspace.
      // Company-size targeting filters (companySizeMin/Max) are separate from
      // the customer's own team size and must remain untouched.
      const businessProfile = {
        offering: offeringName || description,
        description,
        targetCustomers,
        customerProblems: problemsSolved,
        buyingSignals,
        targetDetails,
        industry,
        offeringType,
        websiteUrl: analyzedUrl,
        sourcePages,
        researchConfidence: confidence,
        researchProvider: provider,
        researchModel: model,
        researchedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        updatedBy: user.uid,
      };
      const offering = {
        websiteUrl: analyzedUrl,
        name: offeringName,
        type: offeringType,
        industry,
        description,
        targetCustomers,
        problemsSolved,
        buyingSignals,
        targetDetails,
        sourcePages,
        confidence,
        provider,
        model,
        analyzed: true,
      };
      const batch = writeBatch(db);
      const organisationRef = doc(db, "Organisation", ids.organisationId);
      const workspaceRef = doc(db, "Organisation", ids.organisationId, "WorkSpace", ids.workspaceId);
      batch.set(workspaceRef, {
        businessProfile,
        offering,
        companyWebsite: analyzedUrl,
        companyType: offeringType || null,
        industry: industry || null,
        updatedAt: serverTimestamp(),
      }, { merge: true });
      batch.set(organisationRef, {
        offering,
        companyType: offeringType || null,
        industry: industry || null,
        updatedAt: serverTimestamp(),
      }, { merge: true });
      await batch.commit();
      setWebsite(analyzedUrl);
      setError("");
      setStep(3);
    } catch (cause) {
      console.error("Onboarding website analysis failed:", cause);
      setAnalysisCanBeSkipped(true);
      setError("We couldn't analyze this website. Please try again, or continue without analysis.");
    } finally {
      window.clearTimeout(timeout);
      savingRef.current = false;
      setAnalyzingWebsite(false);
    }
  }

  async function connectChannel(id: Channel) {
    if (!user || connecting || savingRef.current || !draftLoaded) return;
    savingRef.current = true;
    setConnecting(id);
    setError("");
    try {
      // Provider functions require Organisation / WorkSpace IDs. Create the same
      // owner-owned Firestore customer base before requesting the OAuth URL.
      // This partial base is NOT marked onboarding-complete.
      let ids = await resolveOwnedWorkspaceIds(user.uid);
      if (!ids) {
        await saveCustomerBase(null, false);
        ids = await resolveOwnedWorkspaceIds(user.uid);
      }
      if (!ids) throw new Error("Your workspace couldn't be created.");
      // Keep choices and current screen across the full-page external OAuth redirect.
      const requestedChannels = Array.from(new Set([...channels, id]));
      setChannels(requestedChannels);
      sessionStorage.setItem(`bantico.onboarding.draft.${user.uid}`, JSON.stringify({
        step: 1, goal, channels: requestedChannels, website, companySize, targeting,
      }));
      writePendingConnection(user.uid, id, ids);
      const fn = getFunctions(app, FIREBASE_FUNCTIONS_REGION);
      const start = httpsCallable<WorkspaceIds & { returnUrl: string }, { authUrl?: string }>(
        fn, CONNECTION_FUNCTIONS[id].start);
      const returnUrl = `${window.location.origin}${window.location.pathname}`;
      const result = await start({ ...ids, returnUrl });
      if (!result.data?.authUrl) throw new Error("No authorization link was returned.");
      const url = new URL(result.data.authUrl);
      if (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "localhost"))
        throw new Error("The authorization link wasn't secure.");
      window.location.assign(url.toString());
    } catch (cause) {
      clearPendingConnection();
      setError(readableConnectionError(cause,id));
      setConnecting(null);
    } finally { savingRef.current = false; }
  }

  async function saveCustomerBase(size: CompanySize | null, complete = true) {
    if (!user) throw new Error("You must sign in before creating a workspace.");
    const owner = signupOwner(user);
    if (!owner.email) throw new Error("Your account has no email address.");
    const websiteUrl = parseWebsite(website);
    const displayName = nameFromWebsite(websiteUrl) ||
      (owner.firstName ? `${owner.firstName}'s business` : "My business");
    const companySizeValue = size ? COMPANY_SIZE_VALUES[size] : {value:"",label:""};

    const offering = {
      websiteUrl, name: "", type: "", industry: "", description: "",
      targetCustomers: [] as string[], problemsSolved: [] as string[],
      buyingSignals: [] as string[], targetDetails: [] as string[],
      sourcePages: [] as string[], confidence: null, provider: "", model: "",
      analyzed: false,
    };
    // This is the SAME canonical businessProfile structure written by
    // CreateCustomerBasePanel. Team size is the customer's own headcount;
    // companySizeMin/Max describe their TARGET customers and remain unset.
    const businessProfile = {
      offering: "", description: "", targetCustomers: [] as string[],
      customerProblems: [] as string[], buyingSignals: [] as string[],
      targetDetails: [] as string[], countries: [] as string[],
      targetLocations: [] as string[], excludedIndustries: [] as string[],
      companySizeMin: null, companySizeMax: null,
      industry: "", offeringType: "", websiteUrl,
      sourcePages: [] as string[], researchConfidence: null,
      researchProvider: "", researchModel: "", researchedAt: null,
      updatedAt: serverTimestamp(), updatedBy: user.uid,
    };
    const onboarding = {
      source: "self_serve_signup", adminCompleted: false,
      completed: complete, ...(complete ? {completedAt: serverTimestamp()} : {}),
      awaitingOwnerClaim: false, customerAccessStatus: "active",
      inviteStatus: "not_required", invitedUserUid: "",
      goal: goal || "outreach", requestedChannels: channels,
      companySize: size || "", websiteUrl,
      // A UI channel selection must NEVER enable an outreach engine.
      linkedinConnected: verifiedConnections.linkedin, redditConnected: verifiedConnections.reddit,
      xConnected: verifiedConnections.x, gmailConnected: false,
      awaitingRedditConnection: channels.includes("reddit") && !verifiedConnections.reddit,
      nextStep: complete ? "onboarding_complete" : "connect_channels",
      // Read by onCustomerOnboardingCompleted to create and start the agents.
      targeting: targetingPayload(),
      stripeSessionId: readStripeSessionId(),
    };
    // Keep admin-panel-compatible acquisition shape but DISABLED.
    // Runtime outreach requires actual connected accounts and campaign approval.
    const acquisitionPlan = {
      enabled: false, autopilot: true, controllerMode: "monthly_autopilot",
      durationDays: 30, startMode: "when_ready", startWhenReady: false,
      linkedin: {
        dmOutreach: {
          enabled: false, firstTouchMode: "connection_request_with_note",
          immediateFirstTouch: true, cadenceMinutes: 30, dailyLimit: 28,
          existingLeadsFirst: true, refillWhenQueueLow: true,
          refillThreshold: 28, discoveryBatchSize: 30,
          automatedMessagesPerLead: 1, autoFollowUpsEnabled: false,
          manualFollowUps: true, connectionNoteMaxChars: 120,
        }, posting: { enabled: false },
      },
      reddit: {
        dmOutreach: {
          enabled: false, firstTouchMode: "reddit_dm", firstTouchStyle: "opener_only",
          firstTouchGoal: "start_conversation", mentionCustomerBrandInFirstTouch: false,
          describeCustomerProductInFirstTouch: false, pitchCustomerProductInFirstTouch: false,
          allowLinkInFirstTouch: false, allowCallOrDemoCtaInFirstTouch: false,
          firstTouchQuestionOnly: true, firstTouchMaxWords: 30,
          productIntroductionStage: "after_reply_manual",
          immediateFirstTouch: true, cadenceMinutes: 30, dailyLimit: 48,
          existingLeadsFirst: true, refillWhenQueueLow: true,
          refillThreshold: 10, discoveryBatchSize: 10,
          automatedMessagesPerLead: 1, automatedOpenerOnly: true,
          autoFollowUpsEnabled: false, manualFollowUps: true,
        }, posting: { enabled: false },
      }, updatedAt: serverTimestamp(), updatedBy: user.uid,
    };
    const acquisitionControl = {
      engineRunning: false, leadDiscovery: false, campaigns: false,
      directOutreach: false, postOutreach: false, inboxSync: false,
      redditEngineRunning: false, redditLeadDiscovery: false,
      redditCampaigns: false, redditDirectOutreach: false,
      redditPostOutreach: false, redditInboxSync: false,
      updatedAt: serverTimestamp(), updatedBy: user.uid,
    };

    // See whether a previously created customer base belongs to this account.
    // Re-opening onboarding must update that base instead of creating duplicates.
    const existing = await getDocs(query(
      collection(db, "Organisation"), where("ownerUid", "==", user.uid), limit(5),
    ));
    if (!existing.empty) {
      for (const organisationSnapshot of existing.docs) {
        const organisationId = organisationSnapshot.id;
        const organisationData = organisationSnapshot.data();
        const workspaceId = String(organisationData.currentWorkspaceId ||
          organisationData.defaultWorkspaceId || "").trim();
        if (!workspaceId) continue;
        const workspaceRef = doc(db, "Organisation", organisationId, "WorkSpace", workspaceId);
        const workspaceSnap = await getDoc(workspaceRef);
        if (!workspaceSnap.exists() || workspaceSnap.data().ownerUid !== user.uid) continue;
        const workspaceData = workspaceSnap.data();
        if (!complete) { persistWorkspaceIds(organisationId, workspaceId); return; }
        // Integration provider status is authoritative. Do not downgrade accounts
        // already confirmed by the backend during the final onboarding save.
        const connectionState = {
          linkedinConnected: workspaceData.linkedinConnected === true || verifiedConnections.linkedin,
          redditConnected: workspaceData.redditConnected === true || verifiedConnections.reddit,
          xConnected: workspaceData.xConnected === true || verifiedConnections.x,
        };
        const batch = writeBatch(db);
        const organisationRef = doc(db, "Organisation", organisationId);
        const priorOrgOnboarding = organisationData.customerOnboarding || {};
        const priorWorkspaceOnboarding = workspaceData.customerOnboarding || {};
        batch.set(organisationRef, {
          teamSize: companySizeValue.value, teamSizeLabel: companySizeValue.label,
          customerOnboarding: { ...priorOrgOnboarding, ...onboarding, ...connectionState,
            awaitingRedditConnection: channels.includes("reddit") && !connectionState.redditConnected },
          updatedAt: serverTimestamp(),
          ...(websiteUrl ? { offering: { ...(organisationData.offering || {}), websiteUrl } } : {}),
        }, { merge: true });
        batch.set(workspaceRef, {
          teamSize: companySizeValue.value, teamSizeLabel: companySizeValue.label,
          customerOnboarding: { ...priorWorkspaceOnboarding, ...onboarding, ...connectionState,
            awaitingRedditConnection: channels.includes("reddit") && !connectionState.redditConnected },
          updatedAt: serverTimestamp(),
          ...(websiteUrl ? {
            companyWebsite: websiteUrl,
            businessProfile: { ...(workspaceData.businessProfile || {}), websiteUrl, updatedAt: serverTimestamp(), updatedBy: user.uid },
            offering: { ...(workspaceData.offering || {}), websiteUrl },
          } : {}),
        }, { merge: true });
        const personRef = doc(db, "Organisation", organisationId, "WorkSpace", workspaceId, "People", user.uid);
        const personSnap = await getDoc(personRef);
        if (!personSnap.exists()) {
          batch.set(personRef, {
            uid: user.uid, personId: user.uid, userId: user.uid,
            organisationId, workspaceId, role: "owner", isOwner: true,
            status: "active", active: true,
            firstName: owner.firstName, lastName: owner.lastName,
            fullName: owner.fullName, name: owner.fullName,
            email: owner.email, ownerEmail: owner.email,
            createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
        persistWorkspaceIds(organisationId, workspaceId);
        return;
      }
      // Existing owned Organisation without its WorkSpace must not be duplicated.
      throw new Error("Your existing workspace needs attention. Please contact support.");
    }

    // Deterministic identifiers prevent multiple customer bases after retries.
    // Three-document atomic bootstrap matches the current Firestore rules.
    const organisationId = user.uid;
    const workspaceId = user.uid;
    const organisationRef = doc(db, "Organisation", organisationId);
    const workspaceRef = doc(db, "Organisation", organisationId, "WorkSpace", workspaceId);
    const personRef = doc(db, "Organisation", organisationId, "WorkSpace", workspaceId, "People", user.uid);
    const ownerProfile = { ...owner, uid: user.uid, isOwner: true };
    const now = serverTimestamp();
    const batch = writeBatch(db);
    batch.set(organisationRef, {
      id: organisationId, organisationId, currentWorkspaceId: workspaceId,
      defaultWorkspaceId: workspaceId,
      name: displayName, businessName: displayName, companyName: displayName,
      ownerUid: user.uid, ownerEmail: owner.email,
      ownerName: owner.fullName, ownerFirstName: owner.firstName, ownerLastName: owner.lastName,
      ownerProfile, pendingOwnerProfile: ownerProfile,
      country: "", teamSize: companySizeValue.value, teamSizeLabel: companySizeValue.label,
      offering, companyType: null, industry: null,
      tools: [] as string[], usesNoTools: false,
      status: "onboarding", managedByBantico: true,
      createdByInternalAdmin: false, createdByUid: user.uid,
      customerOnboarding: onboarding, acquisitionPlan, acquisitionControl,
      createdAt: now, updatedAt: now,
    });
    batch.set(workspaceRef, {
      id: workspaceId, workspaceId, organisationId,
      name: displayName, workspaceName: displayName,
      businessName: displayName, companyName: displayName,
      ownerUid: user.uid, ownerEmail: owner.email,
      ownerName: owner.fullName, ownerFirstName: owner.firstName, ownerLastName: owner.lastName,
      ownerProfile, pendingOwnerProfile: ownerProfile,
      country: "", teamSize: companySizeValue.value, teamSizeLabel: companySizeValue.label,
      offering, businessProfile, companyWebsite: websiteUrl,
      companyType: null, industry: null, tools: [] as string[], usesNoTools: false,
      linkedinConnected: false, redditConnected: false, xConnected: false,
      gmailConnected: false, status: "awaiting_customer_connection",
      active: true, configured: false, profileConfigured: false,
      managedByBantico: true, createdByInternalAdmin: false,
      createdByUid: user.uid,
      customerOnboarding: onboarding, acquisitionPlan, acquisitionControl,
      createdAt: now, updatedAt: now,
    });
    batch.set(personRef, {
      uid: user.uid, personId: user.uid, userId: user.uid,
      organisationId, workspaceId, role: "owner", isOwner: true,
      status: "active", active: true,
      firstName: owner.firstName, lastName: owner.lastName,
      fullName: owner.fullName, name: owner.fullName,
      email: owner.email, ownerEmail: owner.email,
      createdAt: now, updatedAt: now,
    });
    await batch.commit();
    persistWorkspaceIds(organisationId, workspaceId);
  }

  function targetingPayload() {
    let timeZone = "America/New_York";
    try { timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || timeZone; } catch { /* Default. */ }
    const lists = Object.fromEntries(LIST_KEYS.map(key => [key, targeting[key].slice(0, 40)])) as Record<ListKey, string[]>;
    return {
      ...lists,
      companySizes: targeting.companySizes.filter(v => TARGET_SIZES.includes(v)),
      subreddits: targeting.subreddits.map(v => v.replace(/^\/?r\//i, "")).filter(Boolean),
      industry: targeting.industry.trim().slice(0, 120),
      companyNameKeywords: targeting.companyNameKeywords.trim().slice(0, 150),
      bookingLink: targeting.bookingLink.trim().slice(0, 300),
      paymentEmail: targeting.paymentEmail.trim().toLowerCase().slice(0, 200),
      timeZone,
    };
  }

  // "Who should we reach?" is saved on the workspace right away, so it survives
  // a closed tab. The final step marks onboarding complete.
  async function saveTargetingAndContinue() {
    if (!user || savingRef.current) return;
    if (showLinkedInTargeting && !targeting.titles.length) {
      setError("Add at least one job title, so we know who to reach.");
      return;
    }
    savingRef.current = true;
    setSavingTargeting(true);
    setError("");
    try {
      let ids = await resolveOwnedWorkspaceIds(user.uid);
      if (!ids) {
        await saveCustomerBase(null, false);
        ids = await resolveOwnedWorkspaceIds(user.uid);
      }
      if (!ids) throw new Error("The customer workspace could not be found.");
      const batch = writeBatch(db);
      batch.set(doc(db, "Organisation", ids.organisationId, "WorkSpace", ids.workspaceId), {
        customerOnboarding: { targeting: targetingPayload(), stripeSessionId: readStripeSessionId() },
        updatedAt: serverTimestamp(),
      }, { merge: true });
      await batch.commit();
      setStep(4);
    } catch (cause) {
      console.error("Onboarding targeting save failed:", cause);
      setError(errorForCustomer(cause));
    } finally {
      savingRef.current = false;
      setSavingTargeting(false);
    }
  }

  const chooseCompanySize = async (size: CompanySize) => {
    if (savingRef.current || !user || !draftLoaded) return;
    savingRef.current = true;
    setCompanySize(size);
    setError("");
    setSaving(true);
    try {
      await saveCustomerBase(size);
      try { sessionStorage.removeItem(`bantico.onboarding.draft.${user.uid}`); }
      catch { /* Optional. */ }
      setDone(true);
    } catch (cause) {
      console.error("Onboarding customer-base creation failed:", cause);
      setError(errorForCustomer(cause));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  return <main className="lo-page">
    <style dangerouslySetInnerHTML={{__html:STYLES}} />
    {(!user || !draftLoaded || saving || done) ? (
      <div className="lo-exit-screen" aria-label="Opening Bantico" role="status">
        <img src="/Bantico_logo.svg" alt="Bantico" width={70} height={70} />
      </div>
    ) : <>
    <div className="lo-frame"><section className={`lo-content${step === 1 && !pending ? " lo-content-wide" : step === 3 ? " lo-content-wide lo-content-target" : step === 4 ? " lo-content-size" : ""}`} key={`${step}-${pending || ""}-${done}`} aria-label="Bantico onboarding">
      <div className="lo-hero-logo" aria-hidden="true"><img src="/Bantico_logo.svg" alt="" /></div>
      {step === 0 ? <>
        <h1>What would you like to do?</h1>
        <p className="lo-sub">Choose what you want Bantico to help with first.</p>
        <div className="lo-main lo-stack">
          <button type="button" className="lo-card" onClick={() => chooseGoal("outreach")}><span className="lo-card-icon"><UsersRound size={20}/></span><span className="lo-card-copy"><strong>Find customers and reach out</strong><small>Discover ideal leads and send personalized outreach.</small></span><ChevronRight size={17} className="lo-chevron"/></button>
          <button type="button" className="lo-card" onClick={() => chooseGoal("signals")}><span className="lo-card-icon"><Radar size={20}/></span><span className="lo-card-copy"><strong>Find buying signals</strong><small>Spot people looking for solutions like yours.</small></span><ChevronRight size={17} className="lo-chevron"/></button>
          <p className="lo-rec">You can explore the other features later.</p>
        </div>
      </> : step === 1 ? <>
        <h1>{selected ? `Connect ${selected.title}` : "Connect your channels"}</h1>
        <p className="lo-sub">{selected ? `Authorize your ${selected.title} account to use it with Bantico.` : "Connect the accounts you want to use with Bantico."}</p>
        <div className="lo-main">
          {selected ? <>
            <div className="lo-connection-panel"><Logo channel={selected.id}/><strong>{selected.title}</strong>
              {verifiedConnections[selected.id] ? <p className="lo-connection-confirmed"><span className="lo-connect-feedback-icon" aria-hidden="true"><Check size={12} strokeWidth={2}/></span> Connected{connectionNames[selected.id] ? ` · ${connectionNames[selected.id]}` : ""}</p> :
                <p>Connect your account securely to find and reach customers through {selected.title}.</p>}
              <p className="lo-connection-privacy"><ShieldCheck size={15} aria-hidden="true"/> You can disconnect this account anytime.</p>
            </div>
            <div className="lo-provider-actions">
              {verifiedConnections[selected.id] ?
                <button type="button" className="lo-primary" onClick={() => setPending(null)}>Done <Check size={16}/></button> :
                <button type="button" className="lo-primary" disabled={Boolean(connecting) || checkingConnections}
                  onClick={() => void connectChannel(selected.id)}>
                  {connecting === selected.id ? "Connecting…" : checkingConnections ? "Checking…" : `Connect ${selected.title}`} <ArrowRight size={15}/>
                </button>}
              <button type="button" className="lo-channel-skip" disabled={Boolean(connecting)} onClick={() => setPending(null)}>Not now</button>
              <button type="button" className="lo-refresh" disabled={checkingConnections || Boolean(connecting)} onClick={() => setConnectionRefresh(v => v + 1)}>Refresh connection status</button>
            </div>
          </> : <>
            <div className="lo-channel-grid" aria-label="Connect a channel">
              {CHANNELS.map(item => (
                <button
                  type="button"
                  key={item.id}
                  className={`lo-channel-tile${verifiedConnections[item.id] ? " is-selected" : ""}`}
                  onClick={() => openChannel(item.id)}
                  aria-label={`${verifiedConnections[item.id] ? "Connected: " : "Connect "}${item.title}`}
                  disabled={Boolean(connecting)}
                >
                  <Logo channel={item.id}/>
                  <span className="lo-channel-title">{item.title}</span>
                  {verifiedConnections[item.id] && <span className="lo-channel-state"><Check size={12} strokeWidth={2}/> Connected</span>}
                </button>
              ))}
            </div>
            <div className="lo-channel-after">
              {justConnected && verifiedConnections[justConnected] && (
                <div className="lo-connect-feedback" role="status" aria-live="polite">
                  <span className="lo-connect-feedback-icon" aria-hidden="true"><Check size={12} strokeWidth={2}/></span>
                  {CHANNELS.find(c => c.id === justConnected)?.title} connected successfully
                </div>
              )}
              <button type="button" className="lo-channel-next" onClick={continueFromChannel}>
                {anyChannelConnected ? "Done" : "I'll connect later"}
                {anyChannelConnected && <ArrowRight size={15} aria-hidden="true" />}
              </button>
              {checkingConnections && <p className="lo-rec" role="status">Checking connections…</p>}
            </div>
          </>}
          {error && <p className="lo-save-error lo-connection-error" role="alert">{error}</p>}
        </div>
      </> : step === 2 ? <>
        <h1>What's your website?</h1>
        <p className="lo-sub">We'll use it to understand your business and find the right customers to reach.</p>
        <div className="lo-main">
          <label className="lo-field-label" htmlFor="lo-website">Website URL</label>
          <input id="lo-website" className="lo-input" type="url" inputMode="url" autoComplete="url" placeholder="https://yourcompany.com" value={website} disabled={analyzingWebsite} onChange={event => { setWebsite(event.target.value); setError(""); setAnalysisCanBeSkipped(false); }}/>
          <div className="lo-actions"><button type="button" className="lo-primary" disabled={analyzingWebsite} aria-busy={analyzingWebsite} onClick={() => void analyzeWebsiteAndContinue()}>{analyzingWebsite ? "Analyzing your website…" : "Continue"} {!analyzingWebsite && <ArrowRight size={17}/>}</button><button type="button" className="lo-secondary" disabled={analyzingWebsite} onClick={() => { setWebsite(""); setError(""); setAnalysisCanBeSkipped(false); setStep(3); }}>I don't have a website yet</button><button type="button" className="lo-link" disabled={analyzingWebsite} onClick={goBack}>Back</button></div>
        </div>
        {error && <p className="lo-save-error" role="alert">{error}</p>}
        {analysisCanBeSkipped && <button type="button" className="lo-link" onClick={() => { setError(""); setStep(3); }}>Continue without analysis</button>}
      </> : step === 3 ? <>
        <h1>Who should we reach?</h1>
        <p className="lo-sub">Our team uses this to find the right people. You can change it anytime by emailing us.</p>
        <div className="lo-main lo-target">
          {showLinkedInTargeting && <section className="lo-form-card" aria-label="LinkedIn targeting">
            <header className="lo-form-head"><Logo channel="linkedin"/><div><strong>LinkedIn</strong><small>Who we find and contact on LinkedIn</small></div></header>
            <ChipField id="lo-titles" label="Job titles" placeholder="Founder, CEO, Head of People…"
              values={targeting.titles} onChange={setList("titles")} disabled={savingTargeting} />
            <TextField id="lo-industry" label="Industry" placeholder="e.g. B2B SaaS" disabled={savingTargeting}
              value={targeting.industry} onChange={v => setTargeting(t => ({ ...t, industry: v }))} />
            <ChipField id="lo-locations" label="Locations" placeholder="New York, United States…"
              values={targeting.locations} onChange={setList("locations")} disabled={savingTargeting} />
            <div className="lo-f">
              <span className="lo-f-label">Company size</span>
              <span className="lo-f-hint">Leave blank to reach companies of any size.</span>
              <div className="lo-f-chips" role="group" aria-label="Company size">
                {TARGET_SIZES.map(size => {
                  const on = targeting.companySizes.includes(size);
                  return <button type="button" key={size} disabled={savingTargeting} aria-pressed={on}
                    className={`lo-f-chip lo-f-toggle${on ? " is-on" : ""}`}
                    onClick={() => setList("companySizes")(on ? targeting.companySizes.filter(v => v !== size) : [...targeting.companySizes, size])}>
                    {size.replace(/(\d)(\d{3})/g, "$1,$2").replace("-", "–")}
                  </button>;
                })}
              </div>
            </div>
            <button type="button" className="lo-more" aria-expanded={moreFilters} onClick={() => setMoreFilters(v => !v)}>
              More filters <ChevronDown size={15} className={moreFilters ? "is-open" : ""} aria-hidden="true"/>
            </button>
            {moreFilters && <div className="lo-more-body">
              <ChipField id="lo-ex-ind" label="Exclude industries" placeholder="Staffing and Recruiting…"
                values={targeting.excludedIndustries} onChange={setList("excludedIndustries")} disabled={savingTargeting} />
              <div className="lo-f">
                <ChipField id="lo-ex-staff" label="Skip companies that already employ" placeholder="HR Manager, Head of Marketing…"
                  values={targeting.excludeCompaniesWithStaffTitles} onChange={setList("excludeCompaniesWithStaffTitles")} disabled={savingTargeting} max={12} />
                <div className="lo-f-chips">
                  {STAFF_PRESETS.map(preset => <button type="button" key={preset.label} className="lo-f-chip lo-f-toggle" disabled={savingTargeting}
                    onClick={() => setList("excludeCompaniesWithStaffTitles")(mergeItems(targeting.excludeCompaniesWithStaffTitles, preset.titles.join(","), 12))}>
                    + {preset.label}
                  </button>)}
                </div>
              </div>
              <TextField id="lo-company-kw" label="Company name keywords" placeholder="Optional, e.g. labs OR studio" disabled={savingTargeting}
                value={targeting.companyNameKeywords} onChange={v => setTargeting(t => ({ ...t, companyNameKeywords: v }))} />
              <ChipField id="lo-domains" label="Example customers" placeholder="customer.com…"
                values={targeting.domains} onChange={setList("domains")} disabled={savingTargeting} />
            </div>}
          </section>}
          {showRedditTargeting && <section className="lo-form-card" aria-label="Reddit targeting">
            <header className="lo-form-head"><Logo channel="reddit"/><div><strong>Reddit</strong><small>Leave empty and we use your website</small></div></header>
            <ChipField id="lo-r-kw" label="What people post about" hint="Words or phrases from posts you want to find."
              placeholder="need a recruiter, hiring first employee…" values={targeting.redditKeywords} onChange={setList("redditKeywords")} disabled={savingTargeting} />
            <ChipField id="lo-r-subs" label="Subreddits" hint="Optional. Only search these communities."
              placeholder="startups, smallbusiness…" values={targeting.subreddits} onChange={setList("subreddits")} disabled={savingTargeting} />
            <ChipField id="lo-r-ex" label="Skip posts that mention" hint="Optional. Posts with these words are ignored."
              placeholder="hiring me, job seeker…" values={targeting.redditExcludeKeywords} onChange={setList("redditExcludeKeywords")} disabled={savingTargeting} />
          </section>}
          <section className="lo-form-card">
            <TextField id="lo-booking" label="Booking link" hint="Optional. Where interested people can book a call with you."
              placeholder="cal.com/you/intro" disabled={savingTargeting}
              value={targeting.bookingLink} onChange={v => setTargeting(t => ({ ...t, bookingLink: v }))} />
          </section>
          <section className="lo-form-card">
            <TextField id="lo-payment-email" type="email" label="Email you paid with"
              hint="Only if it's different from the email you signed up with."
              placeholder="billing@company.com" disabled={savingTargeting}
              value={targeting.paymentEmail} onChange={v => setTargeting(t => ({ ...t, paymentEmail: v }))} />
          </section>
          <div className="lo-actions">
            <button type="button" className="lo-primary" disabled={savingTargeting} aria-busy={savingTargeting}
              onClick={() => void saveTargetingAndContinue()}>
              {savingTargeting ? "Saving…" : "Continue"} {!savingTargeting && <ArrowRight size={17}/>}
            </button>
            <button type="button" className="lo-link" disabled={savingTargeting} onClick={goBack}>Back</button>
          </div>
          {error && <p className="lo-save-error" role="alert">{error}</p>}
        </div>
      </> : <>
        <h1>How many people work at your company?</h1>
        <div className="lo-main">
          <div className="lo-company-size-grid" aria-label="Choose your company size">
            {COMPANY_SIZES.map(item => <button type="button" key={item.id}
              aria-label={`${item.label} people`}
              className={`lo-company-size-tile${companySize === item.id ? " is-selected" : ""}`}
              onClick={() => void chooseCompanySize(item.id)}>
              <CompanySizeIcon dots={item.dots}/>
              <span>{item.label}</span>
            </button>)}
          </div>
          {error && <p className="lo-save-error" role="alert">{error}</p>}
        </div>
      </>}
    </section></div>
    <div className="lo-bottom-progress">
      <div className="lo-track" role="progressbar" aria-valuenow={step+1} aria-valuemin={1} aria-valuemax={5} aria-label="Onboarding progress">
        {[0,1,2,3,4].map(index => <button type="button" key={index}
          aria-label={pending && index === step ? "Back to channels" : `Step ${index + 1}${index < step ? ", go back" : ""}`}
          aria-current={index === step && !done ? "step" : undefined}
          disabled={Boolean(connecting) || index >= step && !(pending && index === step)}
          onClick={() => {setPending(null);setDone(false);setStep(index as Page)}}
          className={`lo-dot${index === step ? " is-current" : index < step ? " is-past" : ""}`}/>)}
      </div>
    </div>
    </>}
  </main>;
}