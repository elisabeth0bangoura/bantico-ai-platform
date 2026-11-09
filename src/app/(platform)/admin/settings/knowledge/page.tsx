"use client";

/*
 * Settings → Knowledge ("Your business").
 * Reads and writes the SAME fields as the Customer bases panel
 * (CreateCustomerBasePanel): WorkSpace.businessProfile (+ companyWebsite).
 * Lead discovery, the fit check of found people, the first message and the
 * follow-ups all read these fields, so a change here is used everywhere.
 * Layout follows Supabase settings pages: page header with actions, cards
 * with a mono header, label + hint on the left, the field on the right.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { Check, Globe, Loader2, RotateCcw, Sparkles, X } from "lucide-react";

import { auth, db } from "@/lib/firebaseClient";
import { useWorkspace } from "@/app/(platform)/WorkspaceContext";

type Raw = Record<string, unknown>;
type Form = {
  websiteUrl: string;
  offering: string;
  description: string;
  targetCustomers: string[];
  customerProblems: string[];
  buyingSignals: string[];
  targetDetails: string[];
};
const EMPTY: Form = { websiteUrl: "", offering: "", description: "", targetCustomers: [], customerProblems: [], buyingSignals: [], targetDetails: [] };

const FIREBASE_PROJECT_ID = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "";
const ANALYZE_OFFERING_URL = process.env.NEXT_PUBLIC_ANALYZE_OFFERING_URL ||
  (FIREBASE_PROJECT_ID ? `https://europe-west1-${FIREBASE_PROJECT_ID}.cloudfunctions.net/analyzeOfferingWebsite` : "");

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const list = (v: unknown) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
const rec = (v: unknown): Raw => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});

/** Same precedence as the Customer bases panel: businessProfile first, old offering as fallback. */
function formFromWorkspace(ws: Raw): Form {
  const p = rec(ws.businessProfile);
  const o = rec(ws.offering);
  const pick = (a: string[], b: string[]) => (a.length ? a : b);
  return {
    websiteUrl: str(p.websiteUrl) || str(o.websiteUrl) || str(ws.companyWebsite),
    offering: str(p.offering) || str(o.name),
    description: str(p.description) || str(o.description),
    targetCustomers: pick(list(p.targetCustomers), list(o.targetCustomers)),
    customerProblems: pick(list(p.customerProblems), list(o.problemsSolved)),
    buyingSignals: pick(list(p.buyingSignals), list(o.buyingSignals)),
    targetDetails: pick(list(p.targetDetails), list(o.targetDetails)),
  };
}

function normalizeUrl(v: string) {
  const t = v.trim();
  if (!t) return "";
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}

/* ------------------------------ Pieces ------------------------------ */

function Row({ label, hint, children }: { label: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="kn-row">
      <div className="kn-rowLabel">
        <label>{label}</label>
        <p>{hint}</p>
      </div>
      <div className="kn-rowField">{children}</div>
    </div>
  );
}

/** Short items as chips: type and press Enter, click × to remove. */
function Chips({ values, onChange, placeholder }: { values: string[]; onChange: (v: string[]) => void; placeholder: string }) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const t = draft.trim();
    if (t && !values.some((v) => v.toLowerCase() === t.toLowerCase())) onChange([...values, t].slice(0, 20));
    setDraft("");
  };
  return (
    <div className="kn-chips" onClick={(e) => (e.currentTarget.querySelector("input") as HTMLInputElement | null)?.focus()}>
      {values.map((v) => (
        <span key={v} className="kn-chip">
          {v}
          <button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(values.filter((x) => x !== v))}><X size={11} /></button>
        </span>
      ))}
      <input
        value={draft}
        placeholder={values.length ? "Add more…" : placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(); }
          else if (e.key === "Backspace" && !draft && values.length) onChange(values.slice(0, -1));
        }}
        onBlur={add}
      />
    </div>
  );
}

/* ------------------------------ Page ------------------------------ */

export default function KnowledgePage() {
  const { organisationId, workspaceId, isInternalAdmin, loading: workspaceLoading } = useWorkspace();
  const [saved, setSaved] = useState<Form>(EMPTY);
  const [form, setForm] = useState<Form>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [updatedAt, setUpdatedAt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  // Latest values for the live listener (avoids stale closures).
  const formRef = useRef(form); formRef.current = form;
  const savedRef = useRef(saved); savedRef.current = saved;

  // Live from the workspace, so edits made in the Customer bases panel show up here right away.
  useEffect(() => {
    if (workspaceLoading || !organisationId || !workspaceId) return;
    setLoaded(false);
    return onSnapshot(doc(db, "Organisation", organisationId, "WorkSpace", workspaceId), (snap) => {
      const ws = (snap.data() || {}) as Raw;
      const next = formFromWorkspace(ws);
      // Keep unsaved edits; otherwise show the latest saved details.
      const editing = JSON.stringify(formRef.current) !== JSON.stringify(savedRef.current);
      setSaved(next);
      if (!editing) setForm(next);
      const at = rec(ws.businessProfile).updatedAt as { toMillis?: () => number } | undefined;
      setUpdatedAt(typeof at?.toMillis === "function" ? at.toMillis() : 0);
      setLoaded(true);
    }, () => setLoaded(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organisationId, workspaceId, workspaceLoading]);

  const dirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(saved), [form, saved]);
  const set = <K extends keyof Form>(key: K, value: Form[K]) => { setForm((f) => ({ ...f, [key]: value })); setNotice(null); };

  async function save() {
    if (!organisationId || !workspaceId || saving) return;
    setSaving(true);
    setNotice(null);
    try {
      const websiteUrl = normalizeUrl(form.websiteUrl);
      await setDoc(doc(db, "Organisation", organisationId, "WorkSpace", workspaceId), {
        businessProfile: {
          websiteUrl,
          offering: form.offering.trim(),
          description: form.description.trim(),
          targetCustomers: form.targetCustomers,
          customerProblems: form.customerProblems,
          buyingSignals: form.buyingSignals,
          targetDetails: form.targetDetails,
          updatedAt: serverTimestamp(),
          updatedBy: auth.currentUser?.uid || "",
        },
        ...(websiteUrl ? { companyWebsite: websiteUrl } : {}),
      }, { merge: true });
      setSaved({ ...form, websiteUrl });
      setForm((f) => ({ ...f, websiteUrl }));
      setNotice({ tone: "ok", text: "Saved. New searches and messages use this right away." });
    } catch (e) {
      setNotice({ tone: "error", text: e instanceof Error ? e.message : "Couldn't save." });
    } finally {
      setSaving(false);
    }
  }

  /** Read the website again and fill the fields. Nothing is saved until "Save changes". */
  async function analyze() {
    const websiteUrl = normalizeUrl(form.websiteUrl);
    if (!websiteUrl) { setNotice({ tone: "error", text: "Add your website first." }); return; }
    if (!ANALYZE_OFFERING_URL || !organisationId || !workspaceId) { setNotice({ tone: "error", text: "Website reading isn't available right now." }); return; }
    setAnalyzing(true);
    setNotice(null);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 120_000);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error("Please sign in again.");
      const res = await fetch(ANALYZE_OFFERING_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ websiteUrl, organisationId, workspaceId, idToken, saveToWorkspace: false }),
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => null)) as Raw | null;
      if (!res.ok || !data) throw new Error(str(data?.message) || str(data?.error) || `Couldn't read the website (${res.status}).`);
      const keep = (next: string[], cur: string[]) => (next.length ? next : cur);
      setForm((f) => ({
        websiteUrl: str(data.websiteUrl) || websiteUrl,
        offering: str(data.name) || f.offering,
        description: str(data.description) || f.description,
        targetCustomers: keep(list(data.targetCustomers), f.targetCustomers),
        customerProblems: keep(list(data.problemsSolved).length ? list(data.problemsSolved) : list(data.customerProblems), f.customerProblems),
        buyingSignals: keep(list(data.buyingSignals), f.buyingSignals),
        targetDetails: keep(list(data.targetDetails), f.targetDetails),
      }));
      setNotice({ tone: "ok", text: "Filled in from your website. Check it, then save." });
    } catch (e) {
      setNotice({ tone: "error", text: (e as Error)?.name === "AbortError" ? "Reading the website took too long. Try again." : e instanceof Error ? e.message : "Couldn't read the website." });
    } finally {
      window.clearTimeout(timer);
      setAnalyzing(false);
    }
  }

  return (
    <div className="kn-page">
      <style>{CSS}</style>
      <div className="kn-wrap">
        <div className="kn-head">
          <div>
            <h1 className="kn-h1">Your business</h1>
            <p className="kn-sub">What you sell and who you want to reach. We use this to find the right people and write your messages.</p>
          </div>
          <div className="kn-actions">
            {dirty ? <button type="button" className="kn-btn" disabled={saving} onClick={() => { setForm(saved); setNotice(null); }}><RotateCcw size={13} /> Discard</button> : null}
            <button type="button" className="kn-btn kn-primary" disabled={!dirty || saving} onClick={() => void save()}>
              {saving ? <><Loader2 size={13} className="kn-spin" /> Saving…</> : "Save changes"}
            </button>
          </div>
        </div>

        {notice ? <div className={`kn-notice${notice.tone === "error" ? " kn-noticeErr" : ""}`} role="status">{notice.tone === "ok" ? <Check size={14} /> : null}{notice.text}</div> : null}

        {!loaded ? (
          <div className="kn-loading"><Loader2 size={14} className="kn-spin" /> Loading…</div>
        ) : (
          <>
            <section className="kn-card">
              <div className="kn-cardHead">Your business</div>
              <Row label="Website" hint="We read it to understand what you do. No website yet? Leave it empty.">
                <div className="kn-inline">
                  <div className="kn-inputIcon">
                    <Globe size={14} />
                    <input className="kn-input" value={form.websiteUrl} placeholder="yourcompany.com" onChange={(e) => set("websiteUrl", e.target.value)} />
                  </div>
                  <button type="button" className="kn-btn" disabled={analyzing || !form.websiteUrl.trim()} onClick={() => void analyze()}>
                    {analyzing ? <><Loader2 size={13} className="kn-spin" /> Reading…</> : <><Sparkles size={13} /> Fill from website</>}
                  </button>
                </div>
              </Row>
              <Row label="What you sell" hint="One short line, e.g. “Contract negotiation software for business teams”.">
                <input className="kn-input" value={form.offering} placeholder="Your product or service" onChange={(e) => set("offering", e.target.value)} />
              </Row>
              <Row label="About your business" hint="A few sentences: what it does, for whom, and what you're offering right now.">
                <textarea className="kn-input kn-textarea" rows={5} value={form.description} placeholder="What makes your offer useful…" onChange={(e) => set("description", e.target.value)} />
              </Row>
            </section>

            <section className="kn-card">
              <div className="kn-cardHead">Who you want to reach</div>
              <Row label="Ideal customers" hint="The kinds of companies or people you sell to. Press Enter after each one.">
                <Chips values={form.targetCustomers} onChange={(v) => set("targetCustomers", v)} placeholder="e.g. B2B SaaS companies, procurement teams" />
              </Row>
              <Row label="Problems you solve" hint="What gets easier for them with you.">
                <Chips values={form.customerProblems} onChange={(v) => set("customerProblems", v)} placeholder="e.g. Contract reviews take weeks" />
              </Row>
              <Row label="Signs someone needs you" hint="Things that show a person is a good fit right now.">
                <Chips values={form.buyingSignals} onChange={(v) => set("buyingSignals", v)} placeholder="e.g. Hiring a first legal person" />
              </Row>
              <Row label="Anything else" hint="Company size, regions, who to avoid… optional.">
                <Chips values={form.targetDetails} onChange={(v) => set("targetDetails", v)} placeholder="e.g. 20–200 employees, not law firms" />
              </Row>
            </section>

            <p className="kn-foot">
              {isInternalAdmin ? "Same details as in Customer bases. A change here updates the customer base too, and the other way round." : "Our team sees and uses the same details."}
              {updatedAt ? ` Last saved ${new Date(updatedAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.` : ""}
            </p>
          </>
        )}
      </div>
    </div>
  );
}

const CSS = `
.kn-page{min-height:100%;background:#fff;color:#171717;font-family:var(--font-inter,"Inter"),ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.5;-webkit-font-smoothing:antialiased}
.kn-page *{box-sizing:border-box}
.kn-wrap{padding:48px 40px 96px;display:flex;flex-direction:column;gap:24px}
.kn-head{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
.kn-h1{margin:0;font-size:24px;line-height:1.3;font-weight:400;letter-spacing:-.01em}
.kn-sub{margin:4px 0 0;color:#707070}
.kn-actions{display:flex;gap:8px}
.kn-btn{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;color:#171717;font:inherit;font-size:12px;font-weight:500;cursor:pointer;white-space:nowrap;box-shadow:0 1px 2px rgba(0,0,0,.05)}
.kn-btn:hover:not(:disabled){background:#fafafa}
.kn-btn:disabled{opacity:.5;cursor:default}
.kn-primary{background:#b5a5f2;border-color:#a393ec}
.kn-primary:hover:not(:disabled){background:#a897ec}
.kn-notice{display:flex;align-items:center;gap:8px;padding:10px 14px;border:1px solid #ececee;border-radius:6px;font-size:13px;color:#1f7a52}
.kn-noticeErr{border-color:#f6d2d2;background:#fff5f5;color:#a32929}
.kn-loading{display:flex;align-items:center;gap:8px;color:#707070;padding:24px 0}
.kn-card{border:1px solid #ececee;border-radius:8px;background:#fff;overflow:hidden}
.kn-cardHead{padding:14px 24px;border-bottom:1px solid #ececee;font-family:"Source Code Pro",ui-monospace,Menlo,monospace;font-size:12px;letter-spacing:.06em;text-transform:uppercase}
.kn-row{display:grid;grid-template-columns:minmax(200px,34%) minmax(0,1fr);gap:24px;padding:20px 24px}
.kn-row+.kn-row{border-top:1px solid #ececee}
.kn-rowLabel label{display:block;font-size:14px;color:#171717}
.kn-rowLabel p{margin:2px 0 0;font-size:13px;color:#8f8f8f}
.kn-rowField{min-width:0}
.kn-input{display:block;width:100%;height:36px;padding:0 12px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;font:inherit;font-size:14px;color:#171717;outline:none;box-shadow:0 1px 2px rgba(0,0,0,.03)}
.kn-input:focus{border-color:#b5a5f2;box-shadow:0 0 0 3px rgba(181,165,242,.25)}
.kn-input::placeholder{color:#a1a1aa}
.kn-textarea{height:auto;min-height:110px;padding:8px 12px;resize:vertical;line-height:1.5}
.kn-inline{display:flex;gap:8px;align-items:center}
.kn-inline .kn-btn{height:36px;font-size:13px}
.kn-inputIcon{position:relative;flex:1;min-width:0}
.kn-inputIcon svg{position:absolute;left:12px;top:50%;transform:translateY(-50%);color:#8f8f8f}
.kn-inputIcon .kn-input{padding-left:34px}
.kn-chips{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-height:36px;padding:5px 8px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;cursor:text;box-shadow:0 1px 2px rgba(0,0,0,.03)}
.kn-chips:focus-within{border-color:#b5a5f2;box-shadow:0 0 0 3px rgba(181,165,242,.25)}
.kn-chip{display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 4px 0 9px;border:1px solid #e4e4e7;border-radius:999px;font-size:12px;color:#171717;background:#fff;max-width:100%}
.kn-chip button{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border:0;border-radius:50%;background:transparent;color:#8f8f8f;cursor:pointer;padding:0}
.kn-chip button:hover{background:rgba(0,0,0,.05);color:#171717}
.kn-chips input{flex:1;min-width:140px;height:24px;border:0;outline:0;background:transparent;font:inherit;font-size:14px;color:#171717}
.kn-chips input::placeholder{color:#a1a1aa}
.kn-foot{margin:0;font-size:12px;color:#8f8f8f}
.kn-spin{animation:kn-spin 1s linear infinite}
@keyframes kn-spin{to{transform:rotate(360deg)}}
@media(max-width:860px){.kn-wrap{padding:24px 16px 80px}.kn-row{grid-template-columns:1fr;gap:8px}.kn-inline{flex-direction:column;align-items:stretch}}
`;