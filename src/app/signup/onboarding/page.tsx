"use client";

/**
 * Bantico /signup/onboarding — streamlined, Lovable-inspired UI flow.
 * Customer-owned Organisation / WorkSpace / People bootstrap, matching
 * CreateCustomerBasePanel and existing Firestore signup rules.
 */
import React, { Fragment, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";
import {
  collection, doc, getDoc, getDocs, limit, query, serverTimestamp, where, writeBatch,
} from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import { app, db } from "../../../lib/firebaseClient";
// Same pieces the agent page's edit form uses.
import {
  AG_COMPANY_SIZES,
  AG_MODAL_CSS,
  agSizeRange,
} from "../../(platform)/admin/experiments/NewExperimentModal";
import {
  Activity, ArrowLeft, ArrowRight, Check, ChevronRight, Download, Globe, Inbox, Mail, MessageSquare, PenLine, Plus, Radar,
  Search, Send, ShieldCheck, SlidersHorizontal, UserCheck, UserPlus, Users, X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

type Goal = "outreach" | "signals";
type Channel = "linkedin" | "reddit" | "x";
type CompanySize = "solo" | "2-9" | "10-99" | "100-999" | "1000+";
// Same steps as creating a LinkedIn campaign on the Agents page (EditAgentModal),
// then a review of everything, then connect LinkedIn.
// No website step: campaigns don't depend on it, and the analysis costs credits.
type Page = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
// LinkedIn first: the filters search LinkedIn with the customer's own account
// (never Bantico's), and connecting shows they're serious.
// Short pages, one question each.
const STEP = { connect: 0, name: 1, people: 2, where: 3, companies: 4, signals: 5, request: 6, message: 7, followups: 8, review: 9 } as const;
const LAST_PAGE = STEP.review;
// Bumped when the steps change, so an old saved draft doesn't open on the wrong page.
const DRAFT_VERSION = 4;
type NoteMode = "without_note" | "with_note";
// Same field names as the Agents page (followUp.*), so the backend copies them onto the order.
type Messages = {
  connectionNoteMode: NoteMode; connectionNote: string; afterConnectionAccepted: string; autoMessages: boolean;
  // Same as the Agents page Messages step (followUp.* on the follow-ups agent).
  firstMessageDelayMinutes: number; checkTargeting: boolean; offTarget: string;
  noReply: string; delayDays: number; noReply2: string; delayDays2: number; noReply3: string; delayDays3: number;
};
const NOTE_MAX = 200;
const DEFAULT_FOLLOW_UP = "Hey {{firstName}}, just checking if you saw my message 🙂";
const EMPTY_MESSAGES: Messages = {
  connectionNoteMode: "without_note", connectionNote: "",
  afterConnectionAccepted: "Hey {{firstName}}, thanks for connecting! Saw you're building {{companyName}}. How are you finding new customers right now?",
  autoMessages: true, firstMessageDelayMinutes: 20, checkTargeting: true, offTarget: "",
  noReply: DEFAULT_FOLLOW_UP, delayDays: 3, noReply2: "", delayDays2: 7, noReply3: "", delayDays3: 14,
};
const DEFAULT_CAMPAIGN_NAME = "LinkedIn outreach";
type WorkspaceIds = { organisationId: string; workspaceId: string };
type ConnectionStatus = Record<Channel, boolean>;
type PendingConnection = WorkspaceIds & { integration: Channel; startedAt: number; uid: string };
const FIREBASE_FUNCTIONS_REGION = "europe-west3";
const PENDING_CONNECTION_KEY = "bantico:pending-integration-connect";
// Set by /signup when the Stripe Payment Link redirects there with ?session_id=…
const STRIPE_SESSION_KEY = "bantico.stripe.sessionId";
// LinkedIn's company headcount buckets (same keys as the admin Agents page).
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



/* ---- Copied from the agent page's edit form (admin/agents/[id]/page.tsx) ---- */
// Same "valid" moment as the Agents page: green border + check, then back to the black focus border.
function AgFieldControl({ flash, children }: { flash: number; children: React.ReactNode }) {
  // Alternating the animation name restarts it without remounting the input (keeps focus).
  return (
    <div className="ag-control" data-flash={flash ? (flash % 2 ? "a" : "b") : undefined}>
      {children}
      {flash ? <Check key={flash} className="ag-control-check" size={16} strokeWidth={2} aria-hidden="true" /> : null}
    </div>
  );
}
type AgParam = { id: string; name: string };

type AgPresetGroup = { label: string; terms: string[] };
const AG_SKIP_SELL_PRESETS: AgPresetGroup[] = [
  { label: "Sales & outreach software", terms: ["Sales engagement", "Sales automation", "Sales intelligence", "Sales prospecting", "Cold email", "Email outreach", "LinkedIn automation", "LinkedIn outreach", "AI SDR", "Sales agent", "Sales copilot", "Buyer intent", "GTM platform", "Outbound", "Revenue engine", "Revenue intelligence", "Pipeline generation", "Find prospects"] },
  { label: "Lead generation & outbound services", terms: ["Lead generation", "Appointment setting", "Outbound agency", "Sales outsourcing", "Demand generation", "Cold calling"] },
  { label: "Marketing agencies", terms: ["Marketing agency", "Digital agency", "Advertising agency", "SEO agency", "Social media agency", "Performance marketing"] },
  { label: "Recruiting & staffing", terms: ["Recruiting", "Staffing", "Talent acquisition", "Executive search", "Recruitment agency"] },
  { label: "IT services & dev shops", terms: ["IT services", "IT consulting", "Software development services", "Outsourcing", "Staff augmentation", "Nearshore", "Offshore development"] },
  { label: "Consulting firms", terms: ["Management consulting", "Business consulting", "Consultancy"] },
  { label: "Legal & contract software", terms: ["Legal tech", "Legal software", "Contract management", "CLM", "E-signature"] },
  { label: "HR & payroll software", terms: ["HR software", "Payroll", "HRIS", "People platform"] },
];
const AG_SKIP_EMPLOY_PRESETS: AgPresetGroup[] = [
  { label: "In-house legal team", terms: ["General Counsel", "Chief Legal Officer", "Head of Legal", "Legal Counsel", "Corporate Counsel", "Lawyer", "Attorney", "Paralegal"] },
  { label: "Outbound / SDR team", terms: ["SDR", "BDR", "Sales Development", "Business Development Representative", "Head of Outbound"] },
  { label: "HR / people team", terms: ["Head of People", "Chief People Officer", "HR Manager", "HR Business Partner", "People Operations"] },
  { label: "In-house recruiters", terms: ["Recruiter", "Talent Acquisition", "Head of Talent"] },
  { label: "Marketing team", terms: ["Head of Marketing", "CMO", "Marketing Manager", "Growth Marketing"] },
  { label: "Finance team", terms: ["CFO", "Head of Finance", "Finance Manager", "Controller"] },
  { label: "Revenue / sales operations", terms: ["Revenue Operations", "RevOps", "Sales Operations"] },
];
// Toggle chips: Supabase style, same as the Agents page.
const AG_CHIP_OFF = { background: "#fff", color: "#171717", borderRadius: 6, border: "1px solid #e2e2e2", padding: "4px 10px", fontSize: 13, fontWeight: 400, cursor: "pointer", boxShadow: "none" };
const AG_CHIP_ON = { background: "#ededed", backgroundImage: "none", color: "#171717", borderRadius: 6, border: "1px solid #ededed", padding: "4px 10px", fontSize: 13, fontWeight: 500, cursor: "pointer", boxShadow: "none" };
/* Closed "More options" section (copied from the Agents page). */
function AgMoreOptions({ open, onToggle, hint, children }: { open: boolean; onToggle: () => void; hint: string; children?: React.ReactNode }) {
  return (
    <div style={{ borderTop: "1px solid #ececee", paddingTop: 14, marginTop: 4 }}>
      <button type="button" aria-expanded={open} onClick={onToggle}
        style={{ display: "inline-flex", alignItems: "center", gap: 6, border: 0, background: "transparent", padding: 0, cursor: "pointer", font: "inherit", fontSize: 13, fontWeight: 500, color: "#171717" }}>
        <ChevronRight size={14} aria-hidden="true" style={{ transform: open ? "rotate(90deg)" : "none", transition: "transform .15s ease" }} />
        More options
      </button>
      <span style={{ display: "block", fontSize: 12, color: "#8f8f8f", marginTop: 3, marginLeft: 20 }}>{hint}</span>
      {open ? <div className="ag-form" style={{ marginTop: 14 }}>{children}</div> : null}
    </div>
  );
}

/* Buying signals (copied from the Agents page): agent.buyingSignals, read by
   LinkedInProspectingAgent + CompanyResearch.js. */
type AgBuyingSignals = { types: string[]; hiringRoles: string[]; keywords: string[]; lookbackMonths: number; mode: "prioritise" | "required" };
const AG_SIGNALS_EMPTY: AgBuyingSignals = { types: [], hiringRoles: [], keywords: [], lookbackMonths: 6, mode: "prioritise" };
const AG_SIGNAL_TYPES: Array<[string, string]> = [
  ["expansion", "Expanding or opening new locations"],
  ["renovation", "Renovation or rebrand"],
  ["hiring", "Hiring"],
  ["funding", "Raised funding"],
  ["leadership", "New leadership"],
  ["launch", "Launched a new product or service"],
  ["partnership", "New partnership"],
  ["acquisition", "Merger or acquisition"],
  ["contract", "Won a big client or contract"],
  ["award", "Won an award or got press coverage"],
  ["keywords", "Other news"],
];
function agReadSignals(raw: unknown): AgBuyingSignals {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()) : []);
  const months = Number(r.lookbackMonths);
  return {
    types: strs(r.types).filter((t) => AG_SIGNAL_TYPES.some(([k]) => k === t)),
    hiringRoles: strs(r.hiringRoles), keywords: strs(r.keywords),
    lookbackMonths: [3, 6, 12].includes(months) ? months : 6,
    mode: r.mode === "required" ? "required" : "prioritise",
  };
}
function agSaveSignals(s: AgBuyingSignals) {
  const types = s.types.filter((t) => t !== "keywords" || s.keywords.length);
  return { types, hiringRoles: s.hiringRoles.slice(0, 10), keywords: s.keywords.slice(0, 10),
    lookbackMonths: s.lookbackMonths, mode: s.mode };
}
const agSplitList = (text: string) => text.split(/[,\n]/).map((x) => x.trim()).filter(Boolean).slice(0, 10);

// Fixed list so every pick means the same thing to the news search.
const AG_HIRING_TEAMS = ["Sales", "Marketing", "Engineering", "Product", "Design", "Customer support",
  "Operations", "Finance", "HR and recruiting", "Legal", "Leadership"];

function AgBuyingSignalsField({ value, onChange }: { value: AgBuyingSignals; onChange: (next: AgBuyingSignals) => void }) {
  const [keywordsText, setKeywordsText] = useState(value.keywords.join(", "));
  const toggle = (key: string) => onChange({ ...value,
    types: value.types.includes(key) ? value.types.filter((t) => t !== key) : [...value.types, key] });
  return (
    <div className="ag-field">
      <span className="ag-field-label">What would make it a good time to reach out?</span>
      <span className="ag-field-hint">Pick as many as you like, or skip it.</span>
      <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
        {AG_SIGNAL_TYPES.map(([key, label]) => {
          const picked = value.types.includes(key);
          return <button key={key} type="button" aria-pressed={picked} className={`ag-chip-tag${picked ? " is-on" : ""}`}
            style={picked ? AG_CHIP_ON : AG_CHIP_OFF} onClick={() => toggle(key)}>{label}</button>;
        })}
      </div>
      {value.types.includes("hiring") ? (
        <div style={{ marginTop: 12 }}>
          <span className="ag-field-label">Hiring for which team? (optional)</span>
          <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
            {AG_HIRING_TEAMS.map((team) => {
              const picked = value.hiringRoles.includes(team);
              return <button key={team} type="button" aria-pressed={picked} className={`ag-chip-tag${picked ? " is-on" : ""}`}
                style={picked ? AG_CHIP_ON : AG_CHIP_OFF}
                onClick={() => onChange({ ...value, hiringRoles: picked ? value.hiringRoles.filter((r) => r !== team) : [...value.hiringRoles, team] })}>{team}</button>;
            })}
          </div>
        </div>
      ) : null}
      {value.types.includes("keywords") ? (
        <div style={{ marginTop: 12 }}>
          <label className="ag-field-label" htmlFor="ag-signal-keywords">What kind of news?</label>
          <input id="ag-signal-keywords" className="ag-input" value={keywordsText} placeholder="e.g. new warehouse, franchise, new menu"
            onChange={(e) => { setKeywordsText(e.target.value); onChange({ ...value, keywords: agSplitList(e.target.value) }); }} />
        </div>
      ) : null}
    </div>
  );
}

const TEAM_RULES: Array<[string, string]> = [["", "Don't check"], ["flag", "Ask me first"], ["exclude", "Skip them"]];
const labelOf = (options: Array<[string, string]>, key: string) => options.find(([k]) => k === key)?.[1] || options[0][1];
const dayText = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

/* Days input with the same "valid" flash as the other fields. */
function DelayField({ label, hint, value, options, onChange }: {
  label: string; hint: string; value: number; options: number[]; onChange: (v: number) => void;
}) {
  return (
    <div className="ag-field">
      <span className="ag-field-label">{label}</span>
      <p className="ag-field-hint" style={{ margin: "0 0 4px" }}>{hint}</p>
      <div className="lo-choice lo-choice-4" role="group" aria-label={label}>
        {options.map((d) => (
          <button key={d} type="button" aria-pressed={value === d} className={value === d ? "is-on" : ""} onClick={() => onChange(d)}>
            {d === 1 ? "1 day" : `${d} days`}
          </button>
        ))}
      </div>
    </div>
  );
}

/* Review page: one row per setting, like the agent page's Configuration card. */
function ReviewRow({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="lo-rv-row"><span>{label}</span><div>{children}</div></div>;
}
function ReviewList({ values, empty = "Not set" }: { values: string[]; empty?: string }) {
  return values.length ? <div className="lo-rv-tags">{values.map((v) => <span key={v}>{v}</span>)}</div> : <strong>{empty}</strong>;
}
function ReviewSection({ title, onEdit, children }: { title: string; onEdit: () => void; children: React.ReactNode }) {
  return (
    <section className="lo-rv-card">
      <div className="lo-rv-head"><h2>{title}</h2><button type="button" onClick={onEdit}>Edit</button></div>
      <div className="lo-rv-rows">{children}</div>
    </section>
  );
}

function AgPresetPicker({ groups, values, onAdd }: { groups: AgPresetGroup[]; values: string[]; onAdd: (terms: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    const place = () => {
      const r = wrapRef.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom - 16;
      const above = r.top - 16;
      const up = below < 240 && above > below;
      setPos(up ? { left: r.left, bottom: window.innerHeight - r.top + 4, maxHeight: Math.min(320, above) }
        : { left: r.left, top: r.top + 34, maxHeight: Math.min(320, below) });
    };
    place();
    const close = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!wrapRef.current?.contains(t) && !menuRef.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true);
      document.removeEventListener("mousedown", close); document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const has = (t: string) => values.some((v) => v.toLowerCase() === t.toLowerCase());
  return (
    <div ref={wrapRef} style={{ position: "relative", marginBottom: 8 }}>
      <button type="button" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        style={{ display: "inline-flex", alignItems: "center", gap: 6, height: 30, padding: "0 10px", fontSize: 13,
          color: "#1c1c1f", background: "#fff", border: "1px solid #e4e4e7", borderRadius: 6,
          boxShadow: "0 1px 2px rgba(0,0,0,0.05)", cursor: "pointer" }}>
        Add a common group <span aria-hidden="true" style={{ fontSize: 10, color: "#8a8a91" }}>▾</span>
      </button>
      {open && pos && typeof document !== "undefined" ? createPortal(
        <div ref={menuRef} role="listbox" aria-label="Common groups"
          style={{ position: "fixed", zIndex: 1000, left: pos.left, top: pos.top, bottom: pos.bottom, width: 360, maxHeight: pos.maxHeight, overflowY: "auto",
            background: "#fff", border: "1px solid #e4e4e7", borderRadius: 8, boxShadow: "0 8px 24px rgba(0,0,0,0.08)", padding: 4,
            fontFamily: '"Geist", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' }}>
          {groups.map((g) => {
            const added = g.terms.every(has);
            return (
              <button key={g.label} type="button" role="option" aria-selected={added} disabled={added}
                onClick={() => { onAdd(g.terms.filter((t) => !has(t))); setOpen(false); }}
                style={{ display: "block", width: "100%", textAlign: "left", padding: "8px 10px", border: 0, borderRadius: 6,
                  background: "transparent", font: "inherit", cursor: added ? "default" : "pointer", opacity: added ? 0.5 : 1 }}
                onMouseEnter={(e) => { if (!added) e.currentTarget.style.background = "#f4f4f5"; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}>
                <span style={{ display: "block", fontSize: 13, color: "#1c1c1f" }}>{g.label}{added ? " · added" : ""}</span>
                <span style={{ display: "block", fontSize: 12, color: "#8a8a91", marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  {g.terms.join(", ")}
                </span>
              </button>
            );
          })}
        </div>, document.body) : null}
    </div>
  );
}

function EditParamPicker({ kind, label, placeholder, values, onChange, orgId, wsId }: {
  kind: "job_title" | "location" | "industry"; label: string; placeholder: string;
  values: AgParam[]; onChange: (v: AgParam[]) => void; orgId: string; wsId: string;
}) {
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<AgParam[]>([]);
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const [rect, setRect] = useState<{ left: number; top: number; width: number; bottom: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    const place = () => {
      const r = anchorRef.current?.getBoundingClientRect();
      if (r) setRect({ left: r.left, top: r.bottom + 6, width: r.width, bottom: window.innerHeight - r.top + 6 });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open, query]);
  useEffect(() => {
    const q = query.trim();
    if (!q) { setOptions([]); setState("idle"); return; }
    // Workspace still being created: keep "Searching…" until it's ready.
    if (!orgId || !wsId) { setOptions([]); setState("loading"); return; }
    let cancelled = false;
    setState("loading");
    const t = setTimeout(() => {
      // Only LinkedIn's own entries (with their IDs), so searches match exactly.
      const fn = getFunctions(db.app, "europe-west3");
      const request: Promise<AgParam[]> = httpsCallable<{ organisationId: string; workspaceId: string; parameterType: string; keywords: string }, { industries?: AgParam[] }>(
        fn, "listUnipileLinkedInSearchParameters", { timeout: 22000 })({ organisationId: orgId, workspaceId: wsId, parameterType: kind, keywords: q })
        .then((r) => r.data?.industries || []);
      request
        .then((items) => {
          if (cancelled) return;
          const seen = new Set<string>();
          const list = items.filter((o) => {
            if (!o || !o.id || !o.name) return false;
            const k = o.name.trim().toLowerCase();
            if (seen.has(k)) return false;
            seen.add(k); return true;
          });
          setOptions(list.slice(0, 30)); setState("done");
        })
        .catch(() => { if (!cancelled) { setOptions([]); setState("error"); } });
    }, 250);
    return () => { cancelled = true; clearTimeout(t); };
  }, [query, kind, orgId, wsId]);
  const has = (o: AgParam) => values.some((v) => (v.id && v.id === o.id) || v.name.toLowerCase() === o.name.toLowerCase());
  const [flash, setFlash] = useState(0);
  const pick = (o: AgParam) => { if (!has(o)) { onChange([...values, o].slice(0, 40)); setFlash((f) => f + 1); } setQuery(""); setOptions([]); };

  return (
    <div className="ag-field">
      {label ? <span className="ag-field-label">{label}</span> : null}
      <div style={{ position: "relative" }} ref={anchorRef}>
        <AgFieldControl flash={flash}>
          <input className="ag-input" value={query} placeholder={placeholder} aria-label={label || kind.replace("_", " ")} autoComplete="off"
            onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
            onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (options[0]) pick(options[0]); } if (e.key === "Escape") setOpen(false); }} />
        </AgFieldControl>
        {open && query.trim() && rect && typeof document !== "undefined" ? createPortal(
          <div role="listbox" aria-label={`${label} from LinkedIn`}
            style={{ position: "fixed", zIndex: 1000, left: rect.left, width: rect.width,
              ...(window.innerHeight - rect.top < 220 ? { bottom: rect.bottom } : { top: rect.top }),
              maxHeight: Math.max(160, Math.min(300, window.innerHeight - rect.top < 220 ? window.innerHeight - rect.bottom - 16 : window.innerHeight - rect.top - 16)),
              overflowY: "auto", background: "#fff", borderRadius: 12, boxShadow: "0 8px 24px rgba(0,0,0,.08), 0 0 0 1px #e5e5e5", padding: 4,
              fontFamily: '"Geist", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' }}
            onMouseDown={(e) => e.preventDefault()}>
            {state === "loading" ? <div style={{ padding: "8px 12px", fontSize: 14, color: "#8f8f8f" }}>Searching LinkedIn…</div> : null}
            {state === "error" ? <div style={{ padding: "8px 12px", fontSize: 14, color: "#cb2a2f" }}>LinkedIn suggestions aren&rsquo;t loading right now. Try again in a minute.</div> : null}
            {state === "done" && !options.length ? <div style={{ padding: "8px 12px", fontSize: 14, color: "#8f8f8f" }}>No match on LinkedIn. Try another word.</div> : null}
            {options.map((o) => (
              <button key={o.id} type="button" role="option" aria-selected={has(o)} disabled={has(o)}
                onMouseDown={(e) => e.preventDefault()} onClick={() => pick(o)}
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center", width: "100%", textAlign: "left", padding: "9px 12px",
                  border: 0, borderRadius: 8, background: "transparent", font: "inherit", fontSize: 14, color: "#171717",
                  cursor: has(o) ? "default" : "pointer", opacity: has(o) ? 0.45 : 1 }}
                onMouseEnter={(e) => { e.currentTarget.style.background = "#f2f2f2"; }} onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}>
                <span>{o.name}</span>{has(o) ? <Check size={14} aria-hidden="true" /> : null}
              </button>
            ))}
          </div>,
          document.body,
        ) : null}
      </div>
      {values.length ? (
        <div className="ag-chips-wrap">
          {values.map((v) => (
            <span key={`${v.id}-${v.name}`} className="ag-chip-tag">
              {v.name}
              <button type="button" aria-label={`Remove ${v.name}`} onClick={() => onChange(values.filter((x) => x !== v))}><X size={12} strokeWidth={2} /></button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function EditListField({ label, values, onChange, placeholder, presets }: {
  label: string; values: string[]; onChange: (v: string[]) => void; placeholder: string; presets?: AgPresetGroup[];
}) {
  const [draft, setDraft] = useState("");
  const [flash, setFlash] = useState(0);
  const add = (raw: string) => {
    const parts = raw.split(/[,;\n]+/).map((v) => v.replace(/\s+/g, " ").trim()).filter(Boolean);
    if (!parts.length) return;
    const merged = [...values];
    parts.forEach((p) => { if (!merged.some((m) => m.toLowerCase() === p.toLowerCase())) merged.push(p); });
    onChange(merged.slice(0, 40));
    setDraft("");
    setFlash((f) => f + 1);
  };
  return (
    <div className="ag-field">
      <span className="ag-field-label">{label}</span>
      {presets?.length ? (
        <AgPresetPicker groups={presets} values={values} onAdd={(terms) => onChange([...values, ...terms].slice(0, 40))} />
      ) : null}
      <div className="ag-list-row">
        <AgFieldControl flash={flash}>
          <input className="ag-input" value={draft} placeholder={placeholder}
            onChange={(e) => { const v = e.target.value; if (/[,;]/.test(v)) { add(v); return; } setDraft(v); }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(draft); } }}
            onBlur={() => draft.trim() && add(draft)} />
        </AgFieldControl>
        <button type="button" className="ag-add" aria-label="Add" disabled={!draft.trim()} onClick={() => add(draft)}>
          <Plus size={16} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>
      {values.length ? (
        <div className="ag-chips-wrap">
          {values.map((v) => (
            <span key={v} className="ag-chip-tag">
              {v}
              <button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(values.filter((x) => x !== v))}><X size={12} strokeWidth={2} /></button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
/* ---- end of copy ---- */

/* ---- Payment step: the bantico.com/pricing page (copied 1:1), with Pay buttons ---- */
// Payment: createPlanCheckout (backend) picks the Stripe price and opens Checkout.
// Stripe sends the customer back here with ?session_id=…
const AWAITING_PAYMENT_KEY = "bantico.onboarding.awaitingPayment";
/** Change these and every number on the page follows. */
const YEARLY_DISCOUNT = 0.2;
const PRICES = { lead_research: 29, linkedin: 49, email: 99 } as const;
/** Email Outreach comes with 3 inboxes; each extra inbox costs this much per month. */
const INCLUDED_INBOXES = 3;
const EXTRA_INBOX_PRICE = 9;
/** Each inbox sends up to this many outreach emails a month, follow-ups included. */
const EMAILS_PER_INBOX = 300;
/** Slider goes up to 50 inboxes in total (3 included + 47 extra). */
const MAX_TOTAL_INBOXES = 50;
const MAX_EXTRA_INBOXES = MAX_TOTAL_INBOXES - INCLUDED_INBOXES;
/** Dots shown on the track (purely visual; the slider still moves 1 inbox at a time). */
const SLIDER_DOTS = 10;
const PROSPECT_LIMITS = { lead_research: 500, linkedin: 300, email: null } as const;
/** Plans paid once instead of every month. */
const ONE_TIME: Record<PlanKey, boolean> = { lead_research: false, linkedin: false, email: false };

const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

type PlanKey = keyof typeof PRICES;
type Billing = "monthly" | "yearly";
type Feature = { Icon: LucideIcon; text: string };
type Plan = {
  key: PlanKey; name: string; badge?: string; desc: string; usage: string; UsageIcon: LucideIcon;
  main?: boolean; plus: string; cta: string; features: Feature[];
};

const PLANS: Plan[] = [
  {
    key: "lead_research", name: "Lead Research",
    desc: "Get a targeted lead list based on your specific business requirements.",
    usage: `Up to ${fmt(PROSPECT_LIMITS.lead_research)} prospects / month`, UsageIcon: Users,
    plus: "What's included", cta: "Order lead list",
    features: [
      { Icon: Users, text: `Up to ${fmt(PROSPECT_LIMITS.lead_research)} targeted prospects per month` },
      { Icon: Search, text: "Individual prospect research" },
      { Icon: SlidersHorizontal, text: "Custom targeting criteria" },
      { Icon: Radar, text: "Signal-based research (new location openings, hiring, funding, company expansions, and other announcements)" },
      { Icon: Download, text: "CSV export" },
      { Icon: X, text: "No outreach included" },
      { Icon: Check, text: "Cancel anytime" },
    ],
  },
  {
    key: "linkedin", name: "LinkedIn Outreach", main: true,
    desc: "We find the right prospects and manage your LinkedIn outreach for you.",
    usage: `Up to ${fmt(PROSPECT_LIMITS.linkedin)} connection requests / month`, UsageIcon: UserPlus,
    plus: "What's included", cta: "Get started",
    features: [
      { Icon: Users, text: `Up to ${fmt(PROSPECT_LIMITS.linkedin)} connection requests per month to your target prospects (follow-up messages don't count)` },
      { Icon: UserCheck, text: "Prospect research and individual lead review" },
      { Icon: UserPlus, text: "Connection requests from your own LinkedIn account" },
      { Icon: Activity, text: "Sent within LinkedIn's daily outreach limits" },
      { Icon: MessageSquare, text: "Personalized messages and follow-ups" },
      { Icon: Inbox, text: "Unified inbox" },
      { Icon: Check, text: "Cancel anytime" },
    ],
  },
  {
    key: "email", name: "Email Outreach",
    desc: "We handle your email infrastructure and outreach campaigns for you.",
    usage: `Up to ${fmt(INCLUDED_INBOXES * EMAILS_PER_INBOX)} outreach emails / month`, UsageIcon: Mail,
    plus: "What's included", cta: "Get started",
    features: [
      { Icon: Mail, text: `${INCLUDED_INBOXES} dedicated, pre-warmed inboxes, set up with your company branding and name` },
      { Icon: Send, text: `Up to ${fmt(EMAILS_PER_INBOX)} outreach emails per inbox per month, including follow-ups` },
      { Icon: Plus, text: `Add more dedicated, pre-warmed inboxes for $${EXTRA_INBOX_PRICE} / month each (+${fmt(EMAILS_PER_INBOX)} emails)` },
      { Icon: Globe, text: "Company-branded sending domains" },
      { Icon: UserCheck, text: "Prospect research and individual lead review" },
      { Icon: PenLine, text: "Personalized email outreach and follow-ups" },
      { Icon: Activity, text: "Ongoing email infrastructure monitoring" },
      { Icon: Inbox, text: "Unified inbox" },
      { Icon: Check, text: "Cancel anytime" },
    ],
  },
];

/* ---------- comparison data ---------- */

type Cell = "yes" | "no" | string;
type Row = { name: string; note?: string } & Record<PlanKey, Cell>;

const GROUPS: { title: string; rows: Row[] }[] = [
  { title: "Prospect research", rows: [
    { name: "Prospect research and individual lead review", lead_research: "yes", linkedin: "yes", email: "yes" },
    { name: "Custom targeting criteria", note: "Based on your specific requirements", lead_research: "yes", linkedin: "yes", email: "yes" },
    { name: "Signal-based research", note: "New location openings, hiring, funding, company expansions and other announcements", lead_research: "yes", linkedin: "no", email: "no" },
    { name: "CSV export", lead_research: "yes", linkedin: "no", email: "no" },
  ] },
  { title: "LinkedIn", rows: [
    { name: "Connection requests per month", note: "To your target prospects; follow-up messages don't count", lead_research: "no", linkedin: `Up to ${fmt(PROSPECT_LIMITS.linkedin)}`, email: "no" },
    { name: "Connection requests from your own LinkedIn account", note: "Sent within LinkedIn's daily outreach limits", lead_research: "no", linkedin: "yes", email: "no" },
    { name: "Personalized messages and follow-ups", lead_research: "no", linkedin: "yes", email: "no" },
  ] },
  { title: "Email", rows: [
    { name: "Dedicated, pre-warmed email inboxes", note: "Set up with your company branding and name", lead_research: "no", linkedin: "no", email: `${INCLUDED_INBOXES}` },
    { name: "Outreach emails per month", note: `Including follow-ups; up to ${fmt(EMAILS_PER_INBOX)} per inbox`, lead_research: "no", linkedin: "no", email: `Up to ${fmt(INCLUDED_INBOXES * EMAILS_PER_INBOX)}` },
    { name: "Extra inboxes", note: `+${fmt(EMAILS_PER_INBOX)} emails / month each`, lead_research: "no", linkedin: "no", email: `$${EXTRA_INBOX_PRICE} / month each` },
    { name: "Company-branded sending domains", lead_research: "no", linkedin: "no", email: "yes" },
    { name: "Personalized email outreach and follow-ups", lead_research: "no", linkedin: "no", email: "yes" },
    { name: "Ongoing email infrastructure monitoring", lead_research: "no", linkedin: "no", email: "yes" },
  ] },
  { title: "Conversations", rows: [
    { name: "Unified inbox", lead_research: "no", linkedin: "yes", email: "yes" },
  ] },
  { title: "Billing", rows: [
    { name: "Monthly or yearly", lead_research: "yes", linkedin: "yes", email: "yes" },
    { name: "Cancel anytime", lead_research: "yes", linkedin: "yes", email: "yes" },
  ] },
];

/* ---------- small pieces ---------- */

function CellValue({ v }: { v: Cell }) {
  if (v === "yes") return <span className="bpr-yes" aria-label="Included"><Check /></span>;
  if (v === "no") return <span className="bpr-no" aria-label="Not included">-</span>;
  return <span className="bpr-val">{v}</span>;
}

function Label({ row }: { row: { name: string; note?: string } }) {
  return <span className="bpr-label"><span><span>{row.name}</span>{row.note ? <small>{row.note}</small> : null}</span></span>;
}


function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || inView) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setInView(true); io.disconnect(); } }, { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, [inView]);
  return [ref, inView] as const;
}

/** Price shown on the page. One-time plans never change; subscriptions get an exact 20% discount when billed yearly. */
function displayPrice(plan: PlanKey, billing: Billing) {
  const base = PRICES[plan];
  if (ONE_TIME[plan]) return base;
  return billing === "yearly" ? Math.round(base * (1 - YEARLY_DISCOUNT) * 100) / 100 : base;
}
function yearlySaving(plan: PlanKey) {
  return Math.round((displayPrice(plan, "monthly") - displayPrice(plan, "yearly")) * 1200) / 100;
}

function BillingToggle({ billing, setBilling }: { billing: Billing; setBilling: (b: Billing) => void }) {
  const on = billing === "yearly";
  return (
    <button type="button" role="switch" aria-checked={on} className="bpr-toggle" data-on={on ? "true" : "false"}
      onClick={() => setBilling(on ? "monthly" : "yearly")}>
      <span className="bpr-switch" aria-hidden="true"><i /></span>
      <span>Yearly</span>
      <span className="bpr-pill">{Math.round(YEARLY_DISCOUNT * 100)}% off</span>
    </button>
  );
}

/* ---------- extra inboxes slider (Email Outreach) ---------- */

function InboxSlider({ extra, setExtra }: { extra: number; setExtra: (n: number) => void }) {
  const p = extra / MAX_EXTRA_INBOXES;
  return (
    <div className="bpr-email">
      <div className="bpr-email-head">
        <p className="bpr-email-amount"><b>{INCLUDED_INBOXES + extra}</b><span>inboxes</span></p>
        <span className="bpr-pill">{extra === 0 ? "Included" : `+$${fmt(extra * EXTRA_INBOX_PRICE)} / month`}</span>
      </div>
      <div className="bpr-slider">
        {/* dots sit behind; the fill and thumb slide over them (same build as visitors.now) */}
        <div className="bpr-slider-dots" aria-hidden="true">
          {Array.from({ length: SLIDER_DOTS + 1 }, (_, i) => (
            <span key={i} className="bpr-slider-dot" style={{ left: `calc((100% - 68px) * ${i / SLIDER_DOTS} + 49px)` }} />
          ))}
        </div>
        <div className="bpr-slider-track" aria-hidden="true">
          <span className="bpr-slider-fill" style={{ width: `calc(32px + (100% - 68px) * ${p})` }} />
          <span className="bpr-slider-thumb" />
        </div>
        <input type="range" min={0} max={MAX_EXTRA_INBOXES} step={1} value={extra}
          aria-label="Extra inboxes" aria-valuetext={`${INCLUDED_INBOXES + extra} inboxes`}
          onChange={(e) => setExtra(Number(e.target.value))} />
      </div>
      <p className="bpr-email-note">Up to {fmt((INCLUDED_INBOXES + extra) * EMAILS_PER_INBOX)} outreach emails / month, including follow-ups. {INCLUDED_INBOXES} inboxes included, extra inboxes ${EXTRA_INBOX_PRICE} / month each. Every inbox is dedicated, pre-warmed and set up with your company branding and name.</p>
    </div>
  );
}

/* ---------- plans ---------- */

type PayFn = (plan: PlanKey, billing: Billing, extraInboxes: number) => void;
function PlanGrid({ billing, extra, setExtra, onPay }: { billing: Billing; extra: number; setExtra: (n: number) => void; onPay: PayFn }) {
  const [ref, inView] = useReveal<HTMLDivElement>();
  return (
    <div className="bpr-plans" id="plans" ref={ref} data-in={inView ? "true" : "false"}>
      {PLANS.map((p, i) => {
        const oneTime = ONE_TIME[p.key];
        const price = displayPrice(p.key, billing);
        const yearly = billing === "yearly" && !oneTime;
        return (
          <article key={p.key} className={"bpr-plan" + (p.main ? " is-main" : "")} style={{ ["--d" as string]: `${i * 90}ms` }}>
            <div className="bpr-plan-top">
              <div className="bpr-plan-head">
                <h2>{p.name}</h2>
                {p.badge ? <span className="bpr-badge">{p.badge}</span> : null}
              </div>
              <div className="bpr-price-wrap">
                <p className="bpr-price">
                  <b key={`${billing}-${price}`} className="bpr-num">${fmt(price)}</b>
                  <span className="bpr-per">
                    {oneTime ? "/one-time" : "/month"}
                    {oneTime ? <small>single payment</small> : yearly ? <small>billed yearly</small> : null}
                  </span>
                </p>
                {yearly ? <span className="bpr-pill">Save ${fmt(yearlySaving(p.key))} a year</span> : null}
              </div>
              <p className="bpr-desc">{p.desc}</p>
              <p className="bpr-usage"><p.UsageIcon /> {p.usage}</p>
              {p.key === "email" ? <InboxSlider extra={extra} setExtra={setExtra} /> : null}
              <button type="button" onClick={() => onPay(p.key, billing, extra)}
                className={`bpr-btn ${p.main ? "bpr-btn-main" : "bpr-btn-line"}`}>{p.cta}</button>
            </div>
            <div className="bpr-plan-list">
              <p className="bpr-plus">{p.plus}</p>
              <ul>{p.features.map((f) => <li key={f.text}><f.Icon /> {f.text}</li>)}</ul>
            </div>
          </article>
        );
      })}
    </div>
  );
}

/* ---------- before getting started ---------- */

/** Sits inside the pricing box, right under the plans: no extra section lines. */
function BeforeStart() {
  return (
        <div className="bpr-start" id="start">
          <h2>Before getting started</h2>
          <div>
            <p className="bpr-start-text">You should already know who your ideal customers are and what you're selling to them. You don't need to provide a lead list. We'll find the right prospects based on your specific requirements.</p>
            <ul className="bpr-start-list">
              <li><span className="bpr-yes" aria-hidden="true"><Check /></span> No discovery calls required</li>
              <li><span className="bpr-yes" aria-hidden="true"><Check /></span> No long-term commitments</li>
            </ul>
          </div>
        </div>
  );
}

/* ---------- compare ---------- */

function Compare({ billing, setBilling, extra, onPay }: { billing: Billing; setBilling: (b: Billing) => void; extra: number; onPay: PayFn }) {
  return (
    <section className="bpr-section" id="compare">
      <span className="bpr-gem" aria-hidden="true" />
      <div className="bpr-frame">
        <h2 className="bpr-h2 bpr-h2-center">Compare plans</h2>
        <div className="bpr-cmp" role="table" aria-label="Compare plans">
          <div className="bpr-cmp-head" role="row">
            <div className="bpr-cmp-corner" role="columnheader"><BillingToggle billing={billing} setBilling={setBilling} /></div>
            {PLANS.map((p) => {
              const oneTime = ONE_TIME[p.key];
              const price = displayPrice(p.key, billing);
              return (
                <div key={p.key} className="bpr-cmp-plan" role="columnheader">
                  <span className="bpr-cmp-name">{p.name}</span>
                  <span className="bpr-cmp-price">
                    <b>${fmt(price)}</b><small>{oneTime ? "/one-time" : "/month"}</small>
                    {billing === "yearly" && !oneTime ? <em>billed yearly</em> : null}
                  </span>
                  <button type="button" onClick={() => onPay(p.key, billing, extra)}
                    className={`bpr-btn bpr-btn-sm ${p.main ? "bpr-btn-main" : "bpr-btn-line"}`}>{p.cta}</button>
                </div>
              );
            })}
          </div>
          {GROUPS.map((g) => (
            <Fragment key={g.title}>
              <div className="bpr-cmp-group" role="row"><span role="cell">{g.title}</span></div>
              {g.rows.map((r) => (
                <div key={r.name} className="bpr-cmp-row" role="row">
                  <span role="rowheader"><Label row={r} /></span>
                  {PLANS.map((p) => <span key={p.key} role="cell"><CellValue v={r[p.key]} /></span>)}
                </div>
              ))}
            </Fragment>
          ))}
        </div>
      </div>
    </section>
  );
}

const BPR_SUNSET = ["#5b2140", "#C9B6F5", "#F49AC1", "#FF6F61", "#FF8A5B", "#FFB35C", "#FFD36E"];

function OnboardingPricing({ ids, onBack }: { ids: WorkspaceIds | null; onBack: () => void }) {
  const [billing, setBilling] = useState<Billing>("monthly");
  const [extra, setExtra] = useState(0);
  const [error, setError] = useState("");
  const [paying, setPaying] = useState(false);
  const onPay: PayFn = (plan, cycle, extraInboxes) => {
    if (paying) return;
    if (!ids) { setError("Your workspace is still loading. Try again in a moment."); return; }
    setPaying(true);
    setError("");
    const picked = JSON.stringify({ plan, billing: cycle, extraInboxes: plan === "email" ? extraInboxes : 0 });
    try { sessionStorage.setItem(AWAITING_PAYMENT_KEY, picked); localStorage.setItem(AWAITING_PAYMENT_KEY, picked); } catch { /* Optional. */ }
    void httpsCallable<Record<string, unknown>, { url?: string }>(getFunctions(app, "europe-west3"), "createPlanCheckout")({
      organisationId: ids.organisationId, workspaceId: ids.workspaceId,
      plan, billing: cycle, extraInboxes, returnUrl: window.location.href,
    }).then((result) => {
      if (!result.data?.url) throw new Error("No checkout link");
      window.location.href = result.data.url;
    }).catch((cause: { code?: string; message?: string }) => {
      setPaying(false);
      // Our own messages (plan not available yet, already paying) are shown as they are.
      const own = /failed-precondition|already-exists|invalid-argument/.test(String(cause?.code || ""));
      setError(own && cause?.message ? cause.message : "Couldn't open the payment page. Please try again in a moment.");
    });
  };
  return (
    <div className="bpr-root">
      <style>{css}</style>
      <div className="bpr-top">
        <img src="/Bantico_logo.svg" alt="Bantico" width={28} height={28} />
        <button type="button" className="bpr-back" onClick={onBack}><ArrowLeft size={15} /> Back</button>
      </div>
      <section className="bpr-hero">
        <div className="bpr-frame">
          <div className="bpr-hero-row">
            <div>
              <h1 className="bpr-h1">Pick your plan</h1>
              <p className="bpr-lead">Your order is saved. Choose a plan and we get started.</p>
            </div>
            <div className="bpr-hero-side"><BillingToggle billing={billing} setBilling={setBilling} /></div>
          </div>
          {error ? <p className="bpr-err" role="alert">{error}</p> : null}
          <PlanGrid billing={billing} extra={extra} setExtra={setExtra} onPay={onPay} />
          <p className="bpr-trial-note">All plans are monthly subscriptions. Cancel anytime. Your plan remains active until the end of your billing period.</p>
          <BeforeStart />
        </div>
      </section>
      <Compare billing={billing} setBilling={setBilling} extra={extra} onPay={onPay} />
      <div className="bpr-frame bpr-stripe-frame"><p className="bpr-stripe">Payments are processed securely by Stripe.</p></div>
      <div className="bpr-bottom-rain" aria-hidden="true">
        {BPR_SUNSET.map((color, i) => <span key={color} style={{ background: color, ["--i" as string]: i } as React.CSSProperties} />)}
      </div>
    </div>
  );
}

const css = `
.bpr-root{--ink:#21201c;--muted:#8a8984;--body:#63635e;--line:#e9e8e6;--bg:#fdfdfd;
  --rw:16px;--rn:7;--wide:130px;--bpr-sticky:0px;
  position:relative;min-height:100vh;padding:40px 24px 63px;
  background:var(--bg);color:var(--ink);font-family:var(--font-sans,"Geist",Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif);font-size:14px;line-height:1.55;-webkit-font-smoothing:antialiased;overflow-x:clip}
.bpr-root *,.bpr-root *::before,.bpr-root *::after{box-sizing:border-box}
.bpr-root :where(h1,h2,h3,p,ul){margin:0;padding:0}.bpr-root :where(ul){list-style:none}

/* like the home page: the header is see-through and scrolls away, so the rainbow runs behind it from the very top */

/* rainbow down the left side; the innermost (berry) line widens for the side navigation */
.bpr-rain{position:absolute;inset:0;z-index:2;pointer-events:none}
.bpr-rain span{position:absolute;top:0;bottom:0;left:calc(var(--rw) * var(--i));width:var(--rw);background:var(--c)}
.bpr-rain span:last-child{transition:width .5s cubic-bezier(.22,1,.36,1)}
html[data-nav-wide] .bpr-rain span:last-child{width:var(--wide)}
.bpr-sidenav{position:fixed;z-index:50;left:96px;top:calc(50vh - 40px);width:130px;display:flex;flex-direction:column}
.bpr-sidenav.is-hidden{pointer-events:none}
.bpr-tickrow{position:relative;display:flex;align-items:center;height:20px;padding:9px 0;width:130px;color:#fff;text-decoration:none}
.bpr-tick{display:block;width:12px;height:2px;border-radius:2px;background:#ffffff80;transition:width .2s,height .2s,background .2s}
.bpr-tickrow.is-near .bpr-tick{width:16px;background:#ffffffb3}
.bpr-tickrow.is-shown .bpr-tick{width:22px;height:4px;background:#fff}
.bpr-tick-label{position:absolute;left:32px;top:50%;transform:translate(-4px,-50%);font-family:var(--font-sans,"Geist",Inter,sans-serif);font-size:13px;font-weight:600;line-height:1;white-space:nowrap;color:#fff;opacity:0;transition:opacity .2s,transform .2s}
html[data-nav-wide] .bpr-tickrow.is-shown .bpr-tick-label{opacity:1;transform:translate(0,-50%);transition-delay:.15s}

.bpr-frame{position:relative;max-width:min(1248px, max(calc(100vw - 400px), 720px));margin:0 auto;border-left:1px solid var(--line);border-right:1px solid var(--line)}
/* sections sit flush: the side lines run straight down, and horizontal lines stay inside the content frame */
.bpr-section{position:relative}
.bpr-section>.bpr-frame{border-top:1px solid var(--line)}
.bpr-gem{position:absolute;left:50%;top:0;z-index:1;width:18px;height:18px;border:1px solid var(--line);background:var(--bg);transform:translate(-50%,-50%) rotate(45deg)}
.bpr-pad{padding:4.5rem clamp(1.25rem,5vw,5rem)}
.bpr-h2{max-width:46rem;font-size:clamp(26px,2.6vw,38px);line-height:1.15;font-weight:500;letter-spacing:-.03em;text-wrap:balance}
.bpr-h2-center{max-width:none;padding:4.5rem 1.25rem 3rem;text-align:center}
.bpr-muted{color:var(--muted)}
.bpr-stripe{margin:0;padding:3rem 0;color:var(--muted);font-size:13px;text-align:center}
.bpr-stripe-frame{border-top:1px solid var(--line)}

/* hero: no side lines up to the header; the box lines start at the plans */
.bpr-hero>.bpr-frame{border-left:0;border-right:0}
.bpr-plans,.bpr-trial-note{border-left:1px solid var(--line);border-right:1px solid var(--line)}
/* hero */
.bpr-hero-row{display:flex;align-items:flex-end;justify-content:space-between;gap:2rem;padding:2.5rem 0 2.5rem}
.bpr-h1{font-size:clamp(30px,2.9vw,42px);line-height:1.1;font-weight:500;letter-spacing:-.04em}
.bpr-lead{max-width:34rem;margin-top:1rem;color:var(--body);font-size:18px;line-height:1.5;letter-spacing:-.01em}
.bpr-hero-side{flex:none}
.bpr-pill{display:inline-flex;align-items:center;flex:none;width:fit-content;height:22px;padding:0 8px;border-radius:6px;background:#f1f0ef;color:var(--body);font-size:12px;font-weight:500}
.bpr-badge{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:6px;background:var(--ink);color:#fff;font-size:12px;font-weight:500}

/* plans: three equal columns, the middle one is the plan */
.bpr-plans{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));grid-template-rows:auto 1fr;border-top:1px solid var(--line)}
/* subgrid keeps the buttons and feature lists lined up across cards, even with the inbox slider in one card */
.bpr-plan{display:grid;grid-row:span 2;grid-template-rows:subgrid;border-right:1px solid var(--line);background:var(--bg)}
.bpr-plan:last-child{border-right:0}
.bpr-plan.is-main{background:#fff}
.bpr-plan-top{display:flex;flex-direction:column;padding:2.25rem 2rem 2rem;border-bottom:1px solid var(--line)}
.bpr-plan.is-main .bpr-plan-top{box-shadow:inset 0 3px 0 var(--ink)}
.bpr-plan-head{display:flex;align-items:center;justify-content:space-between;gap:1rem;min-height:22px}
.bpr-plan-head h2{font-size:16px;font-weight:500;letter-spacing:-.01em}
.bpr-price-wrap{display:flex;flex-direction:column;gap:8px;margin-top:1.5rem;min-height:4.5rem}
.bpr-price{display:flex;align-items:flex-start;gap:6px}
.bpr-price b{font-size:40px;line-height:1;font-weight:500;letter-spacing:-.04em;font-variant-numeric:tabular-nums}
.bpr-per{display:flex;flex-direction:column;margin-top:4px;color:var(--body);font-size:14px;line-height:1.3}
.bpr-per small{color:var(--muted);font-size:12px}
.bpr-desc{min-height:2.75rem;margin-top:1rem;color:var(--body);font-size:15px;line-height:1.5}
.bpr-usage{display:flex;align-items:center;gap:8px;margin-top:1rem;font-size:14px;font-weight:500}
.bpr-usage svg{flex:none;width:16px;height:16px;color:var(--ink)}
.bpr-plan-top>:nth-last-child(2){margin-bottom:1.5rem}
.bpr-plan-top .bpr-btn{margin-top:auto}
.bpr-plan-list{padding:1.75rem 2rem 2.25rem}
.bpr-plus{margin-bottom:14px;color:var(--muted);font-size:13px}
.bpr-plan-list ul{display:flex;flex-direction:column;gap:12px}
.bpr-plan-list li{display:flex;align-items:flex-start;gap:10px;font-size:14px;line-height:1.45}
.bpr-plan-list svg{flex:none;width:16px;height:16px;margin-top:2px;color:var(--body)}
.bpr-trial-note{padding:1.1rem 2rem;border-top:1px solid var(--line);color:var(--muted);font-size:13px}

/* before getting started */
.bpr-start{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:2rem;align-items:start;padding:2rem;border:1px solid var(--line);border-bottom:0}
.bpr-start h2{font-size:16px;font-weight:500;letter-spacing:-.01em}
.bpr-start-text{max-width:40rem;color:var(--body);font-size:15px;line-height:1.55}
.bpr-start-list{display:flex;flex-wrap:wrap;gap:12px 28px;margin-top:1.25rem!important}
.bpr-start-list li{display:flex;align-items:center;gap:10px;font-size:14px;font-weight:500}

/* buttons: same as the home page */
.bpr-btn{display:inline-flex;align-items:center;justify-content:center;height:40px;padding:0 16px;border-radius:6px;border:1px solid #e4e4e1;background:#fff;color:var(--ink);font-size:15px;font-weight:500;letter-spacing:-.01em;text-decoration:none;white-space:nowrap;box-shadow:0 1px 2px rgba(0,0,0,.04);transition:background .15s}
.bpr-btn:hover{background:#f6f6f5}
.bpr-btn-main{background:var(--ink);border-color:var(--ink);color:#fff}
.bpr-btn-main:hover{background:#3a3935;border-color:#3a3935}
.bpr-btn-sm{height:34px;font-size:13px}
.bpr-btn:focus-visible{outline:2px solid var(--ink);outline-offset:3px}

/* add-ons */
.bpr-addons{display:grid;grid-template-columns:1.3fr 1fr;gap:20px;margin-top:2.5rem}
.bpr-addon{display:flex;flex-direction:column;padding:2rem;border:1px solid var(--line);background:#fff}
.bpr-addon-ic{width:22px;height:22px;stroke-width:1.6;color:var(--ink)}
.bpr-addon h3{margin-top:2rem;font-size:20px;font-weight:500;letter-spacing:-.02em}
.bpr-addon p{margin-top:6px;color:var(--body);font-size:15px;line-height:1.55}
.bpr-addon-foot{display:flex;align-items:flex-end;justify-content:space-between;gap:1rem;margin-top:auto;padding-top:2rem}
.bpr-addon-foot b{display:block;font-size:24px;font-weight:500;letter-spacing:-.03em}
.bpr-addon-foot small{color:var(--muted);font-size:13px}

/* slider: one solid colour */
.bpr-email{display:flex;flex-direction:column;gap:6px;margin-top:1.25rem;padding:14px;border:1px solid var(--line);border-radius:8px;background:var(--bg)}
.bpr-email-head{display:flex;align-items:center;justify-content:space-between;gap:12px}
.bpr-email-amount{display:flex;align-items:baseline;gap:6px}
.bpr-email-amount b{font-size:24px;line-height:1;font-weight:500;letter-spacing:-.03em;font-variant-numeric:tabular-nums}
.bpr-email-amount span{color:var(--muted);font-size:13px}
.bpr-email-note{margin:0!important;color:var(--muted)!important;font-size:12px!important}
/* the pink knob is always there (also at 0), and grows to the right as inboxes are added.
   Built like visitors.now (soft colour held to the middle, then into a stronger one), in Sunset colours:
   pink #F49AC1 -> coral #FF6F61. Thumb shadow taken from visitors.now (shadow-3). */
.bpr-slider{position:relative;height:40px;user-select:none}
.bpr-slider-dots{position:absolute;inset:0}
.bpr-slider-dot{position:absolute;top:50%;width:6px;height:6px;margin-top:-3px;border-radius:999px;background:#00000014}
.bpr-slider-track{position:absolute;inset:0;display:flex;align-items:center;gap:4px;pointer-events:none}
.bpr-slider-fill{flex:none;height:32px;border-radius:999px;background:linear-gradient(to right,#F49AC1,#F49AC1 50%,#FF6F61);transition:width .15s cubic-bezier(.4,0,.2,1)}
.bpr-slider-thumb{flex:none;width:32px;height:32px;border-radius:999px;background:#fff;box-shadow:0 1px 3px #0000000f,0 8px 16px #0000000f,0 0 0 1px #00000005;transition:transform 50ms cubic-bezier(0,0,.2,1)}
.bpr-slider:active .bpr-slider-thumb{transform:scale(1.05)}
.bpr-slider input{position:absolute;top:0;left:36px;width:calc(100% - 36px);height:100%;margin:0;opacity:0;cursor:grab;-webkit-appearance:none;appearance:none}
.bpr-slider input:active{cursor:grabbing}
.bpr-slider input::-webkit-slider-thumb{-webkit-appearance:none;width:32px;height:32px}
.bpr-slider input::-moz-range-thumb{width:32px;height:32px;border:0}
.bpr-slider:has(input:focus-visible) .bpr-slider-thumb{outline:2px solid var(--ink);outline-offset:2px}

/* compare table */
.bpr-cmp{--cols:minmax(14rem,1.6fr) repeat(3,minmax(0,1fr));border-top:1px solid var(--line)}
.bpr-cmp-head,.bpr-cmp-row{display:grid;grid-template-columns:var(--cols)}
.bpr-cmp-head{position:sticky;top:0;z-index:3;background:var(--bg);border-bottom:1px solid var(--line)}
.bpr-cmp-corner{display:flex;align-items:center;padding:1.25rem 2rem;border-right:1px solid var(--line)}
.bpr-cmp-plan{display:flex;flex-direction:column;gap:10px;padding:1.5rem 1.5rem 1.25rem;border-right:1px solid var(--line)}
.bpr-cmp-plan:last-child{border-right:0}
.bpr-toggle{display:inline-flex;align-items:center;gap:8px;padding:0;border:0;background:none;color:var(--ink);font:inherit;font-size:14px;font-weight:500;cursor:pointer}
.bpr-toggle:focus-visible{outline:2px solid var(--ink);outline-offset:4px;border-radius:6px}
.bpr-switch{position:relative;width:36px;height:20px;border-radius:999px;background:#e4e4e1;transition:background .25s}
.bpr-switch i{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:999px;background:#fff;box-shadow:0 1px 2px #0000002e;transition:transform .3s cubic-bezier(.34,1.4,.64,1)}
.bpr-toggle[data-on="true"] .bpr-switch{background:var(--ink)}
.bpr-toggle[data-on="true"] .bpr-switch i{transform:translateX(16px)}
.bpr-cmp-name{font-size:16px;font-weight:500}
.bpr-cmp-price{display:flex;align-items:baseline;gap:4px}
.bpr-cmp-price b{font-size:24px;font-weight:500;letter-spacing:-.03em;font-variant-numeric:tabular-nums}
.bpr-cmp-price small{color:var(--body);font-size:13px}
.bpr-cmp-price em{margin-left:auto;color:var(--muted);font-size:12px;font-style:normal}
.bpr-cmp-plan .bpr-btn{align-self:flex-start}
.bpr-cmp-group{padding:1.5rem 2rem 1rem;border-bottom:1px solid var(--line);background:#fff;font-size:15px;font-weight:500}
.bpr-cmp-row{border-bottom:1px solid var(--line)}
.bpr-cmp-row>span{display:flex;align-items:center;min-height:56px;padding:12px 1.5rem;border-right:1px solid var(--line);font-size:14px}
.bpr-cmp-row>span:first-child{padding-left:2rem}
.bpr-cmp-row>span:last-child{border-right:0}
.bpr-cmp-row:hover>span{background:#fff}
.bpr-label small{display:block;margin-top:2px;color:var(--muted);font-size:12px}
.bpr-yes{display:inline-grid;place-items:center;flex:none;width:20px;height:20px;border-radius:999px;background:var(--ink);color:#fff}
.bpr-yes svg{width:12px;height:12px;stroke-width:3}
.bpr-no{color:#b3b2ad}
.bpr-val{color:var(--ink)}

/* no fade-in on load: content shows straight away */

@media (max-width: 960px){
  .bpr-sidenav{display:none}
  .bpr-hero-row{flex-direction:column;align-items:flex-start;padding:3.5rem 1.25rem 2rem}
  .bpr-plans{grid-template-columns:1fr}
  .bpr-plan{grid-row:auto;grid-template-rows:auto 1fr;border-right:0;border-bottom:1px solid var(--line)}
  .bpr-desc,.bpr-price-wrap{min-height:0}
  .bpr-addons{grid-template-columns:1fr}
  .bpr-pad{padding:3.5rem 1.25rem}
  .bpr-start{grid-template-columns:1fr;gap:.75rem;padding:1.75rem 1.25rem}
  .bpr-h2-center{padding:3.5rem 1.25rem 2rem}
  .bpr-cmp{overflow-x:auto}
  .bpr-cmp-head,.bpr-cmp-row,.bpr-cmp-group{min-width:40rem}
  .bpr-cmp-head{position:static}
  .bpr-plan-top{padding:2rem 1.25rem 1.75rem}
  .bpr-plan-list{padding:1.5rem 1.25rem 2rem}
}
/* ---- Phones and small tablets: no rainbow down the side, full-width content, the plan first,
   and a compare table that fits the screen instead of scrolling sideways ---- */
@media (max-width: 960px){
  .bpr-rain{display:none}
  .bpr-root{padding:32px 16px 63px}
  .bpr-hero-row{padding:3rem 1.25rem 2rem;gap:1.5rem}
  .bpr-plan.is-main{order:-1}
  .bpr-plan-top .bpr-btn{width:100%;height:48px;font-size:16px;border-radius:8px}
  .bpr-addon{padding:1.5rem 1.25rem}
  .bpr-addon-foot{flex-wrap:wrap;align-items:center}
  .bpr-cmp{overflow:visible}
  .bpr-cmp{--cols:minmax(0,1.1fr) repeat(3,minmax(0,1fr))}
  .bpr-cmp-head,.bpr-cmp-row,.bpr-cmp-group{min-width:0}
  .bpr-cmp-corner{padding:1rem 1.25rem}
  .bpr-cmp-plan{padding:1rem .75rem;gap:8px}
  .bpr-cmp-plan .bpr-btn{align-self:stretch;padding:0 8px}
  .bpr-cmp-price{flex-wrap:wrap}
  .bpr-cmp-price em{margin-left:0;width:100%}
  .bpr-cmp-group{padding:1.25rem 1.25rem .75rem}
  .bpr-cmp-row>span{min-height:52px;padding:10px .75rem;font-size:13px;overflow-wrap:anywhere}
  .bpr-cmp-row>span:first-child{padding-left:1.25rem}
}
@media (max-width: 600px){
  .bpr-root{padding:28px 0 49px}
  .bpr-frame{border-left:0;border-right:0}
  .bpr-plans,.bpr-trial-note{border-left:0;border-right:0}
  .bpr-hero-row{padding:2.75rem 1rem 1.75rem}
  .bpr-h1{font-size:44px;line-height:1.06;letter-spacing:-.045em}
  .bpr-lead{font-size:18px}
  .bpr-plan-top{padding:1.75rem 1rem 1.5rem}
  .bpr-plan-list{padding:1.25rem 1rem 1.75rem}
  .bpr-trial-note{padding:1rem}
  .bpr-pad{padding:3rem 1rem}
  .bpr-h2{font-size:26px}
  .bpr-h2-center{padding:3rem 1rem 1.75rem}
  .bpr-addons{margin-top:1.75rem}
  .bpr-email-head{flex-wrap:wrap}
  .bpr-start{padding:1.5rem 1rem;border-left:0;border-right:0}
  /* compare: the billing switch gets its own row above the plans */
  .bpr-cmp-head{grid-template-columns:repeat(3,minmax(0,1fr))}
  .bpr-cmp-corner{grid-column:1/-1;border-right:0;border-bottom:1px solid var(--line);padding:.9rem 1rem}
  .bpr-cmp-row{grid-template-columns:repeat(3,minmax(0,1fr))}
  .bpr-cmp-row>span:first-child{grid-column:1/-1;min-height:0;padding:12px 1rem 4px;border-right:0;font-weight:500}
  .bpr-cmp-row>span:not(:first-child){min-height:40px;padding:4px .75rem 12px;border-right:1px solid var(--line)}
  .bpr-cmp-row>span:last-child{border-right:0}
  .bpr-cmp-plan{padding:1rem .75rem}
  .bpr-cmp-group{padding:1.1rem 1rem .7rem}
  .bpr-cmp-plan{padding:1rem}
}
@media (prefers-reduced-motion: reduce){
  .bpr-slider-fill,.bpr-slider-thumb,.bpr-rain span:last-child{transition:none}
}

html,body{overscroll-behavior-y:none}
.bpr-top{max-width:min(1248px, max(calc(100vw - 400px), 720px));margin:0 auto;display:flex;align-items:center;gap:14px}
.bpr-top img{display:block;width:28px;height:28px}
.bpr-back{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 10px;border-radius:6px;border:1px solid #e4e4e1;background:#fff;color:var(--ink);font:inherit;font-size:13px;font-weight:500;cursor:pointer;box-shadow:0 1px 2px rgba(0,0,0,.04)}
.bpr-back:hover{background:#f6f6f5}
.bpr-err{margin:12px auto 0;text-align:center;color:#bc452d;font-size:13px}
.bpr-btn{cursor:pointer;font-family:inherit}
.bpr-bottom-rain{position:absolute;z-index:1;left:0;right:0;bottom:0;height:63px;display:flex;flex-direction:column;pointer-events:none}
.bpr-bottom-rain span{display:block;flex:1;transform-origin:left center;animation:bpr-rain-in .9s cubic-bezier(.22,1,.36,1) both;animation-delay:calc(var(--i) * 70ms + 150ms)}
@keyframes bpr-rain-in{from{transform:scaleX(0)}to{transform:scaleX(1)}}
@media (max-width:450px){.bpr-bottom-rain{height:49px}}
@media (prefers-reduced-motion: reduce){.bpr-bottom-rain span{animation:none}}
`;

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
// Self-serve runs on LinkedIn only; Reddit and X are no longer offered in signup.
const CHANNELS: { id: Channel; title: string; description: string; domain?: string }[] = [
  { id: "linkedin", title: "LinkedIn", description: "Find leads and send personalized outreach", domain: "linkedin.com" },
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

const STYLES = `
.lo-page {
  --lo-bg:#fcfcfc; /* Supabase light background */ --lo-ink:#222124; --lo-muted:#77747b; --lo-line:#e6e2e2;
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
.lo-page button:focus-visible,.lo-page input:focus-visible {outline:2px solid #b5a5f2;outline-offset:2px}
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
.lo-switch-row {display:flex;justify-content:space-between;align-items:flex-start;gap:16px}
.lo-switch {flex:none;position:relative;width:34px;height:20px;padding:0;border:0;border-radius:999px;background:#d4d4d8;cursor:pointer;transition:background .15s}
.lo-switch span {position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:999px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.2);transition:transform .15s}
.lo-switch.is-on {background:#b5a5f2}
.lo-switch.is-on span {transform:translateX(14px)}
.lo-preview {margin:0 0 20px;gap:12px;text-align:left}
.lo-preview-head {display:flex;justify-content:space-between;align-items:flex-start;gap:12px}
.lo-preview-list {list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
.lo-preview-list li {display:flex;align-items:center;gap:10px;padding:9px 0;border-top:1px solid #ececee}
.lo-preview-list li:first-child {border-top:0;padding-top:2px}
.lo-preview-list img,.lo-preview-avatar {width:32px;height:32px;border-radius:999px;flex:none;object-fit:cover}
.lo-preview-avatar {display:grid;place-items:center;background:#f2f2f2;color:#6f6f6f;font-size:13px;font-weight:500}
.lo-preview-list b {display:block;font-size:13.5px;font-weight:500;color:#171717}
.lo-preview-list small {display:block;font-size:12.5px;color:#6f6f6f;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lo-plan {gap:14px}
.lo-plan-price {display:flex;align-items:baseline;gap:8px}
.lo-plan-price b {font-size:28px;line-height:32px;font-weight:500;color:#171717}
.lo-plan-price span {font-size:14px;color:#6f6f6f}
.lo-plan-list {list-style:none;margin:0;padding:14px 0 0;border-top:1px solid #ececee;display:flex;flex-direction:column;gap:10px}
.lo-plan-list li {display:flex;align-items:center;gap:10px;font-size:14px;color:#171717}
.lo-plan-list svg {color:#3ecf8e;flex:none}
.lo-plan-note {margin:12px 0 0;text-align:center;font-size:12.5px;color:#8f8f8f}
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
.lo-input {height:38px;width:100%;padding:0 12px;border-radius:6px;background:#fff;border:1px solid #e4e4e7;box-shadow:0 1px 2px rgba(0,0,0,.05);color:#171717;font-size:14px;outline:none;transition:border-color .15s,box-shadow .15s}
.lo-input:focus {border-color:#b5a5f2;box-shadow:0 0 0 3px rgba(181,165,242,.3)}
.lo-input::placeholder {color:#aaa4ae}
.lo-hint {margin:12px 0 0;color:var(--lo-muted);font-size:12px;line-height:1.55}
.lo-divider {height:1px;width:100%;background:var(--lo-line);margin:19px 0}
.lo-actions {display:flex;flex-direction:column;gap:10px;margin-top:27px;width:100%}
/* Supabase-style buttons: 6px corners, thin border, small shadow. */
.lo-primary,.lo-secondary {width:100%;height:38px;border-radius:6px;border:1px solid #e4e4e7;font-size:14px;font-weight:500;display:flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap;transition:background .15s,border-color .15s}
/* The buttons use the normal Bantico primary style; no shader on buttons. */
.lo-primary {background:#b5a5f2;border-color:#a393ec;color:#171717;box-shadow:0 1px 2px rgba(0,0,0,.06)}
.lo-primary:hover {background:#a897ec}
.lo-primary:disabled {opacity:.55;cursor:not-allowed}
.lo-secondary {background:#fff;color:#171717;box-shadow:0 1px 2px rgba(0,0,0,.05)}
.lo-secondary:hover {background:#fafafa;border-color:#d4d4d8}
.lo-choice {display:grid;grid-template-columns:1fr 1fr;gap:10px;width:100%}
.lo-choice button {height:44px;border-radius:6px;border:1px solid #e4e4e7;background:#fff;color:#171717;font-size:14px;font-weight:500;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 2px rgba(0,0,0,.05);transition:background .15s,border-color .15s;cursor:pointer}
.lo-choice button:hover {background:#fafafa;border-color:#d4d4d8}
.lo-choice button.is-on {background:#b5a5f2;border-color:#a393ec}
.lo-choice button:disabled {opacity:.55;cursor:not-allowed}
.lo-choice-4 {grid-template-columns:repeat(4,1fr)}
@media (max-width:480px){.lo-choice {grid-template-columns:1fr}.lo-choice-4 {grid-template-columns:1fr 1fr}}
.lo-link {border:0;background:transparent;color:var(--lo-muted);font-size:12px;padding:12px 0;align-self:center}
.lo-link:hover {text-decoration:underline}
.lo-page .lo-link:focus-visible {outline:none;text-decoration:underline}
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
.lo-form-card {display:flex;flex-direction:column;gap:18px;padding:20px;background:#fff;border:1px solid #e4e4e7;border-radius:8px}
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
.lo-page .lo-f-input {flex:1;min-width:0;width:100%;height:38px;padding:8px 36px 8px 12px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;color:#171717;font-size:14px;outline:none;box-shadow:0 1px 2px rgba(0,0,0,.05);transition:border-color .15s,box-shadow .15s}
.lo-f-input::placeholder {color:#a1a1a1}
.lo-page .lo-f-input:focus,.lo-page .lo-f-input:focus-visible {outline:none;border-color:#b5a5f2;box-shadow:0 0 0 3px rgba(181,165,242,.3)}
.lo-f-control[data-flash="a"] .lo-f-input {animation:loValidA 1.5s ease-out both}
.lo-f-control[data-flash="b"] .lo-f-input {animation:loValidB 1.5s ease-out both}
.lo-f-check {position:absolute;top:50%;right:12px;margin-top:-8px;color:#171717;pointer-events:none;animation:loCheckPop 1.5s ease-out both}
@keyframes loValidA {0%,70%{border-color:#398e4a;box-shadow:0 0 0 2px rgba(57,142,74,.25)}}
@keyframes loValidB {0%,70%{border-color:#398e4a;box-shadow:0 0 0 2px rgba(57,142,74,.25)}}
@keyframes loCheckPop {0%{opacity:0;transform:scale(.5)}12%{opacity:1;transform:scale(1.08)}18%{transform:scale(1)}70%{opacity:1}to{opacity:0}}
@media (prefers-reduced-motion:reduce){.lo-f-control .lo-f-input,.lo-f-check{animation:none!important}.lo-f-check{display:none}}
.lo-page .lo-f-add:focus-visible,.lo-page .lo-f-chip:focus-visible,.lo-page .lo-more:focus-visible {outline:2px solid #171717;outline-offset:2px}
.lo-f-add {display:inline-flex;flex:none;width:38px;height:38px;align-items:center;justify-content:center;border:1px solid #e4e4e7;border-radius:6px;background:#fff;color:#171717;box-shadow:0 1px 2px rgba(0,0,0,.05);transition:background .15s,opacity .15s}
.lo-f-add:hover {background:#fafafa;border-color:#d4d4d8}
.lo-f-add:disabled {opacity:.45;cursor:default}
.lo-f-chips {display:flex;flex-wrap:wrap;gap:7px}
.lo-page .lo-f-chip {display:inline-flex;align-items:center;gap:6px;padding:4px 6px 4px 10px;border:0;border-radius:999px;background:#f2f2f2;color:#171717;font-size:12px;line-height:16px;font-weight:500}
.lo-f-chip button {display:inline-flex;width:16px;height:16px;align-items:center;justify-content:center;border:0;padding:0;border-radius:999px;background:transparent;color:#8f8f8f}
.lo-f-chip button:hover {color:#171717}
.lo-page .lo-f-toggle {padding:5px 10px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.05);transition:background .15s,border-color .15s}
.lo-f-toggle:hover {background:#fafafa;border-color:#d4d4d8}
.lo-page .lo-f-toggle.is-on {background:#f4f4f5;border-color:#a1a1aa;color:#171717;box-shadow:none}
.lo-page .lo-more {display:inline-flex;align-items:center;gap:5px;align-self:flex-start;margin:-4px 0 -2px;padding:4px 0;border:0;background:none;color:#666;font-size:13px;font-weight:500}
.lo-more:hover {color:#171717}
.lo-more svg {transition:transform .2s}
.lo-more svg.is-open {transform:rotate(180deg)}
.lo-more-body {display:flex;flex-direction:column;gap:18px}
.lo-target .lo-actions {margin-top:12px}
/* Agents page field behaviour (AG_CSS): black focus border, green "valid" flash with a check. */
.lo-page .ag-form{display:flex;flex-direction:column;gap:20px}
.lo-page .ag-control{position:relative;flex:1;min-width:0}
.lo-page .ag-control .ag-input{width:100%;height:40px;min-height:40px;padding:8px 36px 8px 12px;border-radius:10px;border:1px solid #e5e5e5;background:#fff;color:#171717;box-shadow:0 1px 2px 0 #0000000a,0 2px 4px -1px #00000005;font-size:15px;outline:none;transition:border-color .15s,box-shadow .15s}
.lo-page .ag-control textarea.ag-input{height:auto;min-height:84px;padding:9px 36px 9px 12px;line-height:20px;resize:vertical;font:inherit;font-size:14px}
.lo-page .ag-control .ag-input::placeholder{color:#8f8f8f}
.lo-page .ag-control .ag-input:focus{border-color:#171717;box-shadow:inset 0 0 0 1px #171717}
.lo-page .ag-control[data-flash="a"] .ag-input{animation:loAgValidA 1.5s ease-out both}
.lo-page .ag-control[data-flash="b"] .ag-input{animation:loAgValidB 1.5s ease-out both}
.lo-page .ag-control-check{position:absolute;top:50%;right:12px;margin-top:-8px;color:#171717;pointer-events:none;animation:loAgCheckPop 1.5s ease-out both}
.lo-page .ag-control:has(textarea) .ag-control-check{top:20px}
@keyframes loAgValidA{0%,70%{border-color:#398e4a;box-shadow:0 0 0 2px rgba(57,142,74,.25)}}
@keyframes loAgValidB{0%,70%{border-color:#398e4a;box-shadow:0 0 0 2px rgba(57,142,74,.25)}}
@keyframes loAgCheckPop{0%{opacity:0;transform:scale(.5)}12%{opacity:1;transform:scale(1.08)}18%{transform:scale(1)}70%{opacity:1}to{opacity:0}}
.lo-page .ag-list-row{display:flex;align-items:flex-start;gap:10px}
.lo-page .ag-delay-row{display:flex;align-items:center;gap:10px;font-size:13px;color:#666}
.lo-page .ag-delay-row .ag-control{flex:none;width:96px}
@media (prefers-reduced-motion:reduce){.lo-page .ag-control .ag-input,.lo-page .ag-control-check{animation:none!important}.lo-page .ag-control-check{display:none}}
/* Dropdown rows: no outline ring (the list's scroll box was cutting it off); focus = gray row like hover. */
.lo-page [role="group"] button:focus,.lo-page [role="group"] button:focus-visible,.lo-page [role="listbox"] button:focus-visible{outline:none!important;background:#f4f4f5!important}
/* Checkboxes in Bantico lavender with a dark check, like the main button. */
.lo-page [role="checkbox"][aria-checked="true"] > span:first-child,.lo-page button[aria-pressed="true"] > span[aria-hidden="true"]:first-child{background:#b5a5f2!important;border-color:#a393ec!important;color:#171717!important}
.lo-page [role="checkbox"][aria-checked="true"] > span:first-child svg,.lo-page button[aria-pressed="true"] > span[aria-hidden="true"]:first-child svg{color:#171717!important;stroke:#171717!important}
/* Help text under fields: small and gray. */
.lo-page .ag-help{margin:-12px 0 0;font-size:12.5px;line-height:18px;color:#8f8f8f}
.lo-page .ag-field-hint{font-size:12.5px;line-height:18px;color:#8f8f8f}
.lo-pick {position:relative}
.lo-pick-list {position:absolute;z-index:30;left:0;right:0;top:calc(100% + 6px);max-height:280px;overflow-y:auto;background:#fff;border:1px solid #e4e4e7;border-radius:6px;box-shadow:0 8px 24px rgba(0,0,0,.08);padding:4px}
.lo-pick-note {padding:8px 12px;font-size:13px;color:#8f8f8f}
.lo-pick-note.is-error {color:#cb2a2f}
.lo-page .lo-pick-option {display:flex;justify-content:space-between;align-items:center;width:100%;text-align:left;padding:8px 12px;border:0;border-radius:4px;background:transparent;font-size:14px;color:#171717}
.lo-pick-option:hover:not(:disabled) {background:#f4f4f5}
.lo-pick-option:disabled {opacity:.45;cursor:default}
.lo-page textarea.lo-f-input.lo-f-textarea {height:auto;min-height:84px;padding:10px 12px;line-height:1.5;resize:vertical;font-family:inherit}
.lo-target .lo-stack {gap:8px}
.lo-target .lo-stack .lo-card {padding:12px 14px;background:#fff;border:1px solid #e4e4e7;border-radius:6px;box-shadow:0 1px 2px rgba(0,0,0,.05)}
.lo-target .lo-stack .lo-card:hover {background:#fafafa;border-color:#d4d4d8;border-radius:6px}
.lo-target .lo-stack .lo-card.is-selected {background:#f4f4f5;border-color:#a1a1aa;border-radius:6px;box-shadow:none}
.lo-target .lo-save-error {margin-top:2px}
@media (max-width:600px) {.lo-form-card {padding:16px}}
.lo-rec {font-size:12px;color:var(--lo-muted);line-height:1.55;max-width:360px;margin-top:19px;text-align:center}
@media (max-width:600px) {.lo-frame{padding:42px 20px 88px;min-height:100dvh}.lo-content{top:-22px}.lo-content h1{font-size:29px}.lo-channel-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.lo-channel-tile{min-height:110px;padding:19px 6px 12px}.lo-channel-title{font-size:12px}.lo-channel-state{font-size:10px}.lo-bottom-progress{bottom:25px}}
@media (prefers-reduced-motion:reduce){.lo-content{animation:none}.lo-card,.lo-dot{transition:none}}
/* ---- Supabase look: no cards around forms, Supabase type scale ---- */
.lo-page {font-family:var(--font-inter,"Inter"),ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;color:#171717;-webkit-font-smoothing:antialiased}
.lo-hero-logo {width:36px;height:36px;margin-bottom:20px}
.lo-hero-logo img {width:32px;height:32px}
.lo-content h1 {font-size:24px;line-height:32px;font-weight:400;letter-spacing:-.01em;color:#171717}
.lo-sub {font-size:14px;line-height:20px;color:#707070;margin:8px 0 32px}
.lo-form-card,.lo-page .lo-form-card,.lo-preview {padding:0;background:transparent;border:0;border-radius:0;box-shadow:none}
.lo-page .ag-form {gap:24px}
.lo-page .ag-field-label {font-size:14px;line-height:20px;font-weight:400;color:#525252}
.lo-page .ag-help,.lo-page .ag-field-hint {font-size:13px;line-height:18px;color:#8f8f8f}
.lo-page .ag-input {font-size:14px}
.lo-page .ag-variable-row {font-size:13px;color:#8f8f8f}
.lo-preview {margin:0 0 28px;padding-bottom:24px;border-bottom:1px solid #ececee}
.lo-plan-price b {font-size:24px;font-weight:400}
.lo-primary {font-size:14px;font-weight:400;height:38px}
.lo-link,.lo-channel-skip,.lo-channel-back {font-size:13px;color:#707070}
@media (max-width:600px) {.lo-content h1{font-size:22px;line-height:28px}}
/* ---- White page, like signup and login ---- */
.lo-page {--lo-bg:#fff;background:#fff}
/* ---- Review: one card per step, rows like the agent page's Configuration ---- */
.lo-review {gap:12px}
.lo-rv-card {background:#fff;border:1px solid #e4e4e7;border-radius:8px;overflow:hidden}
.lo-rv-head {display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;border-bottom:1px solid #ececee}
.lo-rv-head h2 {margin:0;font-size:14px;line-height:20px;font-weight:500;color:#171717}
.lo-page .lo-rv-head button {height:28px;padding:0 10px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;color:#171717;font-size:13px;box-shadow:0 1px 2px rgba(0,0,0,.05);transition:background .15s,border-color .15s}
.lo-page .lo-rv-head button:hover {background:#fafafa;border-color:#d4d4d8}
.lo-rv-rows {display:flex;flex-direction:column}
.lo-rv-row {display:grid;grid-template-columns:minmax(0,190px) minmax(0,1fr);gap:16px;padding:11px 16px;border-top:1px solid #f2f2f2;font-size:13px;line-height:20px}
.lo-rv-row:first-child {border-top:0}
.lo-rv-row > span {color:#707070}
.lo-rv-row > div {min-width:0;color:#171717}
.lo-rv-row strong {font-weight:400;color:#171717}
.lo-rv-tags {display:flex;flex-wrap:wrap;gap:6px}
.lo-rv-tags span {display:inline-flex;align-items:center;padding:1px 8px;border-radius:999px;background:#f2f2f2;color:#171717;font-size:12px;line-height:20px}
.lo-rv-msg {margin:0;white-space:pre-wrap;overflow-wrap:anywhere;color:#171717}
.lo-rv-msg em {display:block;margin-top:4px;font-style:normal;font-size:12px;color:#8f8f8f}
@media (max-width:600px) {.lo-rv-row{grid-template-columns:1fr;gap:4px}}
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
  const [companySize, setCompanySize] = useState<CompanySize | null>(null);
  const [targeting, setTargeting] = useState<Targeting>(EMPTY_TARGETING);
  const [savingTargeting, setSavingTargeting] = useState(false);
  const [messagesState, setMessages] = useState<Messages>(EMPTY_MESSAGES);
  const messages = messagesState;
  // Whether they answered "Note on every request?" on this visit (a saved note counts as yes).
  const [noteAnswered, setNoteAnswered] = useState(false);
  const [liParams, setLiParams] = useState<{ titles: AgParam[]; locations: AgParam[] }>({ titles: [], locations: [] });
  // Same fields as the agent page's edit form ("Their companies" step).
  const [industries, setIndustries] = useState<AgParam[]>([]);
  const [teamRule, setTeamRule] = useState("");
  const [skipSells, setSkipSells] = useState<string[]>([]);
  const [instructions, setInstructions] = useState("");
  // Same as the Agents page: name, buying signals, how we search, Sales Navigator.
  const [campaignName, setCampaignName] = useState(DEFAULT_CAMPAIGN_NAME);
  const [buyingSignals, setBuyingSignals] = useState<AgBuyingSignals>(AG_SIGNALS_EMPTY);
  const [searchMode, setSearchMode] = useState("");
  const [salesNavMode, setSalesNavMode] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);
  // Opened a step from the review page: Continue goes straight back to the review.
  const [backToReview, setBackToReview] = useState(false);
  const [flash, setFlash] = useState<Record<string, number>>({});
  const bump = (key: string) => setFlash(f => ({ ...f, [key]: (f[key] || 0) + 1 }));
  const [workspaceIds, setWorkspaceIds] = useState<WorkspaceIds | null>(null);
  // Picked LinkedIn entries also keep the plain-name lists in sync.
  const setLiList = (key: "titles" | "locations") => (next: AgParam[]) => {
    setLiParams(p => ({ ...p, [key]: next }));
    setTargeting(t => ({ ...t, [key]: next.map(v => v.name) }));
    setError("");
  };
  const setMessage = <K extends keyof Messages>(key: K, value: Messages[K]) => { setMessages(m => ({ ...m, [key]: value })); setError(""); };
  // Self-serve runs on LinkedIn.
  const setList = (key: ListKey) => (next: string[]) => { setTargeting(t => ({ ...t, [key]: next })); setError(""); };
  // Everything picked so far, kept in this tab (and across the LinkedIn sign-in redirect).
  const draftData = (atStep: Page, chosenChannels: Channel[]) => ({
    version: DRAFT_VERSION, step: atStep, goal, channels: chosenChannels, website, companySize, targeting, messages, liParams,
    companies: { industries, teamRule, skipSells, instructions },
    campaign: { name: campaignName, buyingSignals, searchMode, salesNavMode },
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  // After setup: show the trial/price screen before the dashboard.
  const [showPlan, setShowPlan] = useState(false);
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
          next.companySizes = next.companySizes.filter(v => AG_COMPANY_SIZES.some(sz => sz.key === v));
          next.industry = textValue(t.industry);
          next.companyNameKeywords = textValue(t.companyNameKeywords);
          next.bookingLink = textValue(t.bookingLink);
          next.paymentEmail = textValue(t.paymentEmail);
          setTargeting(next);
        }
        if (draft.messages && typeof draft.messages === "object") {
          const m = draft.messages as Record<string, unknown>;
          const days = (v: unknown, fallback: number) => Math.max(1, Math.min(30, Number(v) || fallback));
          setMessages({
            connectionNoteMode: m.connectionNoteMode === "with_note" ? "with_note" : "without_note",
            connectionNote: textValue(m.connectionNote).slice(0, NOTE_MAX),
            afterConnectionAccepted: typeof m.afterConnectionAccepted === "string" ? m.afterConnectionAccepted : "",
            autoMessages: m.autoMessages !== false,
            firstMessageDelayMinutes: m.firstMessageDelayMinutes === undefined ? 20 : Math.max(0, Math.min(1440, Math.round(Number(m.firstMessageDelayMinutes) || 0))),
            checkTargeting: m.checkTargeting !== false,
            offTarget: typeof m.offTarget === "string" ? m.offTarget.slice(0, 600) : "",
            noReply: typeof m.noReply === "string" ? m.noReply : DEFAULT_FOLLOW_UP,
            delayDays: days(m.delayDays, 3),
            noReply2: typeof m.noReply2 === "string" ? m.noReply2 : "",
            delayDays2: days(m.delayDays2, 7),
            noReply3: typeof m.noReply3 === "string" ? m.noReply3 : "",
            delayDays3: days(m.delayDays3, 14),
          });
        }
        if (draft.liParams && typeof draft.liParams === "object") {
          const lp = draft.liParams as Record<string, unknown>;
          const clean = (v: unknown): AgParam[] => Array.isArray(v) ? v.filter((x): x is AgParam =>
            Boolean(x) && typeof (x as AgParam).id === "string" && typeof (x as AgParam).name === "string").slice(0, 40) : [];
          setLiParams({ titles: clean(lp.titles), locations: clean(lp.locations) });
        }
        if (draft.companies && typeof draft.companies === "object") {
          const c = draft.companies as Record<string, unknown>;
          if (Array.isArray(c.industries)) setIndustries((c.industries as AgParam[]).filter(x => x && typeof x.id === "string" && typeof x.name === "string").slice(0, 40));
          setTeamRule(textValue(c.teamRule));
          setSkipSells(textList(c.skipSells).slice(0, 40));
          setInstructions(typeof c.instructions === "string" ? c.instructions.slice(0, 1200) : "");
        }
        if (draft.campaign && typeof draft.campaign === "object") {
          const c = draft.campaign as Record<string, unknown>;
          if (typeof c.name === "string") setCampaignName(c.name.slice(0, 60));
          setBuyingSignals(agReadSignals(c.buyingSignals));
          setSearchMode(["people_first", "company_first"].includes(textValue(c.searchMode)) ? textValue(c.searchMode) : "");
          setSalesNavMode(textValue(c.salesNavMode) === "off" ? "off" : "");
        }
        {
          const c = (draft.companies || {}) as Record<string, unknown>;
          const t = (draft.targeting || {}) as Record<string, unknown>;
          const k = (draft.campaign || {}) as Record<string, unknown>;
          setMoreOpen(textList(t.excludeCompaniesWithStaffTitles).length > 0 || textList(c.skipSells).length > 0 ||
            Boolean(textValue(c.teamRule)) || Boolean(textValue(k.searchMode)) || textValue(k.salesNavMode) === "off");
        }
        // Drafts from the old 5-step onboarding start at the first step again.
        if (draft.version === DRAFT_VERSION && typeof draft.step === "number" && Number.isInteger(draft.step) && draft.step >= 0 && draft.step <= LAST_PAGE) {
          setStep(draft.step as Page);
        }
      }
    } catch { /* Corrupt session draft should not prevent signup. */ }
    setDraftLoaded(true);
  }, [user]);

  useEffect(() => {
    if (!user || !draftLoaded || done) return;
    try {
      sessionStorage.setItem(`bantico.onboarding.draft.${user.uid}`, JSON.stringify(draftData(step, channels)));
    } catch { /* Optional session recovery. */ }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, draftLoaded, step, goal, channels, website, companySize, targeting, messages, liParams, industries, teamRule, skipSells, instructions,
    campaignName, buyingSignals, searchMode, salesNavMode, done]);

  // The dropdowns need the customer's workspace (and its LinkedIn account).
  useEffect(() => {
    if (!user || !draftLoaded || workspaceIds) return;
    let cancelled = false;
    (async () => {
      // A brand-new signup has no workspace yet: create the (not yet complete) one, like connecting LinkedIn does.
      let ids = await resolveOwnedWorkspaceIds(user.uid);
      if (!ids) { await saveCustomerBase(null, false); ids = await resolveOwnedWorkspaceIds(user.uid); }
      if (!cancelled) setWorkspaceIds(ids);
    })().catch(() => {});
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, draftLoaded, workspaceIds]);

  // Check genuine backend connections on the LinkedIn step and after OAuth returns here.
  // A callback URL alone is never proof of connection.
  useEffect(() => {
    if (!user || !draftLoaded || step !== STEP.connect) return;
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

  const goBack = () => {
    if (saving || connecting) return;
    setError("");
    // No follow-ups page when we don't message for them.
    setStep(s => (s === STEP.review && !messages.autoMessages ? STEP.message : Math.max(0, s - 1)) as Page);
  };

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
      sessionStorage.setItem(`bantico.onboarding.draft.${user.uid}`, JSON.stringify(draftData(STEP.connect, requestedChannels)));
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
      goal: goal || "outreach", requestedChannels: ["linkedin"],
      // Read by onCustomerOnboardingCompleted and copied onto the order's followUp.*.
      messages: messagesPayload(),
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
      companySizes: targeting.companySizes.filter(v => AG_COMPANY_SIZES.some(sz => sz.key === v)),
      companySizeMin: agSizeRange(targeting.companySizes).min,
      companySizeMax: agSizeRange(targeting.companySizes).max,
      targetIndustries: industries.map(i => i.name),
      targetIndustryIds: industries.map(i => i.id).filter(Boolean),
      teamLocationRule: teamRule,
      excludeCompaniesThatSell: skipSells.slice(0, 40),
      // "Additional instructions": everyone found is checked against this.
      description: instructions.trim().slice(0, 1200),
      // Same fields as the agent page, so search uses LinkedIn's exact IDs.
      targetJobTitleIds: liParams.titles.map(v => v.id).filter(Boolean),
      targetLocationIds: liParams.locations.map(v => v.id).filter(Boolean),
      subreddits: targeting.subreddits.map(v => v.replace(/^\/?r\//i, "")).filter(Boolean),
      industry: targeting.industry.trim().slice(0, 120),
      companyNameKeywords: targeting.companyNameKeywords.trim().slice(0, 150),
      bookingLink: targeting.bookingLink.trim().slice(0, 300),
      paymentEmail: targeting.paymentEmail.trim().toLowerCase().slice(0, 200),
      timeZone,
      // Same fields as the Agents page; copied onto the campaign when outreach starts.
      campaignName: campaignName.trim().slice(0, 60) || DEFAULT_CAMPAIGN_NAME,
      buyingSignals: agSaveSignals(buyingSignals),
      discoveryMode: "", // always automatic
      salesNavigatorMode: "", // Sales Navigator is used automatically when the account has it
    };
  }

  function messagesPayload(messages: Messages = messagesState) {
    const withNote = messages.connectionNoteMode === "with_note" && Boolean(messages.connectionNote.trim());
    const on = messages.autoMessages;
    const days = (v: number, fallback: number) => Math.max(1, Math.min(30, Number(v) || fallback));
    // Same chain as the Agents page: a later follow-up only counts when the one before it exists.
    const noReply = on ? messages.noReply.trim().slice(0, 2000) : "";
    const noReply2 = noReply ? messages.noReply2.trim().slice(0, 2000) : "";
    const noReply3 = noReply2 ? messages.noReply3.trim().slice(0, 2000) : "";
    return {
      // Marks messages set in this onboarding: the backend then never adds follow-ups the customer left empty.
      setInOnboarding: true,
      connectionNoteMode: withNote ? "with_note" : "without_note",
      // Empty note = blank connection requests (the order's note field decides).
      connectionNote: withNote ? messages.connectionNote.trim().slice(0, NOTE_MAX) : "",
      // Off = no automatic messages; the customer is notified when someone accepts.
      autoMessages: on,
      afterConnectionAccepted: on ? messages.afterConnectionAccepted.trim().slice(0, 2000) : "",
      // Fixed behind the scenes: the first message goes out 20 minutes after they accept.
      firstMessageDelayMinutes: 20,
      // Always on, behind the scenes: we only message people who fit what they asked for.
      checkTargeting: true,
      offTarget: messages.offTarget.trim().slice(0, 600),
      noReply, delayDays: days(messages.delayDays, 3),
      noReply2, delayDays2: days(messages.delayDays2, 7),
      noReply3, delayDays3: days(messages.delayDays3, 14),
    };
  }

  /** Each step is saved on the workspace right away, so a closed tab loses nothing. */
  async function saveStepAndContinue(next: Page, msgs: Messages = messages) {
    if (!user || savingRef.current) return;
    if (step === STEP.request && msgs.connectionNoteMode === "with_note" && !msgs.connectionNote.trim()) {
      setError("Write your note, or pick No.");
      return;
    }
    if (step === STEP.name && !campaignName.trim()) {
      setError("Give this campaign a name.");
      return;
    }
    if (step === STEP.people && !targeting.titles.length) {
      setError("Add at least one job title, so we know who to reach.");
      return;
    }
    if ((step === STEP.people && [...liParams.titles, ...industries].some(x => !x.id)) ||
        (step === STEP.where && liParams.locations.some(x => !x.id))) {
      setError("Some entries weren't picked from LinkedIn's list. Remove them and pick the matching LinkedIn entry.");
      return;
    }
    if (step === STEP.message && messages.autoMessages && messages.afterConnectionAccepted.trim().length < 10) {
      setError("Add the first message your LinkedIn outreach sends after someone connects.");
      return;
    }
    if (step === STEP.message && messages.autoMessages && /:\s*$/.test(messages.afterConnectionAccepted)) {
      setError("Your first message ends with \":\". Finish the sentence before you continue.");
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
        customerOnboarding: { targeting: targetingPayload(), messages: messagesPayload(msgs), stripeSessionId: readStripeSessionId() },
        updatedAt: serverTimestamp(),
      }, { merge: true });
      await batch.commit();
      if (next >= STEP.review) setBackToReview(false);
      setStep(next);
    } catch (cause) {
      console.error("Onboarding step save failed:", cause);
      setError(errorForCustomer(cause));
    } finally {
      savingRef.current = false;
      setSavingTargeting(false);
    }
  }

  // Continue / Back under every setup step (same save-on-continue as before).
  const nextStep = () => (backToReview && step < STEP.review ? STEP.review
    : step === STEP.message && !messages.autoMessages ? STEP.review : step + 1) as Page;
  const stepActions = ({ first = false, label = "Continue" }: { first?: boolean; label?: string }) => (
    <>
      <div className="lo-actions">
        <button type="button" className="lo-primary" disabled={savingTargeting} aria-busy={savingTargeting}
          onClick={() => void saveStepAndContinue(nextStep())}>
          {savingTargeting ? "Saving…" : backToReview && step < STEP.review ? "Save and go back" : label} {!savingTargeting && <ArrowRight size={17}/>}
        </button>
        {first ? null : <button type="button" className="lo-link" disabled={savingTargeting} onClick={goBack}>Back</button>}
      </div>
      {error && <p className="lo-save-error" role="alert">{error}</p>}
    </>
  );
  // From the review: jump to a step; Continue there walks forward again.
  const editStep = (target: Page) => { setError(""); setBackToReview(true); setStep(target); };

  /** Last step: mark onboarding complete. The backend then creates and starts the order. */
  const finishOnboarding = async () => {
    if (savingRef.current || !user || !draftLoaded) return;
    savingRef.current = true;
    setError("");
    setSaving(true);
    try {
      await saveCustomerBase(companySize);
      try { sessionStorage.removeItem(`bantico.onboarding.draft.${user.uid}`); }
      catch { /* Optional. */ }
      // Already paid (e.g. paid first, then got the onboarding link): no payment page.
      if (readStripeSessionId()) setDone(true);
      else setShowPlan(true);
    } catch (cause) {
      console.error("Onboarding customer-base creation failed:", cause);
      setError(errorForCustomer(cause));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  // Back from Stripe after paying for a finished order: save the payment, then open the dashboard.
  const paymentReturnRef = useRef(false);
  useEffect(() => {
    if (paymentReturnRef.current || !user) return;
    let awaiting = "";
    try { awaiting = sessionStorage.getItem(AWAITING_PAYMENT_KEY) || localStorage.getItem(AWAITING_PAYMENT_KEY) || ""; } catch {}
    let fromUrl = "";
    try { fromUrl = new URLSearchParams(window.location.search).get("session_id") || ""; } catch {}
    if (!awaiting || !fromUrl) return;
    const sessionId = readStripeSessionId();
    if (!sessionId) return;
    paymentReturnRef.current = true;
    void (async () => {
      try {
        const ids = await resolveOwnedWorkspaceIds(user.uid);
        if (ids) {
          let picked: Record<string, unknown> = {};
          try { picked = JSON.parse(awaiting) || {}; } catch {}
          const batch = writeBatch(db);
          batch.set(doc(db, "Organisation", ids.organisationId, "WorkSpace", ids.workspaceId), {
            customerOnboarding: { stripeSessionId: sessionId, selectedPlan: picked, paidAt: serverTimestamp() },
            updatedAt: serverTimestamp(),
          }, { merge: true });
          await batch.commit();
        }
        try { sessionStorage.removeItem(AWAITING_PAYMENT_KEY); localStorage.removeItem(AWAITING_PAYMENT_KEY); } catch {}
        setDone(true);
      } catch (cause) {
        console.error("Saving the payment failed:", cause);
        paymentReturnRef.current = false;
      }
    })();
  }, [user]);
  // LinkedIn connected: save all connections once and start finding where they live (runs on the server).
  const networkSyncRef = useRef(false);
  useEffect(() => {
    if (networkSyncRef.current || !verifiedConnections.linkedin || !workspaceIds?.organisationId || !workspaceIds.workspaceId) return;
    networkSyncRef.current = true;
    void httpsCallable<{ organisationId: string; workspaceId: string; operation: string }, unknown>(
      getFunctions(db.app, "europe-west3"), "discoverLinkedInLeads", { timeout: 300000 },
    )({ organisationId: workspaceIds.organisationId, workspaceId: workspaceIds.workspaceId, operation: "network_sync_start" })
      .catch((error) => console.warn("[onboarding] network sync didn't start", error));
  }, [verifiedConnections.linkedin, workspaceIds]);
  // Back from LinkedIn with a verified connection: go straight on to the campaign setup.
  const autoAdvancedRef = useRef(false);
  useEffect(() => {
    if (autoAdvancedRef.current || done || saving || showPlan) return;
    if (step !== STEP.connect || justConnected !== "linkedin" || !verifiedConnections.linkedin) return;
    autoAdvancedRef.current = true;
    setError("");
    setStep(STEP.name);
  }, [step, justConnected, verifiedConnections.linkedin, done, saving, showPlan]);
  return <main className="lo-page">
    <style dangerouslySetInnerHTML={{__html:STYLES}} />
    {/* Same field styles as the agent page's edit form. */}
    <style dangerouslySetInnerHTML={{__html:AG_MODAL_CSS}} />
    {(!user || !draftLoaded || saving || done) ? (
      <div className="lo-exit-screen" aria-label="Opening Bantico" role="status">
        <img src="/Bantico_logo.svg" alt="Bantico" width={70} height={70} />
      </div>
    ) : showPlan ? (
      <OnboardingPricing ids={workspaceIds}
        onBack={() => { setError(""); setShowPlan(false); setStep(STEP.review); }} />
    ) : <>
    <div className="lo-frame"><section className={`lo-content${step !== STEP.connect ? " lo-content-wide lo-content-target" : ""}`} key={`${step}-${done}`} aria-label="Bantico onboarding">
      <div className="lo-hero-logo" aria-hidden="true"><img src="/Bantico_logo.svg" alt="" /></div>
      {step === STEP.name ? <>
        <h1>What should we call this campaign?</h1>
        <p className="lo-sub">Just so you can find it later. Something simple is fine.</p>
        <div className="lo-main lo-target">
          <section className="lo-form-card ag-form">
            <div className="ag-field">
              <label className="ag-field-label" htmlFor="lo-name">Campaign name</label>
              <AgFieldControl flash={flash.name || 0}><input id="lo-name" className="ag-input" value={campaignName} maxLength={60}
                onChange={(e) => { setCampaignName(e.target.value); setError(""); }}
                onBlur={() => campaignName.trim() && bump("name")} /></AgFieldControl>
            </div>
            <div className="ag-field">
              <label className="ag-field-label" htmlFor="lo-desc">Anything we should know about who you want to reach? (optional)</label>
              <AgFieldControl flash={flash.desc || 0}><textarea id="lo-desc" className="ag-input" rows={3} value={instructions} maxLength={1200}
                placeholder="e.g. Only B2B companies. No pharma or banking."
                onChange={(e) => setInstructions(e.target.value)}
                onBlur={() => instructions.trim() && bump("desc")} /></AgFieldControl>
              <p className="ag-field-hint" style={{ margin: 0 }}>Tell us like you&rsquo;d tell a colleague. We check everyone we find against it.</p>
            </div>
          </section>
          {stepActions({})}
        </div>
      </> : step === STEP.people ? <>
        <h1>Who should we reach?</h1>
        <p className="lo-sub">Tell us who you&rsquo;d love to talk to. Pick from LinkedIn&rsquo;s list so we find exactly the right people.</p>
        <div className="lo-main lo-target">
          <section className="lo-form-card ag-form">
            <EditParamPicker kind="job_title" label="What’s their job title?" placeholder="e.g. Founder, Head of Marketing"
              orgId={workspaceIds?.organisationId || ""} wsId={workspaceIds?.workspaceId || ""}
              values={liParams.titles} onChange={setLiList("titles")} />
            <EditParamPicker kind="industry" label="Which industry are they in? (optional)" placeholder="e.g. Real Estate"
              orgId={workspaceIds?.organisationId || ""} wsId={workspaceIds?.workspaceId || ""}
              values={industries} onChange={setIndustries} />
          </section>
          {stepActions({})}
        </div>
      </> : step === STEP.where ? <>
        <h1>Where are they?</h1>
        <p className="lo-sub">A country, state or city. If it doesn&rsquo;t matter, just skip it and we look everywhere.</p>
        <div className="lo-main lo-target">
          <section className="lo-form-card ag-form">
            <EditParamPicker kind="location" label="Where should we look?" placeholder="e.g. United States, California"
              orgId={workspaceIds?.organisationId || ""} wsId={workspaceIds?.workspaceId || ""}
              values={liParams.locations} onChange={setLiList("locations")} />
          </section>
          {stepActions({})}
        </div>
      </> : step === STEP.companies ? <>
        <h1>How big are their companies?</h1>
        <p className="lo-sub">Pick as many as you like. If size doesn&rsquo;t matter, just continue.</p>
        <div className="lo-main lo-target">
          <section className="lo-form-card ag-form">
            <div className="ag-chips-wrap">
              {AG_COMPANY_SIZES.map((sz) => {
                const on = targeting.companySizes.includes(sz.key);
                return (
                  <button key={sz.key} type="button" aria-pressed={on} className={`ag-chip-tag${on ? " is-on" : ""}`}
                    style={on ? AG_CHIP_ON : AG_CHIP_OFF}
                    onClick={() => setList("companySizes")(on ? targeting.companySizes.filter(k => k !== sz.key) : [...targeting.companySizes, sz.key])}>
                    {sz.label}
                  </button>
                );
              })}
            </div>
            <AgMoreOptions open={moreOpen} onToggle={() => setMoreOpen(v => !v)}
              hint="Companies we should skip. Most campaigns don’t need this.">
              <EditListField label="Skip companies that have someone in this role" values={targeting.excludeCompaniesWithStaffTitles}
                onChange={setList("excludeCompaniesWithStaffTitles")} placeholder="e.g. General Counsel" presets={AG_SKIP_EMPLOY_PRESETS} />
              <EditListField label="Skip companies that sell" values={skipSells} onChange={setSkipSells}
                placeholder="e.g. Sales software" presets={AG_SKIP_SELL_PRESETS} />
              <div className="ag-field">
                <span className="ag-field-label">What if most of their team is in another country?</span>
                <div className="ag-chips-wrap" style={{ marginTop: 6 }}>
                  {TEAM_RULES.map(([key, label]) => {
                    const on = teamRule === key;
                    return <button key={key || "off"} type="button" aria-pressed={on} className={`ag-chip-tag${on ? " is-on" : ""}`}
                      style={on ? AG_CHIP_ON : AG_CHIP_OFF} onClick={() => setTeamRule(key)}>{label}</button>;
                  })}
                </div>
              </div>
            </AgMoreOptions>
          </section>
          {stepActions({})}
        </div>
      </> : step === STEP.signals ? <>
        <h1>Should we wait for a good moment?</h1>
        <p className="lo-sub">Sometimes timing is everything. If something going on at a company makes it a good moment for you, tell us and we&rsquo;ll reach those companies first.</p>
        <div className="lo-main lo-target">
          <section className="lo-form-card ag-form">
            <AgBuyingSignalsField value={buyingSignals} onChange={setBuyingSignals} />
          </section>
          {stepActions({})}
        </div>
      </> : step === STEP.request ? <>
        <h1>Should we add a note to every request?</h1>
        <p className="lo-sub">Some people like a short note with their request, others send it without one. Both work.</p>
        <div className="lo-main lo-target">
          <section className="lo-form-card ag-form">
            <div className="lo-choice" role="group" aria-label="Add a note to every request">
              {([["with_note", "Yes, add a note"], ["without_note", "No, send it blank"]] as const).map(([mode, label]) => {
                const on = (noteAnswered || messages.connectionNoteMode === "with_note") && messages.connectionNoteMode === mode;
                return (
                  <button key={mode} type="button" aria-pressed={on} className={on ? "is-on" : ""} disabled={savingTargeting}
                    onClick={() => {
                      setNoteAnswered(true);
                      const nextMsgs = { ...messages, connectionNoteMode: mode as NoteMode };
                      setMessages(nextMsgs);
                      setError("");
                      // No note: nothing to write, go straight on.
                      if (mode === "without_note") void saveStepAndContinue(nextStep(), nextMsgs);
                    }}>
                    {label}
                  </button>
                );
              })}
            </div>
            {messages.connectionNoteMode === "with_note" ? <>
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="lo-note">What should it say?</label>
                <p className="ag-field-hint" style={{ margin: 0 }}>Keep it short and casual. We&rsquo;ll check it before it goes out.</p>
                <AgFieldControl flash={flash.note || 0}><textarea id="lo-note" className="ag-input ag-textarea ag-message-textarea" rows={3} maxLength={NOTE_MAX}
                  value={messages.connectionNote} onChange={(e) => setMessage("connectionNote", e.target.value.slice(0, NOTE_MAX))}
                  onBlur={() => messages.connectionNote.trim() && bump("note")}
                  placeholder={"Hi {{firstName}}, would love to connect."} autoFocus /></AgFieldControl>
                <span style={{ alignSelf: "flex-end", fontSize: 12, color: messages.connectionNote.length >= NOTE_MAX ? "#bc452d" : "#8f8f8f" }}>
                  {messages.connectionNote.length}/{NOTE_MAX}
                </span>
              </div>
              <div className="ag-variable-row"><span>Variables</span><code>{"{{firstName}}"}</code><code>{"{{companyName}}"}</code></div>
            </> : null}
          </section>
          {messages.connectionNoteMode === "with_note" ? stepActions({}) : (
            <div className="lo-actions">
              <button type="button" className="lo-link" disabled={savingTargeting} onClick={goBack}>Back</button>
              {error && <p className="lo-save-error" role="alert">{error}</p>}
            </div>
          )}
        </div>
      </> : step === STEP.message ? <>
        <h1>What should we say when they accept?</h1>
        <p className="lo-sub">This is the first message they get from you. Write it the way you&rsquo;d say it. We read it and polish it if needed.</p>
        <div className="lo-main lo-target">
          <section className="lo-form-card ag-form">
            <div className="lo-switch-row">
              <div>
                <span className="ag-field-label">Should we write to them for you?</span>
                <p className="ag-field-hint" style={{ margin: "2px 0 0" }}>
                  {messages.autoMessages ? "Yes, we send it for you and follow up if they don’t reply."
                    : "No problem. We tell you when someone accepts, and you write to them yourself."}
                </p>
              </div>
              <button type="button" role="switch" aria-checked={messages.autoMessages} aria-label="Write to them for you"
                className={`lo-switch${messages.autoMessages ? " is-on" : ""}`} onClick={() => setMessage("autoMessages", !messages.autoMessages)}><span /></button>
            </div>
            {messages.autoMessages ? <>
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="lo-acc">Your first message</label>
                <p className="ag-field-hint" style={{ margin: 0 }}>A rough version is fine. Tell us what you offer and what you&rsquo;d like from them.</p>
                <AgFieldControl flash={flash.acc || 0}><textarea id="lo-acc" className="ag-input ag-textarea ag-message-textarea" rows={4} value={messages.afterConnectionAccepted}
                  onChange={(e) => setMessage("afterConnectionAccepted", e.target.value)}
                  onBlur={() => messages.afterConnectionAccepted.trim() && bump("acc")}
                  placeholder={"Hi {{firstName}}, thanks for connecting!"} /></AgFieldControl>
              </div>
              <div className="ag-variable-row"><span>Variables</span><code>{"{{firstName}}"}</code><code>{"{{companyName}}"}</code><code>{"{{signal}}"}</code></div>
            </> : null}
          </section>
          {stepActions({})}
        </div>
      </> : step === STEP.followups ? <>
        <h1>How should we follow up?</h1>
        <p className="lo-sub">When someone doesn&rsquo;t reply, we follow up for you. Tell us roughly what you&rsquo;d like to say. We read it and polish it if needed.</p>
        <div className="lo-main lo-target">
          <section className="lo-form-card ag-form">
            <div className="ag-field">
              <label className="ag-field-label" htmlFor="lo-nr">What would you say if they don&rsquo;t reply?</label>
              <p className="ag-field-hint" style={{ margin: 0 }}>A rough example is enough. We&rsquo;ll take it from there.</p>
              <AgFieldControl flash={flash.nr || 0}><textarea id="lo-nr" className="ag-input ag-textarea ag-message-textarea" rows={3} value={messages.noReply}
                onChange={(e) => setMessage("noReply", e.target.value)}
                onBlur={() => messages.noReply.trim() && bump("nr")}
                placeholder={"Hi {{firstName}}, just following up on my last message."} /></AgFieldControl>
            </div>
            {messages.noReply.trim() ? <>
              <DelayField label="How long should we wait?"
                hint="We usually follow up after 3 days. Want it sooner or later? Just pick."
                value={messages.delayDays} options={[1, 3, 5, 7]} onChange={(v) => setMessage("delayDays", v)} />
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="lo-nr2">Want us to follow up once more? (optional)</label>
                <p className="ag-field-hint" style={{ margin: 0 }}>Leave it empty and we stop after one follow-up.</p>
                <AgFieldControl flash={flash.nr2 || 0}><textarea id="lo-nr2" className="ag-input ag-textarea ag-message-textarea" rows={3} value={messages.noReply2}
                  onChange={(e) => setMessage("noReply2", e.target.value)}
                  onBlur={() => messages.noReply2.trim() && bump("nr2")}
                  placeholder={"Should I check back later, or is this not a priority right now?"} /></AgFieldControl>
              </div>
              {messages.noReply2.trim() ? <>
                <DelayField label="And how long after the first follow-up?"
                  hint="We usually wait about a week."
                  value={messages.delayDays2} options={[3, 5, 7, 14]} onChange={(v) => setMessage("delayDays2", v)} />
                <div className="ag-field">
                  <label className="ag-field-label" htmlFor="lo-nr3">A last one before we stop? (optional)</label>
                  <p className="ag-field-hint" style={{ margin: 0 }}>Most people keep this short and friendly.</p>
                  <AgFieldControl flash={flash.nr3 || 0}><textarea id="lo-nr3" className="ag-input ag-textarea ag-message-textarea" rows={3} value={messages.noReply3}
                    onChange={(e) => setMessage("noReply3", e.target.value)}
                    onBlur={() => messages.noReply3.trim() && bump("nr3")}
                    placeholder={"I’ll leave it here for now. If anything changes, feel free to reach out."} /></AgFieldControl>
                </div>
                {messages.noReply3.trim() ? (
                  <DelayField label="And how long after that?"
                    hint="We usually wait about two weeks."
                    value={messages.delayDays3} options={[7, 14, 21, 30]} onChange={(v) => setMessage("delayDays3", v)} />
                ) : null}
              </> : null}
            </> : null}
          </section>
          {stepActions({})}
        </div>
      </> : step === STEP.review ? <>
        <h1>Here&rsquo;s your order</h1>
        <p className="lo-sub">Here&rsquo;s what you told us. You can change anything later.</p>
        <div className="lo-main lo-target lo-review">
          <ReviewSection title="Campaign" onEdit={() => editStep(STEP.name)}>
            <ReviewRow label="Name"><strong>{campaignName.trim() || DEFAULT_CAMPAIGN_NAME}</strong></ReviewRow>
            <ReviewRow label="Additional instructions">{instructions.trim() ? <p className="lo-rv-msg">{instructions.trim()}</p> : <strong>None</strong>}</ReviewRow>
          </ReviewSection>
          <ReviewSection title="Who we reach" onEdit={() => editStep(STEP.people)}>
            <ReviewRow label="Job titles"><ReviewList values={liParams.titles.map(t => t.name)} /></ReviewRow>
            <ReviewRow label="Industry"><ReviewList values={industries.map(i => i.name)} empty="Any industry" /></ReviewRow>
            <ReviewRow label="Locations"><ReviewList values={liParams.locations.map(l => l.name)} empty="Anywhere" /></ReviewRow>
          </ReviewSection>
          <ReviewSection title="Companies" onEdit={() => editStep(STEP.companies)}>
            <ReviewRow label="Company size"><ReviewList values={AG_COMPANY_SIZES.filter(sz => targeting.companySizes.includes(sz.key)).map(sz => sz.label)} empty="Any size" /></ReviewRow>
            <ReviewRow label="Skip companies that employ"><ReviewList values={targeting.excludeCompaniesWithStaffTitles} empty="None" /></ReviewRow>
            <ReviewRow label="Skip companies that sell"><ReviewList values={skipSells} empty="None" /></ReviewRow>
            <ReviewRow label="Team outside the target country"><strong>{labelOf(TEAM_RULES, teamRule)}</strong></ReviewRow>
          </ReviewSection>
          <ReviewSection title="When we reach out" onEdit={() => editStep(STEP.signals)}>
            <ReviewRow label="Good moments"><ReviewList values={AG_SIGNAL_TYPES.filter(([k]) => buyingSignals.types.includes(k)).map(([, label]) => label)} empty="Any time" /></ReviewRow>
            {buyingSignals.types.includes("hiring") ? <ReviewRow label="Hiring for"><ReviewList values={buyingSignals.hiringRoles} empty="Any role" /></ReviewRow> : null}
            {buyingSignals.types.includes("keywords") ? <ReviewRow label="News about"><ReviewList values={buyingSignals.keywords} /></ReviewRow> : null}
          </ReviewSection>
          <ReviewSection title="Connection request" onEdit={() => editStep(STEP.request)}>
            <ReviewRow label="Note">{messages.connectionNoteMode === "with_note" && messages.connectionNote.trim() ? <p className="lo-rv-msg">{messages.connectionNote.trim()}</p> : <strong>No note. Requests go out blank.</strong>}</ReviewRow>
          </ReviewSection>
          <ReviewSection title="Messages" onEdit={() => editStep(STEP.message)}>
            <ReviewRow label="Should we write to them for you?"><strong>{messages.autoMessages ? "Yes" : "No. We tell you when someone accepts, and you write to them yourself."}</strong></ReviewRow>
            {messages.autoMessages ? <>
              <ReviewRow label="First message"><p className="lo-rv-msg">{messages.afterConnectionAccepted.trim()}</p></ReviewRow>
              <ReviewRow label="Follow-up">{messages.noReply.trim() ? <p className="lo-rv-msg">{messages.noReply.trim()}<em>{dayText(messages.delayDays)} after the previous message</em></p> : <strong>None</strong>}</ReviewRow>
              {messages.noReply.trim() ? <ReviewRow label="Second follow-up">{messages.noReply2.trim() ? <p className="lo-rv-msg">{messages.noReply2.trim()}<em>{dayText(messages.delayDays2)} after the first follow-up</em></p> : <strong>None. Stops after one follow-up.</strong>}</ReviewRow> : null}
              {messages.noReply.trim() && messages.noReply2.trim() ? <ReviewRow label="Third follow-up">{messages.noReply3.trim() ? <p className="lo-rv-msg">{messages.noReply3.trim()}<em>{dayText(messages.delayDays3)} after the second follow-up</em></p> : <strong>None. Stops after two follow-ups.</strong>}</ReviewRow> : null}
            </> : null}
          </ReviewSection>
          <div className="lo-actions">
            <button type="button" className="lo-primary" disabled={saving || savingTargeting} onClick={() => void finishOnboarding()}>
              {saving ? "Saving…" : "Done"} <ArrowRight size={17}/>
            </button>
            <p className="ag-field-hint" style={{ margin: "2px 0 0", textAlign: "center" }}>
              Someone from our team looks it over, polishes anything that needs it, and takes care of the rest.
            </p>
            <button type="button" className="lo-link" disabled={saving} onClick={goBack}>Back</button>
          </div>
          {error && <p className="lo-save-error" role="alert">{error}</p>}
        </div>
      </> : <>
        <h1>Let&rsquo;s start with your LinkedIn</h1>
        <p className="lo-sub">We send everything from your own account, at a safe pace. Then you tell us who to reach.</p>
        <div className="lo-main">
          <div className="lo-connection-panel">
            {verifiedConnections.linkedin ? <p className="lo-connection-confirmed"><span className="lo-connect-feedback-icon" aria-hidden="true"><Check size={12} strokeWidth={2}/></span> Connected{connectionNames.linkedin ? ` · ${connectionNames.linkedin}` : ""}</p> :
              <p>Connect securely. We never post for you, and you can disconnect anytime.</p>}
            <p className="lo-connection-privacy"><ShieldCheck size={15} aria-hidden="true"/> You can disconnect this account anytime.</p>
          </div>
          <div className="lo-provider-actions">
            {verifiedConnections.linkedin ?
              <button type="button" className="lo-primary" onClick={() => { setError(""); setStep(STEP.name); }}>Continue <ArrowRight size={16}/></button> :
              <button type="button" className="lo-primary" disabled={Boolean(connecting) || checkingConnections}
                onClick={() => void connectChannel("linkedin")}>
                {connecting === "linkedin" ? "Connecting…" : checkingConnections ? "Checking…" : "Connect LinkedIn"} <ArrowRight size={15}/>
              </button>}
            <button type="button" className="lo-refresh" disabled={checkingConnections || Boolean(connecting)} onClick={() => setConnectionRefresh(v => v + 1)}>Refresh connection status</button>
          </div>
          {justConnected === "linkedin" && verifiedConnections.linkedin && <div className="lo-connect-feedback" role="status" aria-live="polite">
            <span className="lo-connect-feedback-icon" aria-hidden="true"><Check size={12} strokeWidth={2}/></span> LinkedIn connected successfully
          </div>}
          {error && <p className="lo-save-error lo-connection-error" role="alert">{error}</p>}
        </div>
      </>}
    </section></div>
    <div className="lo-bottom-progress">
      <div className="lo-track" role="progressbar" aria-valuenow={step+1} aria-valuemin={1} aria-valuemax={LAST_PAGE + 1} aria-label="Onboarding progress">
        {Array.from({ length: LAST_PAGE + 1 }, (_, index) => <button type="button" key={index}
          aria-label={`Step ${index + 1}${index < step ? ", go back" : ""}`}
          aria-current={index === step && !done ? "step" : undefined}
          disabled={Boolean(connecting) || index >= step}
          onClick={() => {setPending(null);setDone(false);setStep(index as Page)}}
          className={`lo-dot${index === step ? " is-current" : index < step ? " is-past" : ""}`}/>)}
      </div>
    </div>
    </>}
  </main>;
} 