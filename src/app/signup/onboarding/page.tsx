"use client";

/**
 * Bantico /signup/onboarding — streamlined, Lovable-inspired UI flow.
 * Customer-owned Organisation / WorkSpace / People bootstrap, matching
 * CreateCustomerBasePanel and existing Firestore signup rules.
 */
import React, { useEffect, useRef, useState } from "react";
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
  AgUnipileIndustryPicker,
  agSizeRange,
  type AgUnipileIndustry,
} from "../../(platform)/admin/experiments/NewExperimentModal";
import { ArrowRight, Check, ChevronRight, Plus, ShieldCheck, X } from "lucide-react";

type Goal = "outreach" | "signals";
type Channel = "linkedin" | "reddit" | "x";
type CompanySize = "solo" | "2-9" | "10-99" | "100-999" | "1000+";
// Same steps as creating a LinkedIn campaign on the Agents page (EditAgentModal),
// then a review of everything, then connect LinkedIn.
// No website step: campaigns don't depend on it, and the analysis costs credits.
type Page = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
const STEP = { name: 0, people: 1, companies: 2, signals: 3, request: 4, messages: 5, review: 6, connect: 7 } as const;
const LAST_PAGE = STEP.connect;
// Bumped when the steps change, so an old saved draft doesn't open on the wrong page.
const DRAFT_VERSION = 2;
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
const OFF_TARGET_DEFAULT = "Thanks for connecting, {{firstName}}. Good to have you in my network, hope the week is going well.";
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

type PreviewPerson = { name: string; headline: string; location: string; picture: string };
/** Onboarding preview: a few real LinkedIn people for the current filters. Saves nothing. */
function LeadPreview({ orgId, wsId, titles, locationIds, industryIds }: {
  orgId: string; wsId: string; titles: string[]; locationIds: string[]; industryIds: string[];
}) {
  const key = JSON.stringify([titles, locationIds, industryIds]);
  const [loadedKey, setLoadedKey] = useState("");
  const [people, setPeople] = useState<PreviewPerson[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState("");
  const load = React.useCallback(async () => {
    if (!orgId || !wsId || !titles.length) return;
    setBusy(true); setWhy("");
    try {
      const r = await httpsCallable<Record<string, unknown>, { people?: PreviewPerson[]; total?: number | null }>(
        getFunctions(db.app, "europe-west3"), "discoverLinkedInLeads", { timeout: 60000 },
      )({ organisationId: orgId, workspaceId: wsId, operation: "preview_people", titles, locationIds, industryIds });
      setPeople((r.data?.people || []).filter(p => !/^linkedin (member|mitglied)$/i.test(p.name.trim())).slice(0, 5));
      setTotal(typeof r.data?.total === "number" ? r.data.total : null);
      setLoadedKey(key);
    } catch (err) {
      const code = String((err as { code?: string })?.code || "").replace("functions/", "");
      setWhy(code === "resource-exhausted" ? "Preview limit reached. Continue and your leads appear on the dashboard."
        : "Couldn't load a preview right now. You can still continue.");
      setLoadedKey(key);
    } finally { setBusy(false); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, wsId, key]);
  // Load once when the step opens; after that only on "Update preview".
  const first = useRef(true);
  useEffect(() => { if (first.current && orgId && wsId && titles.length) { first.current = false; void load(); } }, [orgId, wsId, titles.length, load]);
  if (!titles.length) return null;
  const stale = loadedKey !== "" && loadedKey !== key;
  return (
    <section className="lo-form-card lo-preview" aria-live="polite">
      <div className="lo-preview-head">
        <div>
          <span className="ag-field-label">Who you&rsquo;ll reach</span>
          <p className="ag-field-hint" style={{ margin: "2px 0 0" }}>
            {total ? `About ${total.toLocaleString("en-US")} people on LinkedIn match. A few of them:` : "A few people on LinkedIn who match your filters."}
          </p>
        </div>
        {(stale || why) && !busy ? <button type="button" className="lo-f-toggle" onClick={() => void load()}>Update preview</button> : null}
      </div>
      {busy ? <p className="ag-field-hint" style={{ margin: 0 }}>Searching LinkedIn…</p>
        : why ? <p className="ag-field-hint" style={{ margin: 0 }}>{why}</p>
        : !people.length && loadedKey ? <p className="ag-field-hint" style={{ margin: 0 }}>No matches. Try fewer filters.</p>
        : <ul className="lo-preview-list">
            {people.map((p, i) => (
              <li key={`${p.name}-${i}`}>
                {p.picture ? <img src={p.picture} alt="" width={32} height={32} /> : <span className="lo-preview-avatar">{p.name.charAt(0)}</span>}
                <div style={{ minWidth: 0 }}>
                  <b>{p.name}</b>
                  <small>{[p.headline, p.location].filter(Boolean).join(" · ")}</small>
                </div>
              </li>
            ))}
          </ul>}
    </section>
  );
}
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

function AgBuyingSignalsField({ value, onChange }: { value: AgBuyingSignals; onChange: (next: AgBuyingSignals) => void }) {
  const [rolesText, setRolesText] = useState(value.hiringRoles.join(", "));
  const [keywordsText, setKeywordsText] = useState(value.keywords.join(", "));
  const toggle = (key: string) => onChange({ ...value,
    types: value.types.includes(key) ? value.types.filter((t) => t !== key) : [...value.types, key] });
  const on = value.types.length > 0;
  return (
    <div className="ag-field">
      <span className="ag-field-label">Buying signals (optional)</span>
      <span className="ag-field-hint">We look for recent public news about each company, like a new location or a job opening. Only news with a source counts.</span>
      <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
        {AG_SIGNAL_TYPES.map(([key, label]) => {
          const picked = value.types.includes(key);
          return <button key={key} type="button" aria-pressed={picked} className={`ag-chip-tag${picked ? " is-on" : ""}`}
            style={picked ? AG_CHIP_ON : AG_CHIP_OFF} onClick={() => toggle(key)}>{label}</button>;
        })}
      </div>
      {value.types.includes("hiring") ? (
        <div style={{ marginTop: 12 }}>
          <label className="ag-field-label" htmlFor="ag-signal-roles">Hiring for</label>
          <input id="ag-signal-roles" className="ag-input" value={rolesText} placeholder="e.g. SDR, Sales manager (empty = any role)"
            onChange={(e) => { setRolesText(e.target.value); onChange({ ...value, hiringRoles: agSplitList(e.target.value) }); }} />
        </div>
      ) : null}
      {value.types.includes("keywords") ? (
        <div style={{ marginTop: 12 }}>
          <label className="ag-field-label" htmlFor="ag-signal-keywords">News about</label>
          <input id="ag-signal-keywords" className="ag-input" value={keywordsText} placeholder="e.g. new warehouse, franchise, new menu"
            onChange={(e) => { setKeywordsText(e.target.value); onChange({ ...value, keywords: agSplitList(e.target.value) }); }} />
        </div>
      ) : null}
      {on ? (
        <>
          <span className="ag-field-label" style={{ marginTop: 12 }}>How recent</span>
          <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
            {[3, 6, 12].map((m) => {
              const picked = value.lookbackMonths === m;
              return <button key={m} type="button" aria-pressed={picked} className={`ag-chip-tag${picked ? " is-on" : ""}`}
                style={picked ? AG_CHIP_ON : AG_CHIP_OFF} onClick={() => onChange({ ...value, lookbackMonths: m })}>Last {m} months</button>;
            })}
          </div>
          <span className="ag-field-label" style={{ marginTop: 12 }}>People without a signal</span>
          <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
            {([["prioritise", "Contact them after"], ["required", "Don't contact them"]] as Array<[AgBuyingSignals["mode"], string]>).map(([key, label]) => {
              const picked = value.mode === key;
              return <button key={key} type="button" aria-pressed={picked} className={`ag-chip-tag${picked ? " is-on" : ""}`}
                style={picked ? AG_CHIP_ON : AG_CHIP_OFF} onClick={() => onChange({ ...value, mode: key })}>{label}</button>;
            })}
          </div>
          <span className="ag-field-hint" style={{ marginTop: 6 }}>
            {value.mode === "required"
              ? "Only people whose company has a recent signal get a request. Fewer requests, but every one has a reason."
              : "People with a signal are contacted first, everyone else after. Use {{signal}} in the first message to mention the news."}
          </span>
        </>
      ) : null}
    </div>
  );
}

const TEAM_RULES: Array<[string, string]> = [["", "Don't check"], ["flag", "Ask me first"], ["exclude", "Skip them"]];
const SEARCH_MODES: Array<[string, string]> = [["", "Automatic"], ["people_first", "By job title"], ["company_first", "Companies first"]];
const SALES_NAV_MODES: Array<[string, string]> = [["", "Use if available"], ["off", "Don't use"]];
const labelOf = (options: Array<[string, string]>, key: string) => options.find(([k]) => k === key)?.[1] || options[0][1];
const dayText = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

/* Days input with the same "valid" flash as the other fields. */
function DelayField({ id, label, value, after, onChange }: {
  id: string; label: string; value: number; after: string; onChange: (v: number) => void;
}) {
  const [flash, setFlash] = useState(0);
  return (
    <div className="ag-field">
      <label className="ag-field-label" htmlFor={id}>{label}</label>
      <div className="ag-delay-row">
        <AgFieldControl flash={flash}><input id={id} className="ag-input ag-delay-input" type="number" min={1} max={30} value={value}
          onChange={(e) => onChange(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
          onBlur={() => setFlash((f) => f + 1)} /></AgFieldControl>
        <span>{after}</span>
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
  kind: "job_title" | "location"; label: string; placeholder: string;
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
      httpsCallable<{ organisationId: string; workspaceId: string; parameterType: string; keywords: string }, { industries?: AgParam[] }>(
        getFunctions(db.app, "europe-west3"), "listUnipileLinkedInSearchParameters", { timeout: 22000 })({ organisationId: orgId, workspaceId: wsId, parameterType: kind, keywords: q })
        .then((r) => {
          if (cancelled) return;
          const seen = new Set<string>();
          const list = (r.data?.industries || []).filter((o) => {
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
      <span className="ag-field-label">{label}</span>
      <div style={{ position: "relative" }} ref={anchorRef}>
        <AgFieldControl flash={flash}>
          <input className="ag-input" value={query} placeholder={placeholder} aria-label={label} autoComplete="off"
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
            {state === "error" ? <div style={{ padding: "8px 12px", fontSize: 14, color: "#cb2a2f" }}>Couldn&rsquo;t load LinkedIn {kind === "job_title" ? "job titles" : "locations"}. Check the LinkedIn connection.</div> : null}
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
            <span key={`${v.id}-${v.name}`} className="ag-chip-tag" title={v.id ? undefined : "Typed by hand, not a LinkedIn entry. Remove it and pick from the list."}
              style={v.id ? undefined : { boxShadow: "inset 0 0 0 1px #f0b4b4" }}>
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
/* ---- Same page look as signup/login: white, Sunset stripes on the bottom edge ---- */
.lo-page {--lo-bg:#fff;--lo-rain-h:63px;background:#fff}
.lo-frame {padding-bottom:calc(100px + var(--lo-rain-h))}
.lo-bottom-progress {bottom:calc(30px + var(--lo-rain-h))}
.lo-rain {position:absolute;z-index:1;left:0;right:0;bottom:0;height:var(--lo-rain-h);display:flex;flex-direction:column;pointer-events:none}
.lo-rain span {display:block;flex:1;transform-origin:left center;animation:lo-rain-in .9s cubic-bezier(.22,1,.36,1) both}
@keyframes lo-rain-in {from{transform:scaleX(0)}to{transform:scaleX(1)}}
@media (max-width:600px) {.lo-page{--lo-rain-h:49px}.lo-frame{padding-bottom:calc(88px + var(--lo-rain-h))}.lo-bottom-progress{bottom:calc(25px + var(--lo-rain-h))}}
@media (prefers-reduced-motion:reduce){.lo-rain span{animation:none}}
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

// Bantico "Sunset" stripes along the bottom edge, same as signup and login.
const SUNSET = ["#5b2140", "#C9B6F5", "#F49AC1", "#FF6F61", "#FF8A5B", "#FFB35C", "#FFD36E"];
function SunsetStripes() {
  return (
    <div className="lo-rain" aria-hidden="true">
      {SUNSET.map((color, i) => <span key={color} style={{ background: color, animationDelay: `${i * 70 + 150}ms` }} />)}
    </div>
  );
}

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
  const [messages, setMessages] = useState<Messages>(EMPTY_MESSAGES);
  const [liParams, setLiParams] = useState<{ titles: AgParam[]; locations: AgParam[] }>({ titles: [], locations: [] });
  // Same fields as the agent page's edit form ("Their companies" step).
  const [industries, setIndustries] = useState<AgUnipileIndustry[]>([]);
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
          if (Array.isArray(c.industries)) setIndustries((c.industries as AgUnipileIndustry[]).filter(x => x && typeof x.id === "string" && typeof x.name === "string"));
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
    if (!user || !draftLoaded || step !== LAST_PAGE) return;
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

  const goBack = () => { if (saving || connecting) return; setError(""); setStep(s => Math.max(0, s - 1) as Page); };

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
      sessionStorage.setItem(`bantico.onboarding.draft.${user.uid}`, JSON.stringify(draftData(LAST_PAGE, requestedChannels)));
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
      targetIndustryIds: industries.map(i => i.id),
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
      discoveryMode: searchMode,
      salesNavigatorMode: salesNavMode,
    };
  }

  function messagesPayload() {
    const withNote = Boolean(messages.connectionNote.trim());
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
      firstMessageDelayMinutes: Math.max(0, Math.min(1440, Math.round(Number(messages.firstMessageDelayMinutes) || 0))),
      checkTargeting: messages.checkTargeting,
      offTarget: messages.offTarget.trim().slice(0, 600),
      noReply, delayDays: days(messages.delayDays, 3),
      noReply2, delayDays2: days(messages.delayDays2, 7),
      noReply3, delayDays3: days(messages.delayDays3, 14),
    };
  }

  /** Each step is saved on the workspace right away, so a closed tab loses nothing. */
  async function saveStepAndContinue(next: Page) {
    if (!user || savingRef.current) return;
    if (step === STEP.name && !campaignName.trim()) {
      setError("Give this campaign a name.");
      return;
    }
    if (step === STEP.people && !targeting.titles.length) {
      setError("Add at least one job title, so we know who to reach.");
      return;
    }
    if (step === STEP.people && [...liParams.titles, ...liParams.locations].some(x => !x.id)) {
      setError("Some entries (red outline) were typed by hand. Remove them and pick the matching entry from the LinkedIn list.");
      return;
    }
    if (step === STEP.messages && messages.autoMessages && messages.afterConnectionAccepted.trim().length < 10) {
      setError("Add the first message your LinkedIn outreach sends after someone connects.");
      return;
    }
    if (step === STEP.messages && messages.autoMessages && /:\s*$/.test(messages.afterConnectionAccepted)) {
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
        customerOnboarding: { targeting: targetingPayload(), messages: messagesPayload(), stripeSessionId: readStripeSessionId() },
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
  const stepActions = ({ first = false, label = "Continue" }: { first?: boolean; label?: string }) => (
    <>
      <div className="lo-actions">
        <button type="button" className="lo-primary" disabled={savingTargeting} aria-busy={savingTargeting}
          onClick={() => void saveStepAndContinue((backToReview && step < STEP.review ? STEP.review : step + 1) as Page)}>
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
      setShowPlan(true);
    } catch (cause) {
      console.error("Onboarding customer-base creation failed:", cause);
      setError(errorForCustomer(cause));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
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
  // Back from LinkedIn with a verified connection: finish right away and open the dashboard.
  const autoFinishedRef = useRef(false);
  useEffect(() => {
    if (autoFinishedRef.current || done || saving || showPlan) return;
    if (step !== LAST_PAGE || justConnected !== "linkedin" || !verifiedConnections.linkedin) return;
    autoFinishedRef.current = true;
    void finishOnboarding();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, justConnected, verifiedConnections.linkedin, done, saving, showPlan]);
  return <main className="lo-page">
    <style dangerouslySetInnerHTML={{__html:STYLES}} />
    {/* Same field styles as the agent page's edit form. */}
    <style dangerouslySetInnerHTML={{__html:AG_MODAL_CSS}} />
    <SunsetStripes />
    {(!user || !draftLoaded || saving || done) ? (
      <div className="lo-exit-screen" aria-label="Opening Bantico" role="status">
        <img src="/Bantico_logo.svg" alt="Bantico" width={70} height={70} />
      </div>
    ) : showPlan ? (
      <div className="lo-frame"><section className="lo-content" aria-label="Your plan">
        <div className="lo-hero-logo" aria-hidden="true"><img src="/Bantico_logo.svg" alt="" /></div>
        <h1>Try Bantico free for 7 days</h1>
        <p className="lo-sub">100 free connection requests. No card needed.</p>
        <div className="lo-main">
          <section className="lo-form-card lo-plan">
            <div className="lo-plan-price"><b>$0</b><span>for 7 days, then $49/month</span></div>
            <ul className="lo-plan-list">
              <li><Check size={14} strokeWidth={2} />Connection requests, messages and follow-ups</li>
              <li><Check size={14} strokeWidth={2} />Every reply in one inbox</li>
              <li><Check size={14} strokeWidth={2} />Cancel anytime</li>
            </ul>
          </section>
          <button type="button" className="lo-primary" style={{ marginTop: 16 }} onClick={() => setDone(true)}>Start free trial <ArrowRight size={16}/></button>
          <p className="lo-plan-note">If you don&rsquo;t subscribe after 7 days, we pause your outreach and disconnect your LinkedIn. Your setup stays saved.</p>
        </div>
      </section></div>
    ) : <>
    <div className="lo-frame"><section className={`lo-content${step < STEP.connect ? " lo-content-wide lo-content-target" : ""}`} key={`${step}-${done}`} aria-label="Bantico onboarding">
      <div className="lo-hero-logo" aria-hidden="true"><img src="/Bantico_logo.svg" alt="" /></div>
      {step === STEP.name ? <>
        <h1>Your LinkedIn campaign</h1>
        <p className="lo-sub">Name and notes. You set up who to reach and what to send next.</p>
        <div className="lo-main lo-target">
          <section className="lo-form-card ag-form">
            <div className="ag-field">
              <label className="ag-field-label" htmlFor="lo-name">Name<span className="ag-req">*</span></label>
              <AgFieldControl flash={flash.name || 0}><input id="lo-name" className="ag-input" value={campaignName} maxLength={60}
                onChange={(e) => { setCampaignName(e.target.value); setError(""); }}
                onBlur={() => campaignName.trim() && bump("name")} /></AgFieldControl>
            </div>
            <div className="ag-field">
              <label className="ag-field-label" htmlFor="lo-desc">Additional instructions (optional)</label>
              <AgFieldControl flash={flash.desc || 0}><textarea id="lo-desc" className="ag-input" rows={4} value={instructions} maxLength={1200}
                placeholder="e.g. US B2B companies up to 1,000 employees, no legal team. Not pharma or banking."
                onChange={(e) => setInstructions(e.target.value)}
                onBlur={() => instructions.trim() && bump("desc")} /></AgFieldControl>
              <p className="ag-field-hint" style={{ margin: 0 }}>Everyone we find is checked against this before they get a request.</p>
            </div>
          </section>
          {stepActions({ first: true })}
        </div>
      </> : step === STEP.people ? <>
        <h1>Who do you want to reach?</h1>
        <p className="lo-sub">Job title, type of company and where they are. Pick each one from LinkedIn&rsquo;s list.</p>
        <div className="lo-main lo-target">
          <section className="lo-form-card ag-form">
            <EditParamPicker kind="job_title" label="Job titles" placeholder="Search LinkedIn job titles, e.g. Founder"
              orgId={workspaceIds?.organisationId || ""} wsId={workspaceIds?.workspaceId || ""}
              values={liParams.titles} onChange={setLiList("titles")} />
            <div className="ag-field">
              <span className="ag-field-label">Industry</span>
              <span className="ag-field-hint">What kind of company they work at, e.g. Real Estate. Leave empty for any industry.</span>
              <AgUnipileIndustryPicker orgId={workspaceIds?.organisationId || ""} wsId={workspaceIds?.workspaceId || ""}
                industries={industries} onChange={setIndustries} />
            </div>
            <EditParamPicker kind="location" label="Locations" placeholder="Search LinkedIn locations, e.g. United States"
              orgId={workspaceIds?.organisationId || ""} wsId={workspaceIds?.workspaceId || ""}
              values={liParams.locations} onChange={setLiList("locations")} />
          </section>
          {stepActions({})}
        </div>
      </> : step === STEP.companies ? <>
        <h1>How big are the companies?</h1>
        <p className="lo-sub">Company size. Everything else is optional.</p>
        <div className="lo-main lo-target">
          <section className="lo-form-card ag-form">
            <div className="ag-field">
              <span className="ag-field-label">Company size</span>
              <span className="ag-field-hint">Leave empty for any size.</span>
              <div className="ag-chips-wrap" style={{ marginTop: 4 }}>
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
            </div>
            <AgMoreOptions open={moreOpen} onToggle={() => setMoreOpen(v => !v)}
              hint="Companies to skip, where their team is, and how we search. The defaults work for most campaigns.">
              <EditListField label="Skip companies that employ" values={targeting.excludeCompaniesWithStaffTitles}
                onChange={setList("excludeCompaniesWithStaffTitles")} placeholder="Or type a title, e.g. General Counsel" presets={AG_SKIP_EMPLOY_PRESETS} />
              <p className="ag-help">We search each company&rsquo;s people on LinkedIn for these titles and skip companies where we find one.</p>
              <EditListField label="Skip companies that sell" values={skipSells} onChange={setSkipSells}
                placeholder="Or type what they sell, e.g. Sales engagement" presets={AG_SKIP_SELL_PRESETS} />
              <p className="ag-help">We skip companies whose LinkedIn page or description says they offer this.</p>
              <div className="ag-field">
                <span className="ag-field-label">Most of the team outside the target country</span>
                <span className="ag-field-hint">Checks where the company&apos;s people on LinkedIn are, e.g. a San Francisco founder with the team in India.</span>
                <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
                  {TEAM_RULES.map(([key, label]) => {
                    const on = teamRule === key;
                    return <button key={key || "off"} type="button" aria-pressed={on} className={`ag-chip-tag${on ? " is-on" : ""}`}
                      style={on ? AG_CHIP_ON : AG_CHIP_OFF} onClick={() => setTeamRule(key)}>{label}</button>;
                  })}
                </div>
              </div>
              <div className="ag-field">
                <span className="ag-field-label">How we search</span>
                <span className="ag-field-hint">
                  {searchMode === "people_first"
                    ? "People with these job titles in these locations, at any company. Best when the right companies are hard to name, e.g. franchises."
                    : searchMode === "company_first"
                      ? "We find matching companies first, then look for people with these titles inside them."
                      : "We pick: companies first when a size or skip filter is set, otherwise by job title."}
                </span>
                <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
                  {SEARCH_MODES.map(([key, label]) => {
                    const on = searchMode === key;
                    return <button key={key || "auto"} type="button" aria-pressed={on} className={`ag-chip-tag${on ? " is-on" : ""}`}
                      style={on ? AG_CHIP_ON : AG_CHIP_OFF} onClick={() => setSearchMode(key)}>{label}</button>;
                  })}
                </div>
              </div>
              <div className="ag-field">
                <span className="ag-field-label">Sales Navigator</span>
                <span className="ag-field-hint">Sales Navigator filters by where a company is headquartered. Turn it off to search by where the people are.</span>
                <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
                  {SALES_NAV_MODES.map(([key, label]) => {
                    const on = salesNavMode === key;
                    return <button key={key || "auto"} type="button" aria-pressed={on} className={`ag-chip-tag${on ? " is-on" : ""}`}
                      style={on ? AG_CHIP_ON : AG_CHIP_OFF} onClick={() => setSalesNavMode(key)}>{label}</button>;
                  })}
                </div>
              </div>
            </AgMoreOptions>
          </section>
          {stepActions({})}
        </div>
      </> : step === STEP.signals ? <>
        <h1>When should we reach out?</h1>
        <p className="lo-sub">Optional. Put companies with recent news first, e.g. a new location.</p>
        <div className="lo-main lo-target">
          <section className="lo-form-card ag-form">
            <AgBuyingSignalsField value={buyingSignals} onChange={setBuyingSignals} />
          </section>
          {stepActions({})}
        </div>
      </> : step === STEP.request ? <>
        <h1>Connection request</h1>
        <p className="lo-sub">The note on the connection request.</p>
        <div className="lo-main lo-target">
          <section className="lo-form-card ag-form">
            <div className="ag-field">
              <label className="ag-field-label" htmlFor="lo-note">Connection request note (optional)</label>
              <AgFieldControl flash={flash.note || 0}><textarea id="lo-note" className="ag-input ag-textarea ag-message-textarea" rows={2} maxLength={NOTE_MAX}
                value={messages.connectionNote} onChange={(e) => setMessage("connectionNote", e.target.value.slice(0, NOTE_MAX))}
                onBlur={() => messages.connectionNote.trim() && bump("note")}
                placeholder={"Hi {{firstName}}, would love to connect."} /></AgFieldControl>
              <span style={{ alignSelf: "flex-end", fontSize: 12, color: messages.connectionNote.length >= NOTE_MAX ? "#bc452d" : "#1a7f4b" }}>
                {messages.connectionNote.length}/{NOTE_MAX} · leave empty to send blank requests
              </span>
            </div>
            <div className="ag-variable-row"><span>Variables</span><code>{"{{firstName}}"}</code><code>{"{{companyName}}"}</code></div>
          </section>
          {stepActions({})}
        </div>
      </> : step === STEP.messages ? <>
        <h1>Messages</h1>
        <p className="lo-sub">What gets sent after they connect, and the follow-ups if they don&rsquo;t reply.</p>
        <div className="lo-main lo-target">
          <section className="lo-form-card ag-form">
            <div className="lo-switch-row">
              <div>
                <span className="ag-field-label">Send messages automatically</span>
                <p className="ag-field-hint" style={{ margin: "2px 0 0" }}>
                  {messages.autoMessages ? "We send your first message when someone accepts, and follow up if they don’t reply."
                    : "No automatic messages. You get notified when someone accepts your request, so you can message them yourself."}
                </p>
              </div>
              <button type="button" role="switch" aria-checked={messages.autoMessages} aria-label="Send messages automatically"
                className={`lo-switch${messages.autoMessages ? " is-on" : ""}`} onClick={() => setMessage("autoMessages", !messages.autoMessages)}><span /></button>
            </div>
            {messages.autoMessages ? <>
            <div className="ag-field">
              <label className="ag-field-label" htmlFor="lo-acc">First message after they connect<span className="ag-req">*</span></label>
              <AgFieldControl flash={flash.acc || 0}><textarea id="lo-acc" className="ag-input ag-textarea ag-message-textarea" rows={4} value={messages.afterConnectionAccepted}
                onChange={(e) => setMessage("afterConnectionAccepted", e.target.value)}
                onBlur={() => messages.afterConnectionAccepted.trim() && bump("acc")}
                placeholder={"Hi {{firstName}}, thanks for connecting!"} /></AgFieldControl>
              <span className="ag-field-hint">Add <code>{"{{signal}}"}</code> to open with recent news about their company (left out when there is none).</span>
            </div>
            <div className="ag-field">
              <label className="ag-field-label" htmlFor="lo-firstdelay">First message delay</label>
              <div className="ag-delay-row">
                <AgFieldControl flash={flash.firstDelay || 0}><input id="lo-firstdelay" className="ag-input ag-delay-input" type="number" min={0} max={1440} value={messages.firstMessageDelayMinutes}
                  onChange={(e) => setMessage("firstMessageDelayMinutes", Math.max(0, Math.min(1440, Math.round(Number(e.target.value) || 0))))}
                  onBlur={() => bump("firstDelay")} /></AgFieldControl>
                <span>minutes after they accept (0 = right away)</span>
              </div>
            </div>
            <div className="ag-field">
              <div className="lo-switch-row">
                <div>
                  <span className="ag-field-label">Check fit before the first message</span>
                  <p className="ag-field-hint" style={{ margin: "2px 0 0" }}>If someone who accepts clearly isn&rsquo;t who this campaign is for (wrong role or industry, or a seller instead of a buyer), they get a short thank-you instead of your pitch, and no follow-ups.</p>
                </div>
                <button type="button" role="switch" aria-checked={messages.checkTargeting} aria-label="Check fit before the first message"
                  className={`lo-switch${messages.checkTargeting ? " is-on" : ""}`} onClick={() => setMessage("checkTargeting", !messages.checkTargeting)}><span /></button>
              </div>
              {messages.checkTargeting ? (
                <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
                  <label className="ag-field-label" htmlFor="lo-offtarget">Note for people who don&rsquo;t fit</label>
                  <AgFieldControl flash={flash.off || 0}><textarea id="lo-offtarget" className="ag-input ag-textarea ag-message-textarea" rows={2} maxLength={600}
                    value={messages.offTarget} onChange={(e) => setMessage("offTarget", e.target.value)}
                    onBlur={() => messages.offTarget.trim() && bump("off")} placeholder={OFF_TARGET_DEFAULT} /></AgFieldControl>
                  <span className="ag-field-hint">Leave empty to use: &ldquo;{OFF_TARGET_DEFAULT}&rdquo;</span>
                </div>
              ) : null}
            </div>
            <div className="ag-field">
              <label className="ag-field-label" htmlFor="lo-nr">Follow up if they don&rsquo;t reply</label>
              <AgFieldControl flash={flash.nr || 0}><textarea id="lo-nr" className="ag-input ag-textarea ag-message-textarea" rows={3} value={messages.noReply}
                onChange={(e) => setMessage("noReply", e.target.value)}
                onBlur={() => messages.noReply.trim() && bump("nr")}
                placeholder={"Hi {{firstName}}, just following up on my last message."} /></AgFieldControl>
            </div>
            <DelayField id="lo-delay" label="Follow-up delay" value={messages.delayDays} after="days after the previous message"
              onChange={(v) => setMessage("delayDays", v)} />
            {messages.noReply.trim() ? <>
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="lo-nr2">Second follow-up (optional)</label>
                <span className="ag-field-hint">Sent only if they still haven&rsquo;t replied after the first follow-up. Leave empty to stop after one follow-up.</span>
                <AgFieldControl flash={flash.nr2 || 0}><textarea id="lo-nr2" className="ag-input ag-textarea ag-message-textarea" rows={3} value={messages.noReply2}
                  onChange={(e) => setMessage("noReply2", e.target.value)}
                  onBlur={() => messages.noReply2.trim() && bump("nr2")}
                  placeholder={"Hi {{firstName}}, should I check back later, or is this not a priority right now?"} /></AgFieldControl>
              </div>
              {messages.noReply2.trim() ? <>
                <DelayField id="lo-delay2" label="Second follow-up delay" value={messages.delayDays2} after="days after the first follow-up"
                  onChange={(v) => setMessage("delayDays2", v)} />
                <div className="ag-field">
                  <label className="ag-field-label" htmlFor="lo-nr3">Third follow-up (optional, last one)</label>
                  <span className="ag-field-hint">Sent only if they still haven&rsquo;t replied after the second follow-up. After this we stop. Leave empty to stop after two.</span>
                  <AgFieldControl flash={flash.nr3 || 0}><textarea id="lo-nr3" className="ag-input ag-textarea ag-message-textarea" rows={3} value={messages.noReply3}
                    onChange={(e) => setMessage("noReply3", e.target.value)}
                    onBlur={() => messages.noReply3.trim() && bump("nr3")}
                    placeholder={"Hi {{firstName}}, I’ll leave it here for now. If anything changes, feel free to reach out."} /></AgFieldControl>
                </div>
                {messages.noReply3.trim() ? (
                  <DelayField id="lo-delay3" label="Third follow-up delay" value={messages.delayDays3} after="days after the second follow-up"
                    onChange={(v) => setMessage("delayDays3", v)} />
                ) : null}
              </> : null}
            </> : null}
            <div className="ag-variable-row"><span>Variables</span><code>{"{{firstName}}"}</code><code>{"{{companyName}}"}</code><code>{"{{signal}}"}</code></div>
            </> : null}
          </section>
          {stepActions({})}
        </div>
      </> : step === STEP.review ? <>
        <h1>Check your campaign</h1>
        <p className="lo-sub">Everything you picked, in one place. Edit anything before we start.</p>
        <div className="lo-main lo-target lo-review">
          <ReviewSection title="Campaign" onEdit={() => editStep(STEP.name)}>
            <ReviewRow label="Name"><strong>{campaignName.trim() || DEFAULT_CAMPAIGN_NAME}</strong></ReviewRow>
            <ReviewRow label="Additional instructions">{instructions.trim() ? <p className="lo-rv-msg">{instructions.trim()}</p> : <strong>None</strong>}</ReviewRow>
          </ReviewSection>
          <ReviewSection title="Who you reach" onEdit={() => editStep(STEP.people)}>
            <ReviewRow label="Job titles"><ReviewList values={liParams.titles.map(t => t.name)} /></ReviewRow>
            <ReviewRow label="Industry"><ReviewList values={industries.map(i => i.name)} empty="Any industry" /></ReviewRow>
            <ReviewRow label="Locations"><ReviewList values={liParams.locations.map(l => l.name)} empty="Anywhere" /></ReviewRow>
          </ReviewSection>
          <ReviewSection title="Companies" onEdit={() => editStep(STEP.companies)}>
            <ReviewRow label="Company size"><ReviewList values={AG_COMPANY_SIZES.filter(sz => targeting.companySizes.includes(sz.key)).map(sz => sz.label)} empty="Any size" /></ReviewRow>
            <ReviewRow label="Skip companies that employ"><ReviewList values={targeting.excludeCompaniesWithStaffTitles} empty="None" /></ReviewRow>
            <ReviewRow label="Skip companies that sell"><ReviewList values={skipSells} empty="None" /></ReviewRow>
            <ReviewRow label="Team outside the target country"><strong>{labelOf(TEAM_RULES, teamRule)}</strong></ReviewRow>
            <ReviewRow label="How we search"><strong>{labelOf(SEARCH_MODES, searchMode)}</strong></ReviewRow>
            <ReviewRow label="Sales Navigator"><strong>{labelOf(SALES_NAV_MODES, salesNavMode)}</strong></ReviewRow>
          </ReviewSection>
          <ReviewSection title="When we reach out" onEdit={() => editStep(STEP.signals)}>
            <ReviewRow label="Buying signals"><ReviewList values={AG_SIGNAL_TYPES.filter(([k]) => buyingSignals.types.includes(k)).map(([, label]) => label)} empty="Not used" /></ReviewRow>
            {buyingSignals.types.includes("hiring") ? <ReviewRow label="Hiring for"><ReviewList values={buyingSignals.hiringRoles} empty="Any role" /></ReviewRow> : null}
            {buyingSignals.types.includes("keywords") ? <ReviewRow label="News about"><ReviewList values={buyingSignals.keywords} /></ReviewRow> : null}
            {buyingSignals.types.length ? <>
              <ReviewRow label="How recent"><strong>Last {buyingSignals.lookbackMonths} months</strong></ReviewRow>
              <ReviewRow label="People without a signal"><strong>{buyingSignals.mode === "required" ? "Don't contact them" : "Contact them after"}</strong></ReviewRow>
            </> : null}
          </ReviewSection>
          <ReviewSection title="Connection request" onEdit={() => editStep(STEP.request)}>
            <ReviewRow label="Note">{messages.connectionNote.trim() ? <p className="lo-rv-msg">{messages.connectionNote.trim()}</p> : <strong>No note. Requests go out blank.</strong>}</ReviewRow>
          </ReviewSection>
          <ReviewSection title="Messages" onEdit={() => editStep(STEP.messages)}>
            <ReviewRow label="Automatic messages"><strong>{messages.autoMessages ? "On" : "Off. You get notified when someone accepts."}</strong></ReviewRow>
            {messages.autoMessages ? <>
              <ReviewRow label="First message"><p className="lo-rv-msg">{messages.afterConnectionAccepted.trim()}</p></ReviewRow>
              <ReviewRow label="Wait before first message"><strong>{messages.firstMessageDelayMinutes ? `${messages.firstMessageDelayMinutes} min after they accept` : "Sent right away"}</strong></ReviewRow>
              <ReviewRow label="Check fit first"><strong>{messages.checkTargeting ? "On" : "Off"}</strong></ReviewRow>
              {messages.checkTargeting ? <ReviewRow label="Note for people who don’t fit"><p className="lo-rv-msg">{messages.offTarget.trim() || OFF_TARGET_DEFAULT}</p></ReviewRow> : null}
              <ReviewRow label="Follow-up">{messages.noReply.trim() ? <p className="lo-rv-msg">{messages.noReply.trim()}<em>{dayText(messages.delayDays)} after the previous message</em></p> : <strong>None</strong>}</ReviewRow>
              {messages.noReply.trim() ? <ReviewRow label="Second follow-up">{messages.noReply2.trim() ? <p className="lo-rv-msg">{messages.noReply2.trim()}<em>{dayText(messages.delayDays2)} after the first follow-up</em></p> : <strong>None. Stops after one follow-up.</strong>}</ReviewRow> : null}
              {messages.noReply.trim() && messages.noReply2.trim() ? <ReviewRow label="Third follow-up">{messages.noReply3.trim() ? <p className="lo-rv-msg">{messages.noReply3.trim()}<em>{dayText(messages.delayDays3)} after the second follow-up</em></p> : <strong>None. Stops after two follow-ups.</strong>}</ReviewRow> : null}
            </> : null}
          </ReviewSection>
          {stepActions({ label: "Looks good" })}
        </div>
      </> : <>
        <h1>Connect LinkedIn</h1>
        <p className="lo-sub">Outreach goes out from your own LinkedIn account, at a safe daily pace.</p>
        <div className="lo-main">
          <LeadPreview orgId={workspaceIds?.organisationId || ""} wsId={workspaceIds?.workspaceId || ""}
            titles={liParams.titles.map(t => t.name)} locationIds={liParams.locations.map(l => l.id).filter(Boolean)}
            industryIds={industries.map(i => i.id)} />
          <div className="lo-connection-panel">
            {verifiedConnections.linkedin ? <p className="lo-connection-confirmed"><span className="lo-connect-feedback-icon" aria-hidden="true"><Check size={12} strokeWidth={2}/></span> Connected{connectionNames.linkedin ? ` · ${connectionNames.linkedin}` : ""}</p> :
              <p>Connect securely. We never post for you, and you can disconnect anytime.</p>}
            <p className="lo-connection-privacy"><ShieldCheck size={15} aria-hidden="true"/> You can disconnect this account anytime.</p>
          </div>
          <div className="lo-provider-actions">
            {verifiedConnections.linkedin ?
              <button type="button" className="lo-primary" disabled={saving} onClick={() => void finishOnboarding()}>Continue <ArrowRight size={16}/></button> :
              <button type="button" className="lo-primary" disabled={Boolean(connecting) || checkingConnections}
                onClick={() => void connectChannel("linkedin")}>
                {connecting === "linkedin" ? "Connecting…" : checkingConnections ? "Checking…" : "Connect LinkedIn"} <ArrowRight size={15}/>
              </button>}
            {!verifiedConnections.linkedin && <button type="button" className="lo-channel-skip" disabled={Boolean(connecting) || saving} onClick={() => void finishOnboarding()}>I'll connect later</button>}
            <button type="button" className="lo-refresh" disabled={checkingConnections || Boolean(connecting)} onClick={() => setConnectionRefresh(v => v + 1)}>Refresh connection status</button>
            <button type="button" className="lo-link" disabled={Boolean(connecting) || saving} onClick={goBack}>Back</button>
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