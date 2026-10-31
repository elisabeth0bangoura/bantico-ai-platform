"use client";

/**
 * New experiment modal, shared by Experiments, Audiences and Messages so it
 * opens in place on each page. Same look and save path as the Agents page
 * "Create agent" modal (an Agents record of type "icp").
 */

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeftRight, Check, FlaskConical, Info, MessageSquare, Plus, Search, Users, X } from "lucide-react";
import { collection, doc, getDocs, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";

import { db } from "@/lib/firebaseClient";

type Rec = Record<string, unknown>;
const MIN_TEST_DAYS = 60;
const MAX_TEST_DAYS = 90;
const DEFAULT_TEST_DAYS = 60;
const TEST_DURATION_OPTIONS: [number, string][] = [
  [60, "60 days"],
  [75, "75 days"],
  [90, "90 days"],
];
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const list = (value: unknown) => (Array.isArray(value) ? value.map(text).filter(Boolean) : []);

/* ======================================================================== */
/* New experiment modal                                                      */
/* A copy of the Agents page "Create agent" modal (same styles, same green   */
/* valid-field flash, same save path as a Prospect Finder, type "icp").      */
/* The message is part of the experiment, so each experiment is one         */
/* audience + one message + its channels. Nothing runs until Start.          */
/* ======================================================================== */

type AgSourceKey = "linkedin" | "email";

const BRANDFETCH_KEY = "1bfwsmEH20zzEfSNTed";
const brandLogo = (domain: string) =>
  `https://cdn.brandfetch.io/domain/${domain}/fallback/lettermark/theme/dark/h/64/w/64/icon?c=${BRANDFETCH_KEY}`;

const AG_SOURCES: Array<{ key: AgSourceKey; label: string; domain: string }> = [
  { key: "linkedin", label: "LinkedIn", domain: "linkedin.com" },
  { key: "email", label: "Email", domain: "gmail.com" },
];

const AG_MODAL_STEPS = 6;

// Sending hours: when this customer's LinkedIn requests and messages may go out.
const AG_TIME_ZONES: [string, string][] = [
  ["America/New_York", "New York (ET)"], ["America/Chicago", "Chicago (CT)"],
  ["America/Denver", "Denver (MT)"], ["America/Los_Angeles", "Los Angeles (PT)"],
  ["Europe/London", "London (UK)"], ["Europe/Berlin", "Berlin (CET)"],
  ["Asia/Dubai", "Dubai (GST)"], ["Australia/Sydney", "Sydney (AET)"],
];
const AG_DAYS: [number, string][] = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [0, "Sun"]];
/**
 * White-card dropdown in the platform style (replaces the browser's native select).
 * The menu is rendered in a portal with fixed position, so it can overflow the modal.
 */
function AgSelect<T extends string | number>({ value, options, onChange, label }: {
  value: T; options: [T, string][]; onChange: (v: T) => void; label: string;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; up: boolean } | null>(null);
  const btnRef = React.useRef<HTMLButtonElement | null>(null);
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const place = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const menuH = Math.min(260, options.length * 38 + 10);
    const up = window.innerHeight - r.bottom < menuH + 12 && r.top > menuH + 12;
    setPos({ left: r.left, width: r.width, top: up ? r.top - menuH - 6 : r.bottom + 6, up });
  };
  useEffect(() => {
    if (!open) return;
    place();
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!btnRef.current?.contains(t) && !listRef.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    const onMove = () => place();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>("[aria-selected='true']")?.scrollIntoView({ block: "center" }));
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const current = options.find(([v]) => v === value)?.[1] ?? "";
  return (
    <div className="ag-select">
      <button ref={btnRef} type="button" className="ag-select-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={label}
        onClick={() => setOpen((o) => !o)}>
        <span>{current}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && pos && typeof document !== "undefined" ? createPortal(
        <div className="ag-select-menu" role="listbox" aria-label={label} ref={listRef}
          style={{ position: "fixed", left: pos.left, top: pos.top, width: pos.width }}>
          {options.map(([v, text]) => (
            <button key={String(v)} type="button" role="option" aria-selected={v === value}
              className={`ag-select-item${v === value ? " is-on" : ""}`}
              onClick={() => { onChange(v); setOpen(false); }}>
              <span>{text}</span>
              {v === value ? <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg> : null}
            </button>
          ))}
        </div>, document.body) : null}
    </div>
  );
}

const agHourLabel = (h: number) => (h === 0 || h === 24 ? "12am" : h === 12 ? "12pm" : h < 12 ? `${h}am` : `${h - 12}pm`);

// Company industries come ONLY from the connected account's Unipile
// List LinkedIn Search Parameters endpoint. Never invent category labels/IDs.
export type AgUnipileIndustry = { id: string; name: string };

async function agFetchUnipileIndustries(orgId: string, wsId: string, keywords: string): Promise<AgUnipileIndustry[]> {
  const fn = httpsCallable<
    { organisationId: string; workspaceId: string; operation: string; keywords: string },
    { industries: AgUnipileIndustry[] }
  >(getFunctions(db.app, "europe-west3"), "discoverLinkedInLeads");
  const result = await fn({
    organisationId: orgId,
    workspaceId: wsId,
    operation: "list_unipile_company_industries",
    keywords,
  });
  if (!Array.isArray(result.data?.industries)) throw new Error("Unipile did not return industries.");
  return result.data.industries.filter((v) => v && typeof v.id === "string" && /^\d+$/.test(v.id) && Boolean(v.name));
}


// Show real LinkedIn industry names from Unipile and filter strictly by name.
// No word splitting, synonyms, fuzzy search, preset categories, or invented IDs.
export function AgUnipileIndustryPicker({ orgId, wsId, industries, onChange }: {
  orgId: string;
  wsId: string;
  industries: AgUnipileIndustry[];
  onChange: (value: AgUnipileIndustry[]) => void;
}) {
  const [search, setSearch] = useState("");
  const [options, setOptions] = useState<AgUnipileIndustry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [flash, setFlash] = useState(0);

  useEffect(() => {
    if (!orgId || !wsId) {
      setOptions([]);
      setLoading(false);
      setError("");
      return;
    }
    let current = true;
    const term = search.trim();
    setLoading(true);
    setError("");
    const timer = setTimeout(async () => {
      try {
        // One literal query, never a collection of related keywords.
        const items = await agFetchUnipileIndustries(orgId, wsId, term);
        if (!current) return;
        const unique = new Map<string, AgUnipileIndustry>();
        for (const item of items) unique.set(item.id, item);
        const q = term.toLocaleLowerCase();
        // Double-check the provider results locally: search is only by the
        // industry name users actually see, not provider fuzzy suggestions.
        const strict = [...unique.values()].filter((item) =>
          !q || item.name.toLocaleLowerCase().includes(q),
        );
        strict.sort((a, b) => {
          if (q) {
            const aExact = a.name.toLocaleLowerCase() === q ? 0 : 1;
            const bExact = b.name.toLocaleLowerCase() === q ? 0 : 1;
            if (aExact !== bExact) return aExact - bExact;
          }
          return a.name.localeCompare(b.name);
        });
        setOptions(strict);
      } catch (e) {
        if (current) {
          setOptions([]);
          setError(e instanceof Error ? e.message : "Could not load LinkedIn industries.");
        }
      } finally {
        if (current) setLoading(false);
      }
    }, search.trim() ? 250 : 0);
    return () => { current = false; clearTimeout(timer); };
  }, [orgId, wsId, search, reload]);

  // Render exact industry names first, then names beginning with the search,
  // then names containing it. Never display unrelated provider suggestions.
  // Filtering here also prevents stale results appearing while a new query loads.
  const visibleOptions = useMemo(() => {
    const q = search.trim().replace(/\s+/g, " ").toLocaleLowerCase();
    const rank = (name: string) => {
      const normalized = name.trim().replace(/\s+/g, " ").toLocaleLowerCase();
      if (normalized === q) return 0;
      if (normalized.startsWith(q)) return 1;
      return 2;
    };
    return options
      .filter((item) => !q || item.name.trim().replace(/\s+/g, " ").toLocaleLowerCase().includes(q))
      .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
  }, [options, search]);

  const selectedIds = new Set(industries.map((item) => item.id));
  const toggle = (item: AgUnipileIndustry) => {
    if (selectedIds.has(item.id)) onChange(industries.filter((entry) => entry.id !== item.id));
    else {
      onChange([...industries, item]);
      // Reuse Bantico's existing green valid-field flash, then black focus.
      setFlash((count) => count + 1);
    }
  };

  return <div style={{ marginTop: 8 }}>
    <AgFieldControl flash={flash}>
      <Search size={17} aria-hidden="true" style={{ position: "absolute", left: 13, top: "50%", transform: "translateY(-50%)", color: "#777", pointerEvents: "none" }} />
      <input
        type="text"
        className="ag-input"
        aria-label="Search LinkedIn industry names"
        placeholder="Search industry names, e.g. Food and Beverage Retail"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        style={{ paddingLeft: 40, paddingRight: search ? 66 : 36 }}
      />
      {search ? <button
        type="button"
        aria-label="Clear search and browse industries"
        title="Clear search and browse industries"
        onClick={() => setSearch("")}
        style={{ position: "absolute", right: 33, top: "50%", transform: "translateY(-50%)", border: 0, background: "transparent", cursor: "pointer", padding: 5, color: "#666" }}
      ><X size={15} /></button> : null}
    </AgFieldControl>
    <div className="ag-field-hint" style={{ marginTop: 7, marginBottom: 8 }} aria-live="polite">
      {loading ? "Loading LinkedIn industries…" : search.trim()
        ? `${visibleOptions.length} matching industr${visibleOptions.length === 1 ? "y" : "ies"} · ${industries.length} selected`
        : `Browse industries returned by LinkedIn (up to 100 at once) · ${industries.length} selected`}
    </div>
    {error ? <div role="alert" className="ag-field-error" style={{ marginBottom: 8 }}>
      {error}
      <button type="button" onClick={() => setReload((value) => value + 1)} style={{ marginLeft: 8, textDecoration: "underline", cursor: "pointer", border: 0, background: "none", fontWeight: 600 }}>Retry</button>
    </div> : null}
    <div
      role="group"
      aria-label="Choose company industries"
      aria-busy={loading}
      style={{ border: "1px solid #e5e5e5", borderRadius: 12, overflowY: "auto", maxHeight: 246, background: "white" }}
    >
      {visibleOptions.map((option) => {
        const checked = selectedIds.has(option.id);
        return <button
          type="button"
          key={option.id}
          role="checkbox"
          aria-checked={checked}
          onClick={() => toggle(option)}
          style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, textAlign: "left", padding: "11px 13px", background: checked ? "#f2f2f2" : "white", color: "#252525", border: "none", borderBottom: "1px solid #f0f0f0", cursor: "pointer", fontSize: 13 }}
        >
          <span aria-hidden="true" style={{ display: "flex", flex: "0 0 auto", alignItems: "center", justifyContent: "center", width: 18, height: 18, borderRadius: 5, background: checked ? "#8d52d8" : "#fff", border: checked ? "1px solid #8d52d8" : "1px solid #c8c8c8", color: "white" }}>
            {checked ? <Check size={13} strokeWidth={2.7} /> : null}
          </span>
          <span style={{ flex: 1 }}>{option.name}</span>
          {search.trim() && option.name.trim().toLocaleLowerCase() === search.trim().toLocaleLowerCase()
            ? <span style={{ fontSize: 11, color: "#666" }}>Exact match</span>
            : null}
        </button>;
      })}
      {!loading && !visibleOptions.length && !error ? <div style={{ padding: 18, fontSize: 13, color: "#666" }}>
        {search.trim() ? "No industry name matches this text. Try part of its exact name." : "LinkedIn returned no industries. Try searching for a name."}
      </div> : null}
      {loading && !visibleOptions.length ? <div style={{ padding: 18, fontSize: 13, color: "#666" }}>Loading…</div> : null}
    </div>
    {industries.length ? <div style={{ marginTop: 12 }}>
      <div className="ag-field-hint" style={{ marginBottom: 7 }}>Selected industries ({industries.length})</div>
      <div className="ag-chips-wrap">
        {industries.map((industry) => <span className="ag-chip-tag" key={industry.id}>{industry.name}
          <button type="button" aria-label={`Remove ${industry.name}`} onClick={() => toggle(industry)}><X size={12} /></button>
        </span>)}
      </div>
    </div> : null}
  </div>;
}

// Company-size buckets for targeting; applicable when a lead has known headcount.
export const AG_COMPANY_SIZES: Array<{ key: string; label: string; min: number; max: number | null }> = [
  { key: "1-10", label: "1–10", min: 1, max: 10 },
  { key: "11-50", label: "11–50", min: 11, max: 50 },
  { key: "51-200", label: "51–200", min: 51, max: 200 },
  { key: "201-500", label: "201–500", min: 201, max: 500 },
  { key: "501-1000", label: "501–1,000", min: 501, max: 1000 },
  { key: "1001-5000", label: "1,001–5,000", min: 1001, max: 5000 },
  { key: "5001+", label: "5,001+", min: 5001, max: null },
];

export function agSizeRange(keys: string[]) {
  const picked = AG_COMPANY_SIZES.filter((s) => keys.includes(s.key));
  if (!picked.length) return { min: 0, max: 0 };
  return {
    min: Math.min(...picked.map((s) => s.min)),
    max: picked.some((s) => s.max === null) ? 0 : Math.max(...picked.map((s) => s.max as number)),
  };
}

/** Input wrapper with Serus' "valid" moment: green border flash + a check that pops in and fades. */
export function AgFieldControl({ flash, children }: { flash: number; children: React.ReactNode }) {
  // Alternating the animation name restarts it without remounting the input (keeps focus).
  return (
    <div className="ag-control" data-flash={flash ? (flash % 2 ? "a" : "b") : undefined}>
      {children}
      {flash ? <Check key={flash} className="ag-control-check" size={16} strokeWidth={2} aria-hidden="true" /> : null}
    </div>
  );
}

function AgFieldError({ show }: { show: boolean }) {
  return (
    <div className={`ag-collapse${show ? " is-open" : ""}`} aria-hidden={!show}>
      <div>
        {show ? (
          <div role="alert" className="ag-field-error">
            This field is required.
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** A market from Audiences (Market Discovery) that this experiment will test. */
export type AgMarketPrefill = { marketId: string; name: string; roles: string; company: string };

/* What an experiment varies. Each experiment is one audience + one message;
   the type says which of the three you are testing against earlier ones. */
export type ExpType = "audience" | "message" | "channel";
const EXP_TYPES: Array<{ key: ExpType; title: string; sub: string; icon: React.ElementType }> = [
  { key: "audience", title: "Audience", sub: "Test a new market: who replies to your offer?", icon: Users },
  { key: "message", title: "Message", sub: "Same audience, new message: what gets more replies?", icon: MessageSquare },
  { key: "channel", title: "Channel", sub: "Same audience on LinkedIn and email: where do they answer?", icon: ArrowLeftRight },
];

const AG_LIST_FIELDS: Array<{ key: "titles" | "locations"; label: string; placeholder: string }> = [
  { key: "titles", label: "Job titles", placeholder: "Founder, CEO, Head of People…" },
  { key: "locations", label: "Locations", placeholder: "New York, United States…" },
];

export default function NewExperimentModal({
  open,
  prefill,
  onClose,
  onOpenExperiment,
  existing,
  startWith,
  orgId,
  wsId,
  uid,
}: {
  open: boolean;
  prefill: AgMarketPrefill | null;
  onClose: () => void;
  onOpenExperiment: (id: string) => void;
  /** Earlier experiments (Agents records of type "icp") to copy an audience from. */
  existing: Rec[];
  /** Opened from Audiences: preselect the type and the audience to reuse. */
  startWith?: { type: ExpType; from: string; msgFrom?: string } | null;
  orgId: string;
  wsId: string;
  uid: string;
}) {
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [hypothesis, setHypothesis] = useState("");
  const [expType, setExpType] = useState<ExpType>("audience");
  const [testDays, setTestDays] = useState(DEFAULT_TEST_DAYS);
  const [copyFromId, setCopyFromId] = useState("");
  const [lists, setLists] = useState<Record<string, string[]>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [flash, setFlash] = useState<Record<string, number>>({});
  const [touched, setTouched] = useState(false);
  const [sources, setSources] = useState<AgSourceKey[]>(["linkedin"]);
  const [acceptedMessage, setAcceptedMessage] = useState("");
  const [followUpMessage, setFollowUpMessage] = useState("");
  const [emailSubject, setEmailSubject] = useState("");
  const [emailFirstMessage, setEmailFirstMessage] = useState("");
  const [followUpDelayDays, setFollowUpDelayDays] = useState(3);
  const [targetIndustries, setTargetIndustries] = useState<AgUnipileIndustry[]>([]);
  const [companySizes, setCompanySizes] = useState<string[]>([]);
  const [companyKeyword, setCompanyKeyword] = useState("");
  const [windowOn, setWindowOn] = useState(true);
  const [windowZone, setWindowZone] = useState("America/New_York");
  const [windowStart, setWindowStart] = useState(9);
  const [windowEnd, setWindowEnd] = useState(17);
  const [windowDays, setWindowDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [closing, setClosing] = useState(false);
  const [done, setDone] = useState(false);
  const [createdId, setCreatedId] = useState("");

  useEffect(() => {
    if (!open) return;
    setStep(0);
    setName("");
    setHypothesis("");
    setExpType("audience");
    setTestDays(DEFAULT_TEST_DAYS);
    setCopyFromId("");
    setLists({});
    setDrafts({});
    setFlash({});
    setTouched(false);
    setSources(["linkedin"]);
    setAcceptedMessage("");
    setFollowUpMessage("");
    setEmailSubject("");
    setEmailFirstMessage("");
    setFollowUpDelayDays(3);
    setTargetIndustries([]);
    setCompanySizes([]);
    setCompanyKeyword("");
    setWindowOn(true); setWindowZone("America/New_York"); setWindowStart(9); setWindowEnd(17); setWindowDays([1, 2, 3, 4, 5]);
    setSaving(false);
    setError("");
    setClosing(false);
    setDone(false);
    setCreatedId("");
    // From Audiences: the market's name and decision-makers are filled in.
    if (prefill) {
      const roles = prefill.roles
        .split(/[,;\n]+/)
        .map((v) => v.replace(/\s+/g, " ").trim())
        .filter((v) => v && !/^same roles/i.test(v));
      setName(prefill.name);
      setHypothesis(`Market test: ${prefill.name}`.slice(0, 140));
      if (roles.length) setLists({ titles: roles.slice(0, 40) });
      if (prefill.company) setCompanyKeyword(prefill.company);
      setFlash({ name: 1 });
    }
    if (startWith) {
      setExpType(startWith.type);
      if (startWith.type === "channel") setSources(["linkedin", "email"]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Reuse the audience handed over from Audiences once the experiments have loaded.
  const appliedFrom = React.useRef("");
  useEffect(() => {
    if (!open) { appliedFrom.current = ""; return; }
    const from = startWith?.from || "";
    if (!from || appliedFrom.current === from) return;
    const a = existing.find((x) => String(x.id) === from);
    if (!a) return;
    appliedFrom.current = from;
    setCopyFromId(from);
    const titles = list(a.titles);
    const locations = list(a.locations);
    setLists({ ...(titles.length ? { titles } : {}), ...(locations.length ? { locations } : {}) });
    const names = list(a.targetIndustries);
    const ids = list(a.targetIndustryIds);
    setTargetIndustries(ids.map((iid, i) => ({ id: iid, name: names[i] || iid })).filter((x) => /^\d+$/.test(x.id)));
    setCompanySizes(list(a.companySizes));
    setCompanyKeyword(text(a.companyNameKeywords));
    if (startWith?.type === "channel") {
      setSources(["linkedin", "email"]);
    } else {
      const src = list(a.sources).filter((v): v is AgSourceKey => v === "linkedin" || v === "email");
      if (src.length) setSources(src);
    }
  }, [open, startWith, existing]);

  // From Messages: start from an existing message ("Write a variant" / "Try on another audience").
  const appliedMsg = React.useRef("");
  useEffect(() => {
    if (!open) { appliedMsg.current = ""; return; }
    const from = startWith?.msgFrom || "";
    if (!from || appliedMsg.current === from) return;
    const a = existing.find((x) => String(x.id) === from);
    if (!a) return;
    appliedMsg.current = from;
    const fu = (a.followUp && typeof a.followUp === "object" ? a.followUp : {}) as Rec;
    const ef = (fu.emailFirst && typeof fu.emailFirst === "object" ? fu.emailFirst : {}) as Rec;
    setAcceptedMessage(text(fu.afterConnectionAccepted));
    setEmailSubject(text(ef.subject));
    setEmailFirstMessage(text(ef.body));
    setFollowUpMessage(text(fu.noReply));
    if (Number(fu.delayDays)) setFollowUpDelayDays(Math.max(1, Math.min(30, Number(fu.delayDays))));
    const src = list(a.sources).filter((v): v is AgSourceKey => v === "linkedin" || v === "email");
    if (src.length && startWith?.type !== "channel") setSources(src);
  }, [open, startWith, existing]);

  const close = () => {
    if (saving) return;
    setClosing(true);
    window.setTimeout(onClose, 180);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, saving]);

  if (!open) return null;

  const bump = (key: string) => setFlash((f) => ({ ...f, [key]: (f[key] || 0) + 1 }));

  const listOf = (key: string) => lists[key] || [];
  // Adds one or many items: "a, b, c" always becomes three chips.
  const addItems = (key: string, raw: string) => {
    const parts = raw
      .split(/[,;\n]+/)
      .map((v) => v.replace(/\s+/g, " ").trim().replace(/[.]+$/, ""))
      .filter(Boolean);
    if (!parts.length) return;
    setLists((l) => {
      const merged = [...(l[key] || [])];
      parts.forEach((v) => {
        if (!merged.some((m) => m.toLowerCase() === v.toLowerCase())) merged.push(v);
      });
      return { ...l, [key]: merged.slice(0, 40) };
    });
    bump(key);
  };
  const addToList = (key: string) => {
    addItems(key, drafts[key] || "");
    setDrafts((d) => ({ ...d, [key]: "" }));
  };
  // Typing or pasting a comma turns everything before it into chips right away.
  const changeListDraft = (key: string, value: string) => {
    if (/[,;]/.test(value)) {
      const cut = Math.max(value.lastIndexOf(","), value.lastIndexOf(";"));
      addItems(key, value.slice(0, cut));
      setDrafts((d) => ({ ...d, [key]: value.slice(cut + 1).trimStart() }));
      return;
    }
    setDrafts((d) => ({ ...d, [key]: value }));
  };
  const pasteIntoList = (e: React.ClipboardEvent<HTMLInputElement>, key: string) => {
    const text = e.clipboardData.getData("text/plain") || e.clipboardData.getData("text") || "";
    if (!/[,;\n]/.test(text)) return;
    e.preventDefault();
    addItems(key, text);
    setDrafts((d) => ({ ...d, [key]: "" }));
  };
  const finalList = (key: string) => {
    const pending = (drafts[key] || "").trim();
    return pending && !listOf(key).includes(pending) ? [...listOf(key), pending] : listOf(key);
  };

  // Message and Channel tests reuse the audience of an earlier experiment.
  const copyOptions: [string, string][] = existing
    .filter((a) => a.deleted !== true && a.archived !== true && text(a.type).toLowerCase() === "icp")
    .map((a) => [String(a.id), text(a.marketName) || text(a.name) || "Untitled experiment"] as [string, string]);
  const copyAudienceFrom = (id: string) => {
    setCopyFromId(id);
    const a = existing.find((x) => String(x.id) === id);
    if (!a) return;
    const titles = list(a.titles);
    const locations = list(a.locations);
    setLists({ ...(titles.length ? { titles } : {}), ...(locations.length ? { locations } : {}) });
    const names = list(a.targetIndustries);
    const ids = list(a.targetIndustryIds);
    setTargetIndustries(ids.map((iid, i) => ({ id: iid, name: names[i] || iid })).filter((x) => /^\d+$/.test(x.id)));
    setCompanySizes(list(a.companySizes));
    setCompanyKeyword(text(a.companyNameKeywords));
    bump("copyFrom");
  };
  const chooseType = (t: ExpType) => {
    setExpType(t);
    // A channel test compares both channels on the same audience.
    if (t === "channel") setSources(["linkedin", "email"]);
  };

  const hasLinkedIn = sources.includes("linkedin");
  const hasEmail = sources.includes("email");

  const missingName = !name.trim();
  const missingTargetIndustries = hasLinkedIn && targetIndustries.length === 0;
  const missingLinkedInFirst = hasLinkedIn && !acceptedMessage.trim();
  const missingEmailFirst = hasEmail && (!emailSubject.trim() || !emailFirstMessage.trim());
  const windowValid = !windowOn || !hasLinkedIn || (windowEnd > windowStart && windowDays.length > 0);
  const messagingValid = !missingLinkedInFirst && !missingEmailFirst;

  const canNext =
    step === 2 ? sources.length > 0 :
    step === 4 ? windowValid :
    !saving;

  const toggleSource = (key: AgSourceKey) =>
    setSources((current) => (current.includes(key) ? current.filter((k) => k !== key) : [...current, key]));

  const save = async () => {
    if (!orgId || !wsId) return;
    setSaving(true);
    setError("");
    try {
      const agentsCollection = collection(db, "Organisation", orgId, "WorkSpace", wsId, "Agents");
      const ref = doc(agentsCollection);
      const sendingWindow = { enabled: windowOn, timeZone: windowZone, startHour: windowStart, endHour: windowEnd, days: windowDays };
      // Same record as a "Prospect Finder" saved from the Agents page,
      // so prospecting, Start and Home keep working unchanged.
      const agentData = {
        name: name.trim(),
        description: hypothesis.trim(),
        type: "icp",
        titles: hasLinkedIn ? finalList("titles") : [],
        locations: hasLinkedIn ? finalList("locations") : [],
        sources,
        ...(hasLinkedIn ? {
          targetIndustries: targetIndustries.map((item) => item.name),
          targetIndustryIds: targetIndustries.map((item) => item.id),
          companySizes,
          companySizeMin: agSizeRange(companySizes).min,
          companySizeMax: agSizeRange(companySizes).max,
          companyNameKeywords: companyKeyword.trim(),
          targetCompanyTypes: [],
          sendingWindow,
        } : {}),
        prospecting: { status: "paused", statusDetail: "Press Start to find people and send requests." },
        followUp: {
          afterConnectionAccepted: hasLinkedIn ? acceptedMessage.trim() : "",
          noReply: followUpMessage.trim(),
          ...(hasEmail ? { emailFirst: { subject: emailSubject.trim(), body: emailFirstMessage.trim() } } : {}),
          afterReply: "",
          delayDays: Math.max(1, Math.min(30, Number(followUpDelayDays) || 3)),
          variables: ["{{firstName}}", "{{companyName}}"],
        },
        // What makes this record an experiment: its hypothesis and fixed test length.
        experiment: {
          type: expType,
          hypothesis: hypothesis.trim(),
          ...(copyFromId ? { audienceFromExperimentId: copyFromId } : {}),
          testDays: Math.max(MIN_TEST_DAYS, Math.min(MAX_TEST_DAYS, testDays)),
          channels: sources,
          createdFrom: "experiments",
        },
        status: "paused",
        active: false,
        createdByUid: uid || null,
        ...(prefill ? { marketId: prefill.marketId, marketName: prefill.name } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(ref, agentData);
      // Sending hours are per customer: keep all of this customer's LinkedIn setups in sync.
      if (hasLinkedIn) {
        try {
          const others = await getDocs(agentsCollection);
          await Promise.all(others.docs
            .filter((d) => d.id !== ref.id && Array.isArray((d.data() || {}).sources) && (d.data() || {}).sources.includes("linkedin"))
            .map((d) => updateDoc(d.ref, { sendingWindow, updatedAt: serverTimestamp() })));
        } catch (syncErr) {
          console.warn("[Bantico Experiments] Could not sync sending hours:", syncErr);
        }
      }
      // Link the market back so Audiences shows it as being tested.
      if (prefill) {
        try {
          await setDoc(doc(db, "Organisation", orgId, "WorkSpace", wsId, "Markets", prefill.marketId), {
            agentId: ref.id,
            status: "testing",
            updatedAt: serverTimestamp(),
          }, { merge: true });
        } catch (linkErr) {
          console.warn("[Bantico Experiments] Could not link the market:", linkErr);
        }
      }
      setSaving(false);
      setCreatedId(ref.id);
      setDone(true);
    } catch (err) {
      console.error("[Bantico Experiments] Could not save experiment:", err);
      setError("Could not save the experiment. Please try again.");
      setSaving(false);
    }
  };

  const next = () => {
    if (!canNext) return;
    if (step === 0) {
      setTouched(true);
      if (missingName) return;
      setTouched(false);
      setStep(1);
      return;
    }
    if (step === 1) {
      setTouched(true);
      if (expType === "audience" && targetIndustries.length === 0) return;
      setTouched(false);
      setStep(2);
      return;
    }
    if (step === 3) {
      setTouched(true);
      if (missingTargetIndustries) return;
      AG_LIST_FIELDS.forEach((f) => { if ((drafts[f.key] || "").trim()) addToList(f.key); });
      setTouched(false);
      setStep(4);
      return;
    }
    if (step === 4) {
      setTouched(true);
      if (!messagingValid) return;
      setTouched(false);
      setStep(5);
      return;
    }
    if (step < AG_MODAL_STEPS - 1) setStep(step + 1);
    else void save();
  };

  const heading = [
    { title: "New experiment", sub: prefill ? `Audience: ${prefill.name}. Name it and choose what you want to test.` : "Name it and choose what you want to test." },
    expType === "audience"
      ? { title: "Choose industries", sub: "Pick the LinkedIn industries this experiment should reach." }
      : { title: "Choose the audience", sub: "Reuse the audience of an earlier experiment, so only the " + (expType === "message" ? "message" : "channel") + " changes." },
    { title: "Select channels", sub: "Where should we test? Pick one channel, or both to compare." },
    { title: "Configure audience", sub: hasLinkedIn ? expType === "audience" ? "Narrow it down with roles, locations and company size." : "Check the roles, locations, and industries you want to reach." : "Email experiments use the people already in your list." },
    { title: "Write your message", sub: "The message is what you’re testing. Add a follow-up if they don’t reply." },
    { title: "Review experiment", sub: `The experiment starts paused. Press Start to begin your ${testDays}-day test.` },
  ][step];

  if (done) {
    return (
      <>
      <style>{AG_MODAL_CSS}</style>
      <div
        className={`ag-modal-overlay${closing ? " is-closing" : ""}`}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) close();
        }}
      >
        <div className="ag-modal ag-modal-sm" role="dialog" aria-modal="true" aria-labelledby="ag-done-title">
          <button type="button" className="ag-modal-x ag-modal-x-abs" aria-label="Close" onClick={close}>
            <X size={20} strokeWidth={1.5} aria-hidden="true" />
          </button>
          <span className="ag-done-icon"><FlaskConical size={24} strokeWidth={1.5} aria-hidden="true" /></span>
          <h2 id="ag-done-title" className="ag-done-title">Experiment created</h2>
          <p className="ag-done-sub">
            {prefill
              ? `The experiment for ${prefill.name} is saved and paused. Open it and press Start. Results also appear in Audiences.`
              : "Your experiment is saved and paused. Open it and press Start to begin the test."}
          </p>
          <button
            type="button"
            className="ag-btn ag-btn-lg ag-btn-black ag-btn-block"
            onClick={() => (createdId ? onOpenExperiment(createdId) : close())}
            autoFocus
          >
            Open experiment
          </button>
        </div>
      </div>
      </>
    );
  }

  return (
    <>
    <style>{AG_MODAL_CSS}</style>
    <div
      className={`ag-modal-overlay${closing ? " is-closing" : ""}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className="ag-modal" role="dialog" aria-modal="true" aria-labelledby="ag-modal-title">
        <div className="ag-modal-body">
          <div className="ag-modal-head">
            <div className="ag-steps" role="progressbar" aria-valuemin={1} aria-valuemax={AG_MODAL_STEPS} aria-valuenow={step + 1}>
              {Array.from({ length: AG_MODAL_STEPS }, (_, i) => (
                <span key={i} className={i === step ? "is-active" : i < step ? "is-done" : ""} />
              ))}
            </div>
            <button type="button" className="ag-modal-x" aria-label="Close" onClick={close}>
              <X size={20} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>

          <h2 id="ag-modal-title" className="ag-modal-title">{heading.title}</h2>
          <p className="ag-modal-sub">{heading.sub}</p>

          {step === 0 ? (
            <>
              <div className="ag-form">
                <div className="ag-field">
                  <label className="ag-field-label" htmlFor="ag-name">
                    Experiment name<span className="ag-req">*</span>
                  </label>
                  <AgFieldControl flash={flash.name || 0}>
                    <input
                      id="ag-name"
                      className="ag-input"
                      value={name}
                      maxLength={60}
                      autoFocus
                      placeholder="e.g. Interior designers in New York"
                      aria-invalid={touched && missingName}
                      onChange={(e) => setName(e.target.value)}
                      onBlur={() => name.trim() && bump("name")}
                    />
                  </AgFieldControl>
                  <AgFieldError show={touched && missingName} />
                </div>

                <div className="ag-field">
                  <span className="ag-field-label">What do you want to test?<span className="ag-req">*</span></span>
                  <div className="ex-typeGrid" role="radiogroup" aria-label="Experiment type">
                    {EXP_TYPES.map((t) => {
                      const Icon = t.icon;
                      const on = expType === t.key;
                      return (
                        <button
                          key={t.key}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          className={`ex-type${on ? " is-on" : ""}`}
                          onClick={() => chooseType(t.key)}
                        >
                          <span className="ex-typeIcon"><Icon size={16} strokeWidth={1.9} aria-hidden="true" /></span>
                          <span className="ex-typeTitle">{t.title}</span>
                          <span className="ex-typeSub">{t.sub}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="ag-field">
                  <span className="ag-field-label" id="ag-test-duration-label">Experiment duration</span>
                  <div className="ag-chips-wrap" role="group" aria-labelledby="ag-test-duration-label">
                    {TEST_DURATION_OPTIONS.map(([days, label]) => {
                      const on = testDays === days;
                      return (
                        <button
                          key={days}
                          type="button"
                          aria-pressed={on}
                          className={`ag-chip-tag${on ? " is-on" : ""}`}
                          style={on ? { background: "#171717", color: "#fff" } : undefined}
                          onClick={() => setTestDays(days)}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                  <span className="ag-field-hint">Minimum 60 days. Choose up to 90 days to give LinkedIn connections and replies more time.</span>
                </div>
              </div>
              <div className="ag-modal-note">
                <Info size={14} strokeWidth={1.75} aria-hidden="true" />
                <span>LinkedIn replies can take weeks. Your {testDays}-day experiment starts only when you press Start.</span>
              </div>
            </>
          ) : null}

          {step === 1 ? (
            <div className="ag-form">
                {expType === "audience" ? (
                  <div className="ag-field">
                                        <span className="ag-field-hint">LinkedIn&apos;s own industry filter. Pick one or more. Job titles, locations and company size come in a later step.</span>
                    <AgUnipileIndustryPicker orgId={orgId} wsId={wsId} industries={targetIndustries} onChange={setTargetIndustries} />
                    {touched && targetIndustries.length === 0 ? <div role="alert" className="ag-field-error">Choose at least one industry.</div> : null}
                  </div>
                ) : null}

                {expType !== "audience" ? (
                  <div className="ag-field">
                                        {copyOptions.length ? (
                      <>
                        <span className="ag-field-hint">Copies job titles, locations, industries and company size from that experiment. You can still change them.</span>
                        <AgSelect
                          label="Audience to reuse"
                          value={copyFromId}
                          options={[["", "Choose an experiment…"], ...copyOptions]}
                          onChange={copyAudienceFrom}
                        />
                      </>
                    ) : (
                      <span className="ag-field-hint">No earlier experiments yet. You’ll set the audience in a later step.</span>
                    )}
                  </div>
                ) : null}
            </div>
          ) : null}

          {step === 2 ? (
            <>
              <div className="ag-source-list">
                {AG_SOURCES.map((src) => {
                  const on = sources.includes(src.key);
                  return (
                    <button
                      key={src.key}
                      type="button"
                      className={`ag-source${on ? " is-on" : ""}`}
                      aria-pressed={on}
                      onClick={() => toggleSource(src.key)}
                    >
                      <img className="ag-source-logo" src={brandLogo(src.domain)} alt="" />
                      <span className="ag-source-name">{src.label}</span>
                      <span className={`ag-switch${on ? " is-on" : ""}`} aria-hidden="true"><span /></span>
                    </button>
                  );
                })}
              </div>
              {hasEmail ? (
                <div className="ag-modal-note">
                  <Info size={14} strokeWidth={1.75} aria-hidden="true" />
                  <span>Email needs a connected sending inbox. Saving this experiment does not send anything.</span>
                </div>
              ) : null}
            </>
          ) : null}

          {step === 3 && hasLinkedIn ? (
            <div className="ag-form">
              {AG_LIST_FIELDS.map((f) => {
                const items = listOf(f.key);
                const draft = drafts[f.key] || "";
                return (
                  <div className="ag-field" key={f.key}>
                    <label className="ag-field-label" htmlFor={`ag-${f.key}`}>{f.label}</label>
                    <div className="ag-list-row">
                      <AgFieldControl flash={flash[f.key] || 0}>
                        <input
                          id={`ag-${f.key}`}
                          className="ag-input"
                          value={draft}
                          placeholder={f.placeholder}
                          onChange={(e) => changeListDraft(f.key, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === ",") {
                              e.preventDefault();
                              addToList(f.key);
                            }
                          }}
                          onPaste={(e) => pasteIntoList(e, f.key)}
                        />
                      </AgFieldControl>
                      <button type="button" className="ag-add" aria-label="Add" disabled={!draft.trim()} onClick={() => addToList(f.key)}>
                        <Plus size={16} strokeWidth={2} aria-hidden="true" />
                      </button>
                    </div>
                    {items.length ? (
                      <div className="ag-chips-wrap">
                        {items.map((item) => (
                          <span key={item} className="ag-chip-tag">
                            {item}
                            <button
                              type="button"
                              aria-label={`Remove ${item}`}
                              onClick={() => setLists((l) => ({ ...l, [f.key]: (l[f.key] || []).filter((x) => x !== item) }))}
                            >
                              <X size={12} strokeWidth={2} aria-hidden="true" />
                            </button>
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}

              {expType !== "audience" ? (
              <div className="ag-field">
                  <label className="ag-field-label" htmlFor="ag-target-industry">Company industries<span className="ag-req">*</span></label>
                  <span className="ag-field-hint">Search and select company industries from LinkedIn. Only these industries are used to find people.</span>
                  <AgUnipileIndustryPicker orgId={orgId} wsId={wsId} industries={targetIndustries} onChange={setTargetIndustries} />
                  {touched && missingTargetIndustries ? <div role="alert" className="ag-field-error">Choose at least one company industry.</div> : null}
                </div>
              ) : null}

              <div className="ag-field">
                <span className="ag-field-label">Company size</span>
                <span className="ag-field-hint">Optional. Applies when LinkedIn provides a company&apos;s employee count; leave blank for any size.</span>
                <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
                  {AG_COMPANY_SIZES.map((size) => {
                    const on = companySizes.includes(size.key);
                    return (
                      <button
                        key={size.key}
                        type="button"
                        aria-pressed={on}
                        className={`ag-chip-tag${on ? " is-on" : ""}`}
                        style={on ? { background: "#171717", color: "#fff" } : undefined}
                        onClick={() => setCompanySizes((current) =>
                          current.includes(size.key) ? current.filter((key) => key !== size.key) : [...current, size.key],
                        )}
                      >
                        {size.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}

          {step === 3 && !hasLinkedIn ? (
            <div className="ag-modal-note">
              <Info size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>Audience filters apply to LinkedIn. Turn on LinkedIn in the previous step to find new people.</span>
            </div>
          ) : null}

          {step === 4 ? (
            <div className="ag-form ag-message-form">
              {hasLinkedIn ? (
                <div className="ag-field">
                  <label className="ag-field-label" htmlFor="ag-accepted-message">First message after they connect<span className="ag-req">*</span></label>
                  <span className="ag-field-hint">Sent on LinkedIn after a prospect accepts your connection request.</span>
                  <textarea
                    id="ag-accepted-message"
                    className="ag-input ag-textarea ag-message-textarea"
                    rows={4}
                    value={acceptedMessage}
                    placeholder={"Hi {{firstName}}, thanks for connecting!"}
                    aria-invalid={touched && missingLinkedInFirst}
                    onChange={(e) => setAcceptedMessage(e.target.value)}
                  />
                </div>
              ) : null}

              {hasEmail ? (
                <>
                  <div className="ag-field">
                    <label className="ag-field-label" htmlFor="ag-email-subject">First email: subject<span className="ag-req">*</span></label>
                    <AgFieldControl flash={flash.emailSubject || 0}>
                      <input
                        id="ag-email-subject"
                        className="ag-input"
                        value={emailSubject}
                        maxLength={150}
                        placeholder={"Quick question, {{firstName}}"}
                        aria-invalid={touched && hasEmail && !emailSubject.trim()}
                        onChange={(e) => setEmailSubject(e.target.value)}
                        onBlur={() => emailSubject.trim() && bump("emailSubject")}
                      />
                    </AgFieldControl>
                  </div>
                  <div className="ag-field">
                    <label className="ag-field-label" htmlFor="ag-email-first">First email<span className="ag-req">*</span></label>
                    <span className="ag-field-hint">The first email in the sequence. The follow-up below only goes out if they haven’t replied.</span>
                    <textarea
                      id="ag-email-first"
                      className="ag-input ag-textarea ag-message-textarea"
                      rows={5}
                      value={emailFirstMessage}
                      maxLength={3000}
                      placeholder={"Hi {{firstName}},\n\nI noticed {{companyName}} …"}
                      onChange={(e) => setEmailFirstMessage(e.target.value)}
                    />
                  </div>
                </>
              ) : null}

              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ag-followup-message">Follow up if they don’t reply</label>
                <span className="ag-field-hint">Optional. Sent only when the prospect has not replied.</span>
                <textarea
                  id="ag-followup-message"
                  className="ag-input ag-textarea ag-message-textarea"
                  rows={4}
                  value={followUpMessage}
                  placeholder={"Hi {{firstName}}, just following up on my last message."}
                  onChange={(e) => setFollowUpMessage(e.target.value)}
                />
              </div>

              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ag-followup-delay">Follow-up delay</label>
                <div className="ag-delay-row">
                  <input
                    id="ag-followup-delay"
                    className="ag-input ag-delay-input"
                    type="number"
                    min={1}
                    max={30}
                    value={followUpDelayDays}
                    onChange={(e) => setFollowUpDelayDays(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
                  />
                  <span>days after the previous message</span>
                </div>
              </div>

              <div className="ag-variable-row" aria-label="Available variables">
                <span>Variables</span>
                <code>{"{{firstName}}"}</code>
                <code>{"{{companyName}}"}</code>
              </div>

              {touched && !messagingValid ? (
                <div role="alert" className="ag-field-error">{missingLinkedInFirst && missingEmailFirst
                  ? "Add the first LinkedIn message and the first email (subject and text)."
                  : missingLinkedInFirst
                    ? "Add the first message to send after a connection is accepted."
                    : "Add the subject and text of the first email."}</div>
              ) : null}
            </div>
          ) : null}

          {step === 4 && hasLinkedIn ? (
            <div className="ag-form" style={{ marginTop: 16 }}>
              <div className="ag-field">
                <span className="ag-field-label">Sending hours</span>
                <span className="ag-field-hint">LinkedIn requests and messages are sent only during these hours. This applies to all LinkedIn sending in your workspace.</span>
                <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
                  {([[true, "Business hours only"], [false, "Any time"]] as const).map(([value, label]) => (
                    <button key={label} type="button" aria-pressed={windowOn === value}
                      className={`ag-chip-tag${windowOn === value ? " is-on" : ""}`}
                      style={windowOn === value ? { background: "#171717", color: "#fff" } : undefined}
                      onClick={() => setWindowOn(value)}>{label}</button>
                  ))}
                </div>
              </div>
              {windowOn ? (
                <>
                  <div className="ag-field">
                    <span className="ag-field-label">Time zone</span>
                    <AgSelect label="Time zone" value={windowZone} options={AG_TIME_ZONES} onChange={setWindowZone} />
                  </div>
                  <div className="ag-field">
                    <span className="ag-field-label">Hours</span>
                    <div className="ag-window-row">
                      <AgSelect label="From" value={windowStart}
                        options={Array.from({ length: 24 }, (_, h) => [h, agHourLabel(h)] as [number, string])} onChange={setWindowStart} />
                      <span>to</span>
                      <AgSelect label="Until" value={windowEnd}
                        options={Array.from({ length: 24 }, (_, h) => [h + 1, agHourLabel(h + 1)] as [number, string])} onChange={setWindowEnd} />
                    </div>
                    {windowEnd <= windowStart ? <span className="ag-field-hint" style={{ color: "#cb2a2f" }}>The end time has to be after the start time.</span> : null}
                  </div>
                  <div className="ag-field">
                    <span className="ag-field-label">Days</span>
                    <div className="ag-chips-wrap" style={{ marginTop: 4 }}>
                      {AG_DAYS.map(([d, label]) => {
                        const on = windowDays.includes(d);
                        return (
                          <button key={d} type="button" aria-pressed={on}
                            className={`ag-chip-tag${on ? " is-on" : ""}`}
                            style={on ? { background: "#171717", color: "#fff" } : undefined}
                            onClick={() => setWindowDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]))}>
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          ) : null}

          {step === 5 ? (
            <div className="ag-form">
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ag-hypothesis">Hypothesis (optional)</label>
                <AgFieldControl flash={flash.hypothesis || 0}>
                  <input
                    id="ag-hypothesis"
                    className="ag-input"
                    value={hypothesis}
                    maxLength={140}
                    placeholder={expType === "message" ? "e.g. A portfolio-feedback angle gets more replies than a pitch" : expType === "channel" ? "e.g. Studio founders answer email faster than LinkedIn" : "e.g. Interior designers in New York reply more than architects"}
                    onChange={(e) => setHypothesis(e.target.value)}
                    onBlur={() => hypothesis.trim() && bump("hypothesis")}
                  />
                </AgFieldControl>
              </div>
            </div>
          ) : null}

          {step === 5 ? (
            <div className="ag-review">
              <div className="ag-review-row">
                <span>Experiment</span>
                <strong>{name.trim()}</strong>
              </div>
              <div className="ag-review-row">
                <span>Testing</span>
                <strong>{EXP_TYPES.find((t) => t.key === expType)?.title}</strong>
              </div>
              {hasLinkedIn ? AG_LIST_FIELDS.map((f) => {
                const values = finalList(f.key);
                if (!values.length) return null;
                return (
                  <div className="ag-review-row" key={f.key}>
                    <span>{f.label}</span>
                    <span className="ag-review-tags">
                      {values.map((v) => <span key={v} className="ag-chip-tag is-static">{v}</span>)}
                    </span>
                  </div>
                );
              }) : null}
              {hasLinkedIn && targetIndustries.length ? (
                <div className="ag-review-row">
                  <span>Company industries</span>
                  <span className="ag-review-tags">
                    {targetIndustries.map((v) => <span key={v.id} className="ag-chip-tag is-static">{v.name}</span>)}
                  </span>
                </div>
              ) : null}
              {hasLinkedIn && companySizes.length ? (
                <div className="ag-review-row">
                  <span>Company size</span>
                  <span className="ag-review-tags">
                    {AG_COMPANY_SIZES.filter((size) => companySizes.includes(size.key)).map((size) => (
                      <span key={size.key} className="ag-chip-tag is-static">{size.label}</span>
                    ))}
                  </span>
                </div>
              ) : null}
              {hasLinkedIn ? (
                <div className="ag-review-row">
                  <span>Sending hours</span>
                  <span className="ag-review-tags">
                    <span className="ag-chip-tag is-static">
                      {windowOn
                        ? `${AG_DAYS.filter(([d]) => windowDays.includes(d)).map(([, l]) => l).join(", ")} · ${agHourLabel(windowStart)}–${agHourLabel(windowEnd)} · ${AG_TIME_ZONES.find(([z]) => z === windowZone)?.[1] || windowZone}`
                        : "Any time"}
                    </span>
                  </span>
                </div>
              ) : null}
              <div className="ag-review-row">
                <span>Channels</span>
                <span className="ag-review-logos">
                  {AG_SOURCES.filter((s) => sources.includes(s.key)).map((s) => (
                    <img key={s.key} className="ag-source-logo is-sm" src={brandLogo(s.domain)} alt={s.label} title={s.label} />
                  ))}
                </span>
              </div>
              {hasLinkedIn && acceptedMessage.trim() ? (
                <div className="ag-review-row ag-review-message-row">
                  <span>After they connect</span>
                  <p>{acceptedMessage.trim()}</p>
                </div>
              ) : null}
              {hasEmail && emailFirstMessage.trim() ? (
                <div className="ag-review-row ag-review-message-row">
                  <span>First email</span>
                  <div className="ag-review-message">
                    <p><strong>{emailSubject.trim()}</strong></p>
                    <p>{emailFirstMessage.trim()}</p>
                  </div>
                </div>
              ) : null}
              {followUpMessage.trim() ? (
                <div className="ag-review-row ag-review-message-row">
                  <span>Follow-up message</span>
                  <div className="ag-review-message">
                    <p>{followUpMessage.trim()}</p>
                    <small>{Math.max(1, Math.min(30, Number(followUpDelayDays) || 3))} days after previous message</small>
                  </div>
                </div>
              ) : null}
              <div className="ag-review-row">
                <span>Runs for</span>
                <strong>{testDays} days after Start</strong>
              </div>
              {error ? <p className="ag-modal-error" role="alert">{error}</p> : null}
            </div>
          ) : null}
        </div>

        <div className="ag-modal-foot">
          <button
            type="button"
            className="ag-btn ag-btn-lg ag-btn-gray"
            onClick={() => (step === 0 ? close() : setStep(step - 1))}
            disabled={saving}
          >
            {step === 0 ? "Cancel" : "Back"}
          </button>
          <button type="button" className="ag-btn ag-btn-lg ag-btn-black" onClick={next} disabled={!canNext}>
            {step === AG_MODAL_STEPS - 1 ? (saving ? "Saving…" : "Create experiment") : "Next"}
          </button>
        </div>
      </div>
    </div>
    </>
  );
}

/* Copied 1:1 from the Agents page (AG_CSS), modal rules only. */
export const AG_MODAL_CSS = `
.ag-modal-overlay{--ag-g100:#f2f2f2;--ag-g200:#ebebeb;--ag-ink:#171717}
.ag-select-wrap{position:relative;flex-shrink:0}
.ag-btn{display:inline-flex;height:40px;flex-shrink:0;align-items:center;justify-content:center;gap:8px;padding:0 16px;border-radius:999px;font-size:15px;line-height:20px;font-weight:500;letter-spacing:-.28px;white-space:nowrap;transition:background .15s}
.ag-btn-lg{height:48px;padding:0 24px;font-size:17px;line-height:24px;letter-spacing:-.34px}
.ag-btn-black{background:#fff;color:#181925!important;box-shadow:0 1px 1px #00000014,0 0 0 1px #0000000d}
.ag-btn-black:hover{background:#fff;box-shadow:0 1px 1px #0000001f,0 0 0 1px #0000001a}
.ag-btn-gray{background:var(--ag-g100);color:var(--ag-ink)!important}
.ag-btn-gray:hover{background:var(--ag-g200)}
.ag-btn-block{width:100%}
.ag-btn-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
@keyframes agMenu{from{opacity:0;transform:translateY(-8px) scale(.95)}}
@keyframes agPulse{0%,100%{opacity:.55}50%{opacity:1}}
@keyframes agFade{from{opacity:0}}
@keyframes agWelcome{from{opacity:0;transform:translateY(16px)}}
.ag-btn:disabled{cursor:default}
.ag-btn-black:disabled,.ag-btn-black:disabled:hover{background:#fff;color:#b3b3b3!important;box-shadow:0 0 0 1px #0000000d}
.ag-btn-gray:disabled{opacity:.6}
.ag-modal-overlay{position:fixed;inset:0;z-index:120;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.2);-webkit-backdrop-filter:blur(2px);backdrop-filter:blur(2px);animation:agOverlayIn .25s cubic-bezier(.16,1,.3,1) both;font-family:"Geist",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:var(--ag-ink,#171717)}
.ag-modal-overlay.is-closing{animation:agOverlayOut .2s cubic-bezier(.16,1,.3,1) both}
.ag-modal-overlay.is-closing .ag-modal{animation:agModalOut .2s cubic-bezier(.16,1,.3,1) both}
.ag-modal{display:flex;flex-direction:column;width:100%;max-width:620px;max-height:calc(100vh - 48px);border-radius:24px;background:#fff;box-shadow:0 2px 4px 0 #0000000a,0 12px 24px -8px #00000014,0 0 0 1px #0000000a;overflow:hidden;animation:agModalIn .3s cubic-bezier(.16,1,.3,1) both}
:where(.ag-modal button){font:inherit;border:0;background:none;color:inherit;cursor:pointer;padding:0}
.ag-modal-body{flex:1;min-height:0;overflow-y:auto;padding:24px;scrollbar-width:thin}
.ag-modal-head{display:flex;align-items:center;justify-content:space-between;height:24px;margin-bottom:24px}
.ag-steps{display:flex;align-items:center;gap:6px}
.ag-steps span{width:5px;height:5px;border-radius:999px;background:#d9d9d9;transition:width .3s cubic-bezier(.16,1,.3,1),background .2s}
.ag-steps span.is-done{background:#b8a4f8}
.ag-steps span.is-active{width:24px;background:#7567bf}
.ag-modal-x{display:inline-flex;width:32px;height:32px;margin-right:-6px;align-items:center;justify-content:center;border-radius:999px;color:#8f8f8f!important;transition:background .15s,color .15s}
.ag-modal-x:hover{background:#f2f2f2!important;color:#171717!important}
.ag-modal-title{margin:0;font-size:24px;line-height:30px;font-weight:600;letter-spacing:-.48px}
.ag-modal-sub{margin:4px 0 0;color:#666;font-size:16px;line-height:22px;letter-spacing:-.2px}
.ag-type-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:28px}
.ag-type{position:relative;display:flex;flex-direction:column;align-items:flex-start;padding:16px!important;border-radius:16px;background:#fff!important;box-shadow:inset 0 0 0 1px #e5e5e5,0 1px 2px 0 #0000000a;text-align:left;transition:box-shadow .15s,background .15s}
.ag-type:hover{box-shadow:inset 0 0 0 1px #d9d9d9,0 2px 4px 0 #0000000a}
.ag-type.is-selected{box-shadow:inset 0 0 0 2px #171717}
.ag-type-icon{display:inline-flex;width:44px;height:44px;align-items:center;justify-content:center;margin-bottom:18px;border-radius:12px;background:#f2f2f2;color:#171717}
.ag-type-title{font-size:16px;line-height:22px;font-weight:500;letter-spacing:-.24px}
.ag-type-sub{margin-top:1px;color:#8f8f8f;font-size:14px;line-height:20px}
.ag-type-check{position:absolute;top:16px;right:16px;display:inline-flex;width:22px;height:22px;align-items:center;justify-content:center;border-radius:999px;background:#7567bf;color:#fff}
.ag-modal-note{display:flex;gap:8px;margin-top:16px;padding:10px 14px;border-radius:12px;background:#f2f2f2;color:#666;font-size:12.5px;line-height:17px}
.ag-modal-note svg{flex:none;margin-top:2px;color:#8f8f8f}
.ag-form{display:flex;flex-direction:column;gap:18px;margin-top:24px}
.ag-field{display:flex;flex-direction:column;gap:8px}
.ag-field-label{font-size:14px;line-height:20px;font-weight:500;letter-spacing:-.2px}
.ag-field-hint{color:#8f8f8f;font-size:13px;line-height:18px}
.ag-select{position:relative;min-width:0;background:none!important;padding:0!important;border-radius:0!important;box-shadow:none!important}
.ag-window-row{display:flex;align-items:center;gap:8px}.ag-window-row .ag-select{flex:1}.ag-window-row>span{color:#8f8f8f;font-size:14px}
.ag-select-btn{width:100%!important;height:44px!important;margin:0!important;display:flex!important;align-items:center;justify-content:space-between;gap:8px;padding:0 14px!important;border:0!important;border-radius:12px!important;background:#fff!important;box-shadow:inset 0 0 0 1px #d9d9d9!important;color:#171717!important;font:inherit;font-size:15px!important;font-weight:400!important;cursor:pointer;transition:box-shadow .15s;outline:none}
.ag-select-btn:hover{box-shadow:inset 0 0 0 1px #a8a8a8!important}.ag-select-btn[aria-expanded="true"]{box-shadow:inset 0 0 0 2px #171717!important}
.ag-select-btn svg{color:#8f8f8f;flex:none}
.ag-select-menu{z-index:1000;max-height:260px;overflow:auto;padding:5px;border-radius:14px;background:#fff;box-shadow:0 1px 3px #0000000f,0 12px 24px -8px #00000024,0 0 0 1px #00000008;font-family:Geist,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;box-sizing:border-box}
.ag-select-item{width:100%!important;display:flex!important;align-items:center;justify-content:space-between;gap:8px;height:36px!important;margin:0!important;padding:0 10px!important;border:0!important;border-radius:9px!important;background:transparent!important;box-shadow:none!important;color:#171717!important;font:inherit;font-size:14px!important;text-align:left;cursor:pointer}
.ag-select-item:hover{background:#f2f2f2!important}.ag-select-item.is-on{background:#f6f2ff!important;color:#483e98!important;font-weight:500!important}
.ag-input{width:100%;min-height:44px;padding:10px 14px;border:0;border-radius:12px;background:#fff;box-shadow:inset 0 0 0 1px #d9d9d9;color:#171717;font:inherit;font-size:15px;line-height:22px;outline:none;transition:box-shadow .15s}
.ag-input:focus,.ag-tags:focus-within{box-shadow:inset 0 0 0 2px #7567bf}
.ag-textarea{resize:none}
.ag-message-form{gap:18px}
.ag-message-textarea{height:auto!important;min-height:104px!important;padding:12px 14px!important;line-height:21px!important}
.ag-delay-row{display:flex;align-items:center;gap:10px}
.ag-delay-row>span{color:#666;font-size:14px;line-height:20px}
.ag-delay-input{width:82px!important;flex:none}
.ag-variable-row{display:flex;flex-wrap:wrap;align-items:center;gap:7px;padding-top:2px;color:#8f8f8f;font-size:12.5px;line-height:18px}
.ag-variable-row code{padding:4px 8px;border-radius:999px;background:#f2f2f2;color:#666;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px}
.ag-review-message-row{align-items:flex-start}
.ag-review-message-row>p,.ag-review-message p{max-width:330px;margin:0;text-align:right;white-space:pre-wrap;color:#171717}
.ag-review-message{display:flex;max-width:330px;flex-direction:column;align-items:flex-end;gap:4px}
.ag-review-message small{color:#8f8f8f;font-size:12px;line-height:16px}
.ag-tags{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-height:44px;padding:7px 10px;border-radius:12px;box-shadow:inset 0 0 0 1px #d9d9d9;cursor:text;transition:box-shadow .15s}
.ag-tags input{flex:1;min-width:140px;height:28px;border:0;outline:none;background:none;font:inherit;font-size:15px;color:#171717}
.ag-tag{display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 6px 0 10px;border-radius:999px;background:#f6f2ff;color:#483e98;font-size:13.5px;font-weight:500}
.ag-review .ag-tag{padding:0 10px}
.ag-tag button{display:inline-flex;width:18px;height:18px;align-items:center;justify-content:center;border-radius:999px;color:#7567bf!important}
.ag-tag button:hover{background:#e1d8fd!important}
.ag-source-list{display:flex;flex-direction:column;gap:6px;margin-top:24px}
.ag-source{display:flex;align-items:center;gap:10px;width:100%;padding:10px 14px!important;border-radius:14px;background:#fff!important;box-shadow:inset 0 0 0 1px #e5e5e5;text-align:left;transition:box-shadow .15s,background .15s}
.ag-source:hover{box-shadow:inset 0 0 0 1px #d9d9d9}
.ag-source.is-on{background:#fafafa!important}
.ag-source-logo{display:inline-flex;flex:none;width:24px;height:24px;align-items:center;justify-content:center;border-radius:8px;object-fit:cover;background:#f2f2f2}
.ag-source-logo.is-web{color:#666}
.ag-source-logo.is-sm{width:22px;height:22px;border-radius:6px;box-shadow:0 0 0 2px #fff}
.ag-source-name{flex:1;font-size:15px;line-height:22px;font-weight:500;letter-spacing:-.2px}
.ag-switch{position:relative;display:inline-flex;width:36px;height:22px;flex:none;border-radius:999px;background:#d9d9d9;transition:background .2s}
.ag-switch span{position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:999px;background:#fff;box-shadow:0 1px 2px #00000033;transition:transform .2s cubic-bezier(.16,1,.3,1)}
.ag-switch.is-on{background:#171717}
.ag-switch.is-on span{transform:translateX(14px)}
.ag-review{display:flex;flex-direction:column;margin-top:24px;padding:2px 16px;border-radius:16px;box-shadow:inset 0 0 0 1px #e5e5e5}
.ag-review-row{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:48px;padding:10px 0;border-bottom:1px solid #f2f2f2;font-size:14px;line-height:20px}
.ag-review-row:last-of-type{border-bottom:0}
.ag-review-row>span:first-child{flex:none;color:#8f8f8f}
.ag-review-row strong{font-weight:500;text-align:right}
.ag-review-tags{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:6px}
.ag-review-logos{display:flex;align-items:center}
.ag-review-logos>*+*{margin-left:-4px}
.ag-modal-error{margin:12px 0;color:#cb2a2f;font-size:14px}
.ag-modal-foot{display:grid;grid-template-columns:1fr 1fr;gap:10px;padding:24px;border-top:1px solid #ebebeb}
.ag-modal-foot .ag-btn{width:100%;height:44px;font-size:15px}
@keyframes agOverlayIn{from{opacity:0;-webkit-backdrop-filter:blur(0);backdrop-filter:blur(0)}to{opacity:1}}
@keyframes agOverlayOut{to{opacity:0;-webkit-backdrop-filter:blur(0);backdrop-filter:blur(0)}}
@keyframes agModalIn{from{opacity:0;transform:translateY(8px) scale(.97)}to{opacity:1;transform:none}}
@keyframes agModalOut{to{opacity:0;transform:translateY(4px) scale(.98)}}
@media (max-width:640px){
  .ag-modal-overlay{align-items:flex-end;padding:0}
  .ag-modal{max-width:none;max-height:92vh;border-radius:28px 28px 0 0}
  .ag-modal-body{padding:20px}
  .ag-modal-title{font-size:24px;line-height:30px}
  .ag-modal-sub{font-size:16px;line-height:22px}
  .ag-type-grid{gap:10px;margin-top:24px}
  .ag-type{padding:14px!important}
  .ag-type-icon{width:44px;height:44px;margin-bottom:18px}
  .ag-type-title{font-size:16px;line-height:22px}
  .ag-type-sub{font-size:13px;line-height:18px}
  .ag-modal-foot{padding:16px 20px calc(16px + env(safe-area-inset-bottom))}
}
@media (prefers-reduced-motion:reduce){.ag-modal-overlay,.ag-modal,.ag-modal-overlay.is-closing,.ag-modal-overlay.is-closing .ag-modal{animation:none}}
.ag-modal{border-radius:32px}
.ag-modal-sm{max-width:420px;padding:24px;position:relative}
.ag-modal-x-abs{position:absolute;top:20px;right:20px}
.ag-done-icon{display:inline-flex;width:56px;height:56px;align-items:center;justify-content:center;border-radius:16px;background:#f2f2f2;color:#171717}
.ag-done-title{margin:24px 0 0;font-size:26px;line-height:32px;font-weight:600;letter-spacing:-.52px}
.ag-done-sub{margin:8px 0 24px;color:#666;font-size:16px;line-height:22px}
.ag-btn-block{width:100%;height:48px;font-size:16px}
.ag-form{gap:20px}
.ag-req{margin-left:2px;color:#cb2a2f}
.ag-control{position:relative;flex:1;min-width:0}
.ag-control .ag-input{width:100%;height:40px;min-height:40px;padding:8px 36px 8px 12px;border-radius:10px;border:1px solid #e5e5e5;box-shadow:0 1px 2px 0 #0000000a,0 2px 4px -1px #00000005;font-size:15px;transition:border-color .15s,box-shadow .15s}
.ag-control .ag-input::placeholder{color:#8f8f8f}
.ag-control .ag-input:focus{border-color:#171717;box-shadow:inset 0 0 0 1px #171717}
.ag-list-row select.ag-input{width:100%;min-height:42px;border:1px solid #e5e5e5;border-radius:10px;padding:9px 12px;background:#fff;color:#171717;font:inherit;font-size:14px;cursor:pointer}
.ag-form select.ag-input,.ag-form textarea.ag-input{width:100%;border:1px solid #e5e5e5;border-radius:10px;padding:9px 12px;background:#fff;color:#171717;font:inherit;font-size:14px}.ag-form textarea.ag-input{min-height:84px;resize:vertical}
.ag-control .ag-input[aria-invalid="true"]{border-color:#cb2a2f;box-shadow:0 0 0 2px rgba(203,42,47,.2)}
.ag-control[data-flash="a"] .ag-input{animation:agValidA 1.5s ease-out both}
.ag-control[data-flash="b"] .ag-input{animation:agValidB 1.5s ease-out both}
.ag-control-check{position:absolute;top:50%;right:12px;margin-top:-8px;color:#171717;pointer-events:none;animation:agCheckPop 1.5s ease-out both}
@keyframes agValidA{0%,70%{border-color:#398e4a;box-shadow:0 0 0 2px rgba(57,142,74,.25)}}
@keyframes agValidB{0%,70%{border-color:#398e4a;box-shadow:0 0 0 2px rgba(57,142,74,.25)}}
@keyframes agCheckPop{0%{opacity:0;transform:scale(.5)}12%{opacity:1;transform:scale(1.08)}18%{transform:scale(1)}70%{opacity:1}to{opacity:0}}
.ag-list-row{display:flex;align-items:flex-start;gap:10px}
.ag-add{display:inline-flex;flex:none;width:40px;height:40px;align-items:center;justify-content:center;border-radius:999px;background:#f2f2f2!important;color:#171717!important;transition:background .15s,opacity .15s}
.ag-add:hover{background:#ebebeb!important}
.ag-add:disabled{opacity:.5;cursor:default}
.ag-chips-wrap{display:flex;flex-wrap:wrap;gap:8px}
.ag-chip-tag{display:inline-flex;align-items:center;gap:6px;padding:4px 6px 4px 10px;border-radius:999px;background:#f2f2f2;color:#171717;font-size:12px;line-height:16px;font-weight:500;letter-spacing:.12px;animation:agChipIn .25s cubic-bezier(.16,1,.3,1) both}
.ag-chip-tag.is-static{padding:4px 10px;animation:none}
.ag-chip-tag button{display:inline-flex;width:16px;height:16px;align-items:center;justify-content:center;border-radius:999px;color:#8f8f8f!important;transition:color .15s}
.ag-chip-tag button:hover{color:#171717!important}
@keyframes agChipIn{from{opacity:0;transform:scale(.9)}to{opacity:1;transform:none}}
.ag-collapse{display:grid;grid-template-rows:0fr;opacity:0;margin-top:-8px;transition:grid-template-rows .25s cubic-bezier(.16,1,.3,1),opacity .25s,margin .25s}
.ag-collapse.is-open{grid-template-rows:1fr;opacity:1;margin-top:0}
.ag-collapse>div{overflow:hidden}
.ag-field-error{color:#cb2a2f;font-size:13px;line-height:18px;animation:agErrIn .25s cubic-bezier(.16,1,.3,1) both}
@keyframes agErrIn{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:none}}
@keyframes agToastIn{from{opacity:0;transform:translateY(-12px) scale(.98)}to{opacity:1;transform:none}}
@keyframes agToastOut{to{opacity:0;transform:translateY(-8px) scale(.98)}}
@media (prefers-reduced-motion:reduce){.ag-control .ag-input,.ag-control-check,.ag-chip-tag,.ag-toast,.ag-field-error{animation:none!important}.ag-collapse{transition:none}}
/* Experiment type cards (Mixpanel "Choose Experiment Source" style). */
.ex-typeGrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.ag-modal .ex-type{display:flex;flex-direction:column;align-items:flex-start;gap:2px;padding:14px!important;border-radius:16px;background:#fff!important;box-shadow:inset 0 0 0 1px #e5e5e5,0 1px 2px 0 #0000000a;text-align:left;transition:box-shadow .15s}
.ag-modal .ex-type:hover{box-shadow:inset 0 0 0 1px #d9d9d9}
.ag-modal .ex-type.is-on{box-shadow:inset 0 0 0 2px #171717}
.ex-typeIcon{display:inline-flex;width:36px;height:36px;align-items:center;justify-content:center;margin-bottom:12px;border-radius:10px;background:#f2f2f2;color:#171717}
.ex-typeTitle{font-size:15px;line-height:20px;font-weight:500;color:#171717}
.ex-typeSub{font-size:13px;line-height:18px;color:#8f8f8f}
@media (max-width:640px){.ex-typeGrid{grid-template-columns:1fr}}

/* Primary button: lavender, no shadow (Experiments only). */
.ag-modal .ag-btn-black{background:#7856FF!important;color:#fff!important;box-shadow:none!important}
.ag-modal .ag-btn-black:hover{background:#6845f0!important;box-shadow:none!important}
.ag-modal .ag-btn-black:disabled,.ag-modal .ag-btn-black:disabled:hover{background:#7856FF!important;color:#fff!important;opacity:.5;box-shadow:none!important}
`;