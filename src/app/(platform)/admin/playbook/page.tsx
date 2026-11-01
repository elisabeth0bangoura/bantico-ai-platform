"use client";

import { useEffect, useState } from "react";
import { doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { Check } from "lucide-react";
import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

/**
 * Playbook: how we reply to prospects for this customer, and who takes over
 * when someone is interested. Saved on WorkSpace.replyPlaybook and read by
 * functions/Agents/ReplyAgent.js.
 */

type Playbook = {
  product: string;
  oneLiner: string;
  targetCustomers: string;
  doNotPitch: string;
  approach: string;
  demoUrl: string;
  callWhen: string;
  never: string;
  tone: string;
  handoffEmails: string;
};

const EMPTY: Playbook = {
  product: "", oneLiner: "", targetCustomers: "", doNotPitch: "", approach: "",
  demoUrl: "", callWhen: "", never: "", tone: "", handoffEmails: "",
};

type Field = { key: keyof Playbook; label: string; hint: string; placeholder: string; rows?: number };

const SECTIONS: { title: string; note: string; fields: Field[] }[] = [
  {
    title: "What you sell",
    note: "How we describe your product when it fits the conversation.",
    fields: [
      { key: "product", label: "Product name", hint: "", placeholder: "Sumo AI CRM" },
      { key: "oneLiner", label: "In one sentence", hint: "Plain words, the way you'd say it to a customer.", placeholder: "The CRM where AI agents do the work.", rows: 2 },
      { key: "targetCustomers", label: "Who it's for", hint: "", placeholder: "B2B SaaS, marketing agencies, IT services and MSPs with 5–25 employees.", rows: 2 },
      { key: "doNotPitch", label: "Don't pitch to", hint: "We close the conversation politely instead.", placeholder: "Companies that built their own CRM. AI agencies.", rows: 2 },
    ],
  },
  {
    title: "How we reply",
    note: "The rules we follow in every conversation.",
    fields: [
      { key: "approach", label: "Conversation approach", hint: "What to ask first, and when to bring up the product.", placeholder: "Pain point first. Ask about missed calls, slow lead response, manual follow-ups or appointment scheduling. Only introduce the product once they describe a matching problem.", rows: 4 },
      { key: "never", label: "Never", hint: "", placeholder: "Promise prices or discounts. Position it as a healthcare/HIPAA CRM.", rows: 2 },
      { key: "tone", label: "Tone", hint: "", placeholder: "Short, casual, no hype.", rows: 2 },
    ],
  },
  {
    title: "When someone is interested",
    note: "We send the demo link and hand the conversation to you.",
    fields: [
      { key: "demoUrl", label: "Demo or sign-up link", hint: "", placeholder: "https://sumoaicrm.com/demo" },
      { key: "callWhen", label: "When to offer a call with you", hint: "We ask what day and time works and hand it to you; we never book it ourselves.", placeholder: "Bigger teams, or anyone who needs help moving from HubSpot or GoHighLevel.", rows: 2 },
      { key: "handoffEmails", label: "Hand over to", hint: "Email of whoever takes over interested prospects. Separate several with commas.", placeholder: "darius@sumogrowth.com" },
    ],
  },
];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function PlaybookPage() {
  const { organisationId, workspaceId } = useWorkspace();
  const o = typeof organisationId === "string" ? organisationId : "";
  const w = typeof workspaceId === "string" ? workspaceId : "";
  const [form, setForm] = useState<Playbook>(EMPTY);
  const [saved, setSaved] = useState<Playbook>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    if (!o || !w) return;
    return onSnapshot(doc(db, "Organisation", o, "WorkSpace", w), (snap) => {
      const raw = (snap.data()?.replyPlaybook || {}) as Record<string, unknown>;
      const next = { ...EMPTY };
      (Object.keys(EMPTY) as (keyof Playbook)[]).forEach((k) => {
        const v = raw[k];
        next[k] = Array.isArray(v) ? v.join(", ") : typeof v === "string" ? v : "";
      });
      setSaved(next);
      setForm((current) => (JSON.stringify(current) === JSON.stringify(EMPTY) ? next : current));
      setLoading(false);
    }, () => setLoading(false));
  }, [o, w]);

  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const emails = form.handoffEmails.split(/[,;\s]+/).map((e) => e.trim()).filter(Boolean);
  const badEmail = emails.find((e) => !EMAIL.test(e));

  const save = async () => {
    if (!o || !w || saving) return;
    if (badEmail) { setError(`"${badEmail}" isn't a valid email.`); return; }
    setSaving(true);
    setError("");
    try {
      const clean = Object.fromEntries((Object.keys(EMPTY) as (keyof Playbook)[])
        .filter((k) => k !== "handoffEmails").map((k) => [k, form[k].trim()]));
      await setDoc(doc(db, "Organisation", o, "WorkSpace", w), {
        replyPlaybook: { ...clean, handoffEmails: emails.map((e) => e.toLowerCase()), updatedAt: serverTimestamp() },
      }, { merge: true });
      setJustSaved(true);
      window.setTimeout(() => setJustSaved(false), 2000);
    } catch (e) {
      setError((e as { message?: string })?.message || "Couldn't save. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="pb-page">
      <style>{CSS}</style>
      <div className="pb-shell">
        <header className="pb-head">
          <div>
            <h1>Playbook</h1>
            <p>How we reply to your prospects, and who takes over when someone is interested.</p>
          </div>
          <div className="pb-actions">
            {justSaved ? <span className="pb-saved"><Check size={14} /> Saved</span> : null}
            <button type="button" className="pb-btn" disabled={!dirty || saving} onClick={() => { setForm(saved); setError(""); }}>Discard</button>
            <button type="button" className="pb-btn pb-primary" disabled={!dirty || saving} onClick={() => void save()}>
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </header>

        {error ? <p className="pb-err" role="alert">{error}</p> : null}

        {loading ? <section className="pb-card pb-pad">Loading…</section> : SECTIONS.map((section) => (
          <section key={section.title} className="pb-card">
            <div className="pb-cardHead">
              <span className="pb-title">{section.title}</span>
              <span className="pb-note">{section.note}</span>
            </div>
            <div className="pb-fields">
              {section.fields.map((f) => (
                <label key={f.key} className="pb-row">
                  <span className="pb-label">
                    {f.label}
                    {f.hint ? <span className="pb-hint">{f.hint}</span> : null}
                  </span>
                  {f.rows ? (
                    <textarea className="pb-input" rows={f.rows} value={form[f.key]} placeholder={f.placeholder}
                      onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
                  ) : (
                    <input className="pb-input" value={form[f.key]} placeholder={f.placeholder}
                      onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
                  )}
                </label>
              ))}
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}

const CSS = `
.pb-page{background:#fff;color:#2a2a2f;min-height:100%}
.pb-page *{box-sizing:border-box}
.pb-shell{width:100%;padding:28px 32px 64px;display:flex;flex-direction:column;gap:16px}
.pb-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}
.pb-head h1{margin:0;font-size:24px;font-weight:600;letter-spacing:-.3px}
.pb-head p{margin:4px 0 0;font-size:14px;color:#8f8f91}
.pb-actions{display:flex;align-items:center;gap:8px}
.pb-saved{display:inline-flex;align-items:center;gap:4px;font-size:13px;color:#217d57}
.pb-btn{height:34px;padding:0 14px;border:0;border-radius:8px;background:#f6f6f6;color:#2a2a2f;font:inherit;font-size:13px;font-weight:500;cursor:pointer}
.pb-btn:hover{background:#ececec}.pb-btn:disabled{opacity:.5;cursor:default}
.pb-primary{background:#7856FF;color:#fff}.pb-primary:hover{background:#6845f0}
.pb-err{margin:0;font-size:13px;color:#bc452d}
.pb-card{border:1px solid #e9e9e9;border-radius:12px;background:#fff;overflow:hidden}
.pb-pad{padding:20px;font-size:14px;color:#626266}
.pb-cardHead{display:flex;flex-direction:column;gap:2px;padding:16px 20px;border-bottom:1px solid #f0f0f0}
.pb-title{font-size:14px;font-weight:600}
.pb-note{font-size:13px;color:#8f8f91}
.pb-fields{display:flex;flex-direction:column}
.pb-row{display:grid;grid-template-columns:240px minmax(0,1fr);gap:20px;padding:14px 20px;align-items:start}
.pb-row+.pb-row{border-top:1px solid #f4f4f4}
.pb-label{display:flex;flex-direction:column;gap:3px;padding-top:8px;font-size:13px;font-weight:500}
.pb-hint{font-size:12px;font-weight:400;color:#8f8f91;line-height:16px}
.pb-input{width:100%;padding:9px 12px;border:0;border-radius:8px;background:#f6f6f6;color:#2a2a2f;font:inherit;font-size:14px;line-height:20px;outline:0;resize:vertical}
.pb-input::placeholder{color:#b4b4b8}
.pb-input:focus{box-shadow:0 0 0 2px #7856FF55;background:#fff}
@media(max-width:760px){.pb-shell{padding:16px 16px 48px}.pb-row{grid-template-columns:1fr;gap:6px}.pb-label{padding-top:0}}
`;