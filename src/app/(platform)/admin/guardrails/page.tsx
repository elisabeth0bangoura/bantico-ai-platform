"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { Check, GripVertical, LockKeyhole, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";
import { useViewMode } from "../../useViewMode";

/**
 * Internal-only editing surface. Guardrails are stored as configuration, not
 * automatically enforced by other agents. Server functions must read these
 * settings when running, and Firestore rules must restrict this document to
 * Bantico's authorized internal administrators.
 *
 * Use Bantico's internal workspace, not whichever customer workspace the
 * operator is currently viewing.
 */
const BANTICO_CONTROL_ORG = "LuUuaL9YM31ZVwrbyWpj";
const BANTICO_CONTROL_WORKSPACE = "SqHlkmTgPE0LHIvFOgeB";

const EMPTY_GUARDRAILS = {
  general: "",
  customerEmailAgent: "",
  outreachAgent: "",
  escalation: "",
  autoApproveMinorCopyChanges: true,
  requireReviewForScopeChanges: true,
  requireReviewForCommercialPromises: true,
  // Enforced by functions/Agents/ReplyAgent.js before anything is drafted or sent.
  replyLimits: { perConversation: 4, perDay: 30, minDelayMinutes: 5 },
  spamDetection: { enabled: false, definition: "" },
  blocklist: { companies: "", domains: "", keywords: "" },
};

type GuardrailValues = typeof EMPTY_GUARDRAILS;
type RuleField = "general" | "customerEmailAgent" | "outreachAgent" | "escalation";
type ToggleField =
  | "autoApproveMinorCopyChanges"
  | "requireReviewForScopeChanges"
  | "requireReviewForCommercialPromises";

function textValue(value: unknown) {
  return typeof value === "string" ? value : "";
}

const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const rec = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function readGuardrails(data: Record<string, unknown>): GuardrailValues {
  const limits = rec(data.replyLimits);
  const spam = rec(data.spamDetection);
  const block = rec(data.blocklist);
  const d = EMPTY_GUARDRAILS;
  return {
    replyLimits: {
      perConversation: num(limits.perConversation, d.replyLimits.perConversation),
      perDay: num(limits.perDay, d.replyLimits.perDay),
      minDelayMinutes: num(limits.minDelayMinutes, d.replyLimits.minDelayMinutes),
    },
    spamDetection: { enabled: spam.enabled === true, definition: textValue(spam.definition) },
    blocklist: { companies: textValue(block.companies), domains: textValue(block.domains), keywords: textValue(block.keywords) },
    general: textValue(data.general),
    customerEmailAgent: textValue(data.customerEmailAgent),
    outreachAgent: textValue(data.outreachAgent),
    escalation: textValue(data.escalation),
    autoApproveMinorCopyChanges: data.autoApproveMinorCopyChanges !== false,
    requireReviewForScopeChanges: data.requireReviewForScopeChanges !== false,
    requireReviewForCommercialPromises: data.requireReviewForCommercialPromises !== false,
  };
}

type View = RuleField | "approvals" | "limits" | "spam" | "blocklist";

const SECTIONS: Array<{ field: RuleField; title: string; description: string; placeholder: string }> = [
  {
    field: "general",
    title: "General rules",
    description: "Boundaries for everything we write on a customer's behalf.",
    placeholder: "e.g. Be accurate, represent the customer's business faithfully, and never invent testimonials or results.",
  },
  {
    field: "customerEmailAgent",
    title: "Customer emails",
    description: "How we answer customers who ask for campaign changes.",
    placeholder: "e.g. Adjust follow-up wording or tone when a customer asks. Confirm the update by email. Escalate changes to targeting, outreach volume, or price.",
  },
  {
    field: "outreachAgent",
    title: "Outreach",
    description: "Boundaries for messages, follow-ups and contact handling.",
    placeholder: "e.g. Use approved campaign facts. Don't guarantee replies, meetings, or sales. Respect outreach pauses and account sending limits.",
  },
  {
    field: "escalation",
    title: "Escalation",
    description: "Situations that go to the Bantico team.",
    placeholder: "e.g. Send requests involving refunds, new campaign scopes, legal complaints, or billing disputes for human review.",
  },
];

const TOGGLES: Array<{ field: ToggleField; title: string; description: string }> = [
  {
    field: "autoApproveMinorCopyChanges",
    title: "Allow minor message adjustments",
    description: "Tone or follow-up wording may change within the approved order without review.",
  },
  {
    field: "requireReviewForScopeChanges",
    title: "Review changes to campaign scope",
    description: "New audiences, order quantities, channels or other paid scope changes need internal approval.",
  },
  {
    field: "requireReviewForCommercialPromises",
    title: "Review promises and financial commitments",
    description: "Guarantees, refund promises and unapproved discounts always go to the team.",
  },
];

function Switch({ checked, disabled, onChange, label }: { checked: boolean; disabled?: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
      className="gr-switch" data-on={checked || undefined} onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}

export default function GuardrailsPage() {
  const { user, isInternalAdmin, loading: workspaceLoading } = useWorkspace();
  const { viewAsCustomer } = useViewMode();
  const authorized = Boolean(user && isInternalAdmin && !viewAsCustomer);

  const guardrailsDoc = useMemo(
    () => doc(db, "Organisation", BANTICO_CONTROL_ORG, "WorkSpace", BANTICO_CONTROL_WORKSPACE, "BanticoControlCenter", "agentGuardrails"),
    [],
  );

  const [values, setValues] = useState<GuardrailValues>({ ...EMPTY_GUARDRAILS });
  const [initial, setInitial] = useState<GuardrailValues>({ ...EMPTY_GUARDRAILS });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [view, setView] = useState<View>("general");

  // Left panel: collapsible + resizable, remembered per browser.
  const [sideOpen, setSideOpen] = useState(true);
  const [sideW, setSideW] = useState(320);
  const [dragging, setDragging] = useState(false);
  const savedTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    try {
      const w = Number(localStorage.getItem("gr.sideW"));
      if (w >= 240 && w <= 560) setSideW(w);
      if (localStorage.getItem("gr.sideOpen") === "0") setSideOpen(false);
    } catch { /* storage unavailable */ }
  }, []);
  useEffect(() => {
    try { localStorage.setItem("gr.sideW", String(sideW)); localStorage.setItem("gr.sideOpen", sideOpen ? "1" : "0"); } catch { /* ignore */ }
  }, [sideW, sideOpen]);
  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sideW;
    setDragging(true);
    const move = (ev: PointerEvent) => setSideW(Math.min(560, Math.max(240, startW + ev.clientX - startX)));
    const up = () => { setDragging(false); window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  useEffect(() => {
    if (workspaceLoading) return;
    if (!authorized) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError("");
    getDoc(guardrailsDoc)
      .then((snapshot) => {
        if (cancelled) return;
        const next = snapshot.exists() ? readGuardrails(snapshot.data()) : { ...EMPTY_GUARDRAILS };
        setValues(next);
        setInitial(next);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "Could not load the guardrails.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [authorized, guardrailsDoc, workspaceLoading]);

  useEffect(() => () => window.clearTimeout(savedTimer.current), []);

  const dirty = JSON.stringify(values) !== JSON.stringify(initial);

  function update<K extends keyof GuardrailValues>(field: K, next: GuardrailValues[K]) {
    setValues((current) => ({ ...current, [field]: next }));
    setSaved(false);
    setError("");
  }

  const setLimit = (k: keyof GuardrailValues["replyLimits"], v: string) => {
    const n = Math.max(0, Math.round(Number(v) || 0));
    update("replyLimits", { ...values.replyLimits, [k]: n });
  };

  async function saveGuardrails() {
    if (!authorized || saving || loading || !dirty) return;
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      await setDoc(guardrailsDoc, { ...values, updatedAt: serverTimestamp(), updatedBy: user?.uid ?? null, schemaVersion: 1 }, { merge: true });
      setInitial(values);
      setSaved(true);
      window.clearTimeout(savedTimer.current);
      savedTimer.current = window.setTimeout(() => setSaved(false), 2000);
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : "Could not save the guardrails.");
    } finally {
      setSaving(false);
    }
  }

  if (workspaceLoading) {
    return (
      <div className="gr-page"><style>{CSS}</style>
        <div className="gr-main"><div className="gr-content"><div className="gr-card gr-pad"><span className="gr-skel" /><span className="gr-skel gr-skelShort" /></div></div></div>
      </div>
    );
  }

  if (!authorized) {
    return (
      <div className="gr-page gr-center"><style>{CSS}</style>
        <div className="gr-card gr-locked">
          <LockKeyhole size={16} />
          <span className="gr-title">Internal access only</span>
          <span className="gr-note">Guardrails are only available to the Bantico team in Admin view.</span>
          <Link href="/dashboard" className="gr-btn">Return to dashboard</Link>
        </div>
      </div>
    );
  }

  const views: { id: View; title: string; description: string; meta: string }[] = [
    ...SECTIONS.map((s) => ({ id: s.field as View, title: s.title, description: s.description, meta: values[s.field].trim() ? "set" : "empty" })),
    { id: "limits", title: "Reply limits", description: "How many replies we send on our own, and how fast.",
      meta: `${values.replyLimits.perDay}/day` },
    { id: "spam", title: "Spam detection", description: "Stop conversations that are spam instead of answering them.",
      meta: values.spamDetection.enabled ? "on" : "off" },
    { id: "blocklist", title: "Blocklist", description: "Companies and domains we never reply to, and words that always go to the team.",
      meta: String([values.blocklist.companies, values.blocklist.domains].join("\n").split(/[\n,]+/).filter((x) => x.trim()).length) },
    { id: "approvals", title: "Approval rules", description: "What we may handle alone and what needs a team member.",
      meta: `${TOGGLES.filter((t) => values[t.field]).length}/${TOGGLES.length}` },
  ];
  const active = views.find((v) => v.id === view) || views[0];
  const section = SECTIONS.find((s) => s.field === active.id);

  return (
    <div className="gr-page" data-dragging={dragging || undefined}>
      <style>{CSS}</style>

      {sideOpen ? (
        <>
          <aside className="gr-side" style={{ width: sideW, flexBasis: sideW }}>
            <div className="gr-sideHead">
              <p className="gr-sideTitle">Guardrails</p>
              <span className="gr-pill">Internal</span>
            </div>
            <div className="gr-group">
              <p className="gr-groupTitle">Sections</p>
              <div className="gr-list">
                {views.map((v) => (
                  <button key={v.id} type="button" className="gr-listItem" data-active={v.id === active.id || undefined} onClick={() => setView(v.id)}>
                    <span>{v.title}</span>
                    <span className="gr-mono" data-empty={v.meta === "empty" || undefined}>{v.meta}</span>
                  </button>
                ))}
              </div>
            </div>
          </aside>
          <div className="gr-sep" role="separator" aria-orientation="vertical" aria-label="Resize panel"
            aria-valuemin={240} aria-valuemax={560} aria-valuenow={sideW} onPointerDown={startResize}>
            <span className="gr-grip"><GripVertical size={10} /></span>
          </div>
        </>
      ) : null}

      <div className="gr-main">
        <div className="gr-bar">
          <button type="button" className="gr-ghost" aria-label={sideOpen ? "Hide sections" : "Show sections"}
            title={sideOpen ? "Hide sections" : "Show sections"} onClick={() => setSideOpen((v) => !v)}>
            {sideOpen ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
          </button>
          <span className="gr-barDiv" />
          <div className="gr-barText">
            <span className="gr-barTitle">{active.title}</span>
            <span className="gr-barNote">{active.description}</span>
          </div>
          <div className="gr-actions">
            {saved && !dirty ? <span className="gr-saved"><Check size={13} /> Saved</span> : null}
            <button type="button" className="gr-btn" disabled={!dirty || saving} onClick={() => { setValues(initial); setError(""); }}>Discard</button>
            <button type="button" className="gr-btn gr-primary" disabled={!dirty || saving || loading} onClick={() => void saveGuardrails()}>
              {saving ? "Saving…" : "Save changes"}
            </button>
          </div>
        </div>

        <div className="gr-content">
          {error ? (
            <div className="gr-alert" role="alert">
              <span>{error}</span>
              <button type="button" aria-label="Dismiss" onClick={() => setError("")}><X size={13} /></button>
            </div>
          ) : null}

          {loading ? (
            <div className="gr-card gr-pad"><span className="gr-skel" /><span className="gr-skel" /><span className="gr-skel gr-skelShort" /></div>
          ) : section ? (
            <div className="gr-card">
              <label className="gr-row" htmlFor={`guardrail-${section.field}`}>
                <span className="gr-label">
                  Rules
                  <span className="gr-hint">One rule per line works best. Applies to every customer.</span>
                </span>
                <textarea id={`guardrail-${section.field}`} className="gr-input" rows={8} style={{ height: 256 }} value={values[section.field]}
                  placeholder={section.placeholder} disabled={saving}
                  onChange={(e) => update(section.field, e.target.value)} />
              </label>
            </div>
          ) : active.id === "limits" ? (
            <div className="gr-card">
              <div className="gr-row gr-inlineRow">
                <span className="gr-label">
                  Replies sent on our own
                  <span className="gr-hint">After this many, new replies wait as drafts for a team member.</span>
                </span>
                <div className="gr-inline">
                  <span>Up to</span>
                  <input className="gr-input gr-num" type="number" min={0} max={50} value={values.replyLimits.perConversation}
                    onChange={(e) => setLimit("perConversation", e.target.value)} />
                  <span>per conversation and</span>
                  <input className="gr-input gr-num" type="number" min={0} max={500} value={values.replyLimits.perDay}
                    onChange={(e) => setLimit("perDay", e.target.value)} />
                  <span>per customer per day.</span>
                </div>
              </div>
              <div className="gr-row gr-inlineRow">
                <span className="gr-label">
                  Wait before replying
                  <span className="gr-hint">Plus a random 0–20 minutes so replies don&apos;t look instant.</span>
                </span>
                <div className="gr-inline">
                  <span>At least</span>
                  <input className="gr-input gr-num" type="number" min={0} max={240} value={values.replyLimits.minDelayMinutes}
                    onChange={(e) => setLimit("minDelayMinutes", e.target.value)} />
                  <span>minutes after their message.</span>
                </div>
              </div>
            </div>
          ) : active.id === "spam" ? (
            <div className="gr-card">
              <div className="gr-row gr-toggleRow">
                <span className="gr-label">
                  Spam detection
                  <span className="gr-hint">Checks every incoming message. Spam is not answered and the contact is stopped.</span>
                </span>
                <Switch checked={values.spamDetection.enabled} disabled={saving} label="Spam detection"
                  onChange={(v) => update("spamDetection", { ...values.spamDetection, enabled: v })} />
              </div>
              <label className="gr-row" htmlFor="guardrail-spam">
                <span className="gr-label">
                  What counts as spam
                  <span className="gr-hint gr-count">{values.spamDetection.definition.length} / 2000</span>
                </span>
                <textarea id="guardrail-spam" className="gr-input" style={{ height: 160 }} maxLength={2000}
                  value={values.spamDetection.definition} disabled={saving || !values.spamDetection.enabled}
                  placeholder="e.g. Profanity or insults, scams, unrelated promotions, random keyboard mashing or emoji-only messages."
                  onChange={(e) => update("spamDetection", { ...values.spamDetection, definition: e.target.value })} />
              </label>
            </div>
          ) : active.id === "blocklist" ? (
            <div className="gr-card">
              {([
                ["companies", "Companies", "We never reply to people from these companies. One per line.", "Acme Inc\nCompetitor GmbH"],
                ["domains", "Domains", "Email or website domains. Subdomains are included.", "acme.com\ncompetitor.io"],
                ["keywords", "Always hand over when a message mentions", "Words or phrases that always go to the team instead of an automatic reply.", "lawyer\nGDPR\nrefund"],
              ] as const).map(([k, title, hint, ph]) => (
                <label key={k} className="gr-row" htmlFor={`guardrail-block-${k}`}>
                  <span className="gr-label">
                    {title}
                    <span className="gr-hint">{hint}</span>
                  </span>
                  <textarea id={`guardrail-block-${k}`} className="gr-input" style={{ height: 120 }} value={values.blocklist[k]}
                    placeholder={ph} disabled={saving}
                    onChange={(e) => update("blocklist", { ...values.blocklist, [k]: e.target.value })} />
                </label>
              ))}
            </div>
          ) : (
            <div className="gr-card">
              {TOGGLES.map((t) => (
                <div key={t.field} className="gr-row gr-toggleRow">
                  <span className="gr-label">
                    {t.title}
                    <span className="gr-hint">{t.description}</span>
                  </span>
                  <Switch checked={values[t.field]} disabled={saving} label={t.title} onChange={(v) => update(t.field, v)} />
                </div>
              ))}
            </div>
          )}

          <p className="gr-foot">
            Applies to every customer. LinkedIn and Reddit replies read these rules within 5 minutes of saving; keep this
            document restricted to internal admins in Firestore rules.
          </p>
        </div>
      </div>
    </div>
  );
}

const CSS = `
.gr-page{--gr-fg:#171717;--gr-light:#464646;--gr-lighter:#696969;--gr-muted:#8f8f8f;--gr-border:rgba(0,0,0,.08);--gr-control:#dfdfdf;--gr-accent:rgba(0,0,0,.04);--gr-lav:#b5a5f2;--gr-lavh:#a897ec;--gr-green:#3ecf8e;--gr-mono:"Source Code Pro",ui-monospace,Menlo,monospace;
  display:flex;height:calc(100vh - 48px);min-height:0;overflow:hidden;background:#fff;color:var(--gr-fg);font-family:var(--font-inter,"Inter"),ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:13px;line-height:1.5;font-weight:450;-webkit-font-smoothing:antialiased}
.gr-page *{box-sizing:border-box}
.gr-center{align-items:center;justify-content:center}
.gr-side{flex:0 0 320px;width:320px;height:100%;overflow-y:auto;display:flex;flex-direction:column}
.gr-sideHead{display:flex;align-items:center;gap:8px;height:48px;flex:none;padding:0 16px;border-bottom:1px solid var(--gr-border)}
.gr-sideTitle{margin:0;font-size:18px;line-height:28px;color:var(--gr-fg)}
.gr-pill{display:inline-flex;align-items:center;height:16px;padding:0 5.5px;border:1px solid rgba(0,0,0,.15);border-radius:999px;font-size:9px;line-height:1;font-weight:500;letter-spacing:.07em;text-transform:uppercase;color:var(--gr-light);background:#fff}
.gr-group{padding:12px 8px 24px}
.gr-groupTitle{margin:0;padding:8px;font-size:13px;font-weight:500;color:var(--gr-fg)}
.gr-list{margin:4px;border:1px solid var(--gr-border);border-radius:6px;overflow:hidden}
.gr-listItem{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;height:36px;padding:0 10px;border:0;border-bottom:1px solid var(--gr-border);background:#fff;font:inherit;font-size:12px;color:rgba(23,23,23,.7);text-align:left;cursor:pointer}
.gr-listItem:last-child{border-bottom:0}
.gr-listItem:hover{background:rgba(0,0,0,.02);color:var(--gr-fg)}
.gr-listItem[data-active]{color:var(--gr-fg);font-weight:500;box-shadow:inset 2px 0 0 var(--gr-fg)}
.gr-mono{font-family:var(--gr-mono);font-size:12px;font-weight:400;color:var(--gr-lighter)}
.gr-mono[data-empty]{color:#b0b0b0}
.gr-sep{position:relative;flex:none;width:1px;background:var(--gr-border);cursor:col-resize;touch-action:none}
.gr-sep::after{content:"";position:absolute;inset:0 -3px}
.gr-sep:hover,.gr-page[data-dragging] .gr-sep{background:rgba(0,0,0,.2)}
.gr-grip{position:absolute;z-index:2;top:50%;left:50%;transform:translate(-50%,-50%);display:flex;align-items:center;justify-content:center;width:12px;height:16px;border:1px solid var(--gr-border);border-radius:2px;background:#fff;color:var(--gr-lighter);opacity:0;transition:opacity .2s}
.gr-sep:hover .gr-grip,.gr-page[data-dragging] .gr-grip{opacity:1}
.gr-page[data-dragging]{cursor:col-resize;user-select:none}
.gr-main{flex:1;min-width:0;height:100%;overflow-y:auto;display:flex;flex-direction:column}
.gr-bar{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:12px;min-height:48px;flex:none;padding:8px 40px 8px 8px;background:#fff;border-bottom:1px solid var(--gr-border)}
.gr-ghost{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;flex:none;border:0;border-radius:6px;background:transparent;color:var(--gr-lighter);cursor:pointer}
.gr-ghost:hover{background:var(--gr-accent);color:var(--gr-fg)}
.gr-barDiv{align-self:stretch;width:1px;margin:-8px 4px;background:var(--gr-border)}
.gr-barText{flex:1;display:flex;align-items:baseline;gap:10px;min-width:0;padding-left:8px}
.gr-barTitle{font-size:13px;font-weight:500;white-space:nowrap}
.gr-barNote{font-size:12px;color:var(--gr-lighter);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gr-actions{display:flex;align-items:center;gap:8px}
.gr-saved{display:inline-flex;align-items:center;gap:4px;font-size:12px;color:#1f7a52}
.gr-btn{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 10px;border:1px solid var(--gr-control);border-radius:6px;background:#fff;color:var(--gr-fg);font:inherit;font-size:12px;font-weight:450;cursor:pointer;white-space:nowrap;text-decoration:none;box-shadow:0 1px 2px rgba(0,0,0,.05)}
.gr-btn:hover:not(:disabled){background:var(--gr-accent)}
.gr-btn:disabled{opacity:.5;cursor:default}
.gr-primary{background:var(--gr-lav);border-color:#a393ec}
.gr-primary:hover:not(:disabled){background:var(--gr-lavh)}
.gr-content{display:flex;flex-direction:column;gap:16px;padding:24px 40px 120px}
.gr-alert{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 12px;border:1px solid rgba(188,69,45,.3);border-radius:8px;font-size:13px;color:#bc452d}
.gr-alert button{border:0;background:none;color:inherit;cursor:pointer;display:inline-flex;padding:2px}
.gr-card{border:1px solid var(--gr-border);border-radius:10.67px;background:#fff}
.gr-pad{padding:16px;display:flex;flex-direction:column;gap:10px}
.gr-locked{display:flex;flex-direction:column;align-items:flex-start;gap:6px;width:min(400px,calc(100% - 32px));padding:20px;color:var(--gr-light)}
.gr-locked .gr-btn{margin-top:8px}
.gr-title{font-size:13px;font-weight:500;color:var(--gr-fg)}
.gr-note{font-size:13px;color:var(--gr-lighter)}
.gr-skel{display:block;height:12px;border-radius:4px;background:rgba(0,0,0,.06);animation:gr-pulse 1.4s ease infinite}
.gr-skelShort{width:40%}
@keyframes gr-pulse{50%{opacity:.5}}
.gr-row{display:grid;grid-template-columns:minmax(180px,30%) minmax(0,1fr);gap:24px;padding:16px;align-items:start}
.gr-row+.gr-row{border-top:1px solid var(--gr-border)}
.gr-toggleRow{grid-template-columns:minmax(0,1fr) auto;align-items:center}
.gr-label{display:flex;flex-direction:column;gap:2px;padding-top:7px;font-size:13px;color:var(--gr-light)}
.gr-toggleRow .gr-label{padding-top:0}
.gr-hint{font-size:12px;color:var(--gr-muted);line-height:16px}
.gr-input{width:100%;min-height:34px;padding:7px 10px;border:1px solid var(--gr-control);border-radius:6px;background:#fff;color:var(--gr-fg);font:inherit;font-size:13px;line-height:20px;outline:0;resize:none;overflow-y:auto}
.gr-input::placeholder{color:#a8a8a8}
.gr-input:focus{border-color:var(--gr-lav);box-shadow:0 0 0 3px rgba(181,165,242,.3)}
.gr-switch{position:relative;width:34px;height:20px;flex:none;border:0;border-radius:999px;background:#d9d9d9;cursor:pointer;transition:background .15s;padding:0}
.gr-switch span{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.2);transition:transform .15s}
.gr-switch[data-on]{background:var(--gr-green)}
.gr-switch[data-on] span{transform:translateX(14px)}
.gr-switch:disabled{opacity:.5;cursor:default}
.gr-switch:focus-visible{outline:0;box-shadow:0 0 0 3px rgba(181,165,242,.45)}
.gr-foot{margin:0;font-size:12px;color:var(--gr-muted)}
.gr-inline{display:flex;align-items:center;flex-wrap:wrap;gap:8px;font-size:13px;color:var(--gr-light)}
.gr-num{width:72px;text-align:center;-moz-appearance:textfield}
.gr-num::-webkit-outer-spin-button,.gr-num::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
.gr-inlineRow{align-items:center}
.gr-count{font-family:var(--gr-mono)}
.gr-input:disabled{color:var(--gr-lighter)}
@media(max-width:900px){.gr-page{flex-direction:column;height:auto;overflow:visible}.gr-side{width:auto!important;flex:none;height:auto;border-bottom:1px solid var(--gr-border)}.gr-sep{display:none}.gr-main{height:auto;overflow:visible}.gr-bar{padding:8px 16px 8px 8px;flex-wrap:wrap}.gr-content{padding:16px 16px 80px}.gr-row{grid-template-columns:1fr;gap:6px}.gr-label{padding-top:0}}
`;