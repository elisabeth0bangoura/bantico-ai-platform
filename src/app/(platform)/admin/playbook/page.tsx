"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { collection, doc, getDocs, limit, onSnapshot, query, serverTimestamp, setDoc, where } from "firebase/firestore";
import { Check, ChevronsUpDown, Mail, GripVertical, Loader2, PanelLeftClose, PanelLeftOpen, Plus, RotateCcw, Send, Sparkles, Trash2, X } from "lucide-react";
import { db, functions } from "@/lib/firebaseClient";
import { httpsCallable } from "firebase/functions";
import { useWorkspace } from "../../WorkspaceContext";

/**
 * Playbook: how we reply to prospects for this customer, and who takes over
 * when someone is interested. Saved on WorkSpace.replyPlaybook and read by
 * functions/Agents/ReplyAgent.js.
 *
 * "Generate draft" writes WorkSpace.replyPlaybookRequest; the backend drafts the
 * playbook from the website, order and the optional note, and saves it as a new
 * draft version. Reply settings live in replyPlaybook.settings per channel.
 */

type Playbook = {
  // instructions (WorkSpace.replyPlaybook.instructions.*)
  businessContext: string;
  role: string;
  language: string;
  formatting: string;
  // voice (replyPlaybook.voice, mirrored to legacy tone)
  voice: string;
  product: string;
  oneLiner: string;
  targetCustomers: string;
  doNotPitch: string;
  approach: string;
  demoUrl: string;
  callWhen: string;
  never: string;
  handoffEmails: string;
};
type Procedure = { when: string; do: string };

type Channel = "linkedin" | "reddit" | "email";
type Length = "short" | "medium" | "long";
type ChannelSettings = { creativity: number; length: Length; language: string; delayMinMinutes: number; delayMaxMinutes: number };
type Settings = Record<Channel, ChannelSettings>;
type Form = { fields: Playbook; procedures: Procedure[]; settings: Settings };

const EMPTY: Playbook = {
  businessContext: "", role: "", language: "", formatting: "", voice: "",
  product: "", oneLiner: "", targetCustomers: "", doNotPitch: "", approach: "",
  demoUrl: "", callWhen: "", never: "", handoffEmails: "",
};
const INSTRUCTION_KEYS = ["businessContext", "role", "language", "formatting"] as const;

const DEFAULT_CHANNEL: ChannelSettings = { creativity: 0.3, length: "short", language: "", delayMinMinutes: 15, delayMaxMinutes: 90 };
// "Reply after" choices (minutes). Each reply waits a random time in between.
const DELAYS: { value: number; label: string }[] = [
  { value: 2, label: "2 min" }, { value: 3, label: "3 min" }, { value: 5, label: "5 min" }, { value: 10, label: "10 min" }, { value: 15, label: "15 min" }, { value: 30, label: "30 min" },
  { value: 45, label: "45 min" }, { value: 60, label: "1 hour" }, { value: 90, label: "1.5 hours" }, { value: 120, label: "2 hours" },
  { value: 180, label: "3 hours" }, { value: 240, label: "4 hours" }, { value: 360, label: "6 hours" }, { value: 480, label: "8 hours" },
  { value: 720, label: "12 hours" }, { value: 1440, label: "24 hours" },
];
const CHANNELS: { key: Channel; label: string; note?: string }[] = [
  { key: "linkedin", label: "LinkedIn" },
  { key: "reddit", label: "Reddit" },
  { key: "email", label: "Email", note: "Used once email replies are switched on for this workspace." },
];
const LENGTHS: { key: Length; label: string; hint: string }[] = [
  { key: "short", label: "Short", hint: "1–2 sentences" },
  { key: "medium", label: "Medium", hint: "2–4 sentences" },
  { key: "long", label: "Long", hint: "A short paragraph" },
];
const LANGUAGES = ["", "English", "German", "French", "Spanish", "Dutch", "Italian", "Portuguese"];

const emptyForm = (): Form => ({
  fields: { ...EMPTY },
  procedures: [],
  settings: { linkedin: { ...DEFAULT_CHANNEL }, reddit: { ...DEFAULT_CHANNEL }, email: { ...DEFAULT_CHANNEL } },
});

type Field = { key: keyof Playbook; label: string; hint: string; placeholder: string; rows?: number };
type ViewId = "instructions" | "procedures" | "voice" | "handoff" | "test";

const VIEWS: { id: ViewId; title: string; note: string; groups: { title: string; fields: Field[] }[] }[] = [
  {
    id: "instructions",
    title: "Instructions",
    note: "What the business does and how replies are written.",
    groups: [
      {
        title: "General",
        fields: [
          { key: "businessContext", label: "Business context", hint: "What they sell, to whom, and the goal of the outreach.", placeholder: "Sumo builds a CRM for small B2B teams. Outreach goal: book demos with founders of 5–25 person agencies.", rows: 3 },
          { key: "role", label: "Role", hint: "Who we are in the conversation.", placeholder: "Reply on behalf of the founder. Continue relevant conversations and spot real buying interest. Not a support desk.", rows: 3 },
          { key: "language", label: "Language", hint: "", placeholder: "Reply in the prospect's language.", rows: 2 },
          { key: "formatting", label: "Formatting", hint: "", placeholder: "Short DM style, 2–3 sentences. No em dashes, no bullet points, no sales clichés.", rows: 2 },
        ],
      },
      {
        title: "Product",
        fields: [
          { key: "product", label: "Product name", hint: "", placeholder: "Sumo CRM" },
          { key: "oneLiner", label: "In one sentence", hint: "Plain words, the way you'd say it to a customer.", placeholder: "The CRM that follows up with every lead for you.", rows: 2 },
          { key: "targetCustomers", label: "Who it's for", hint: "", placeholder: "B2B SaaS, marketing agencies, IT services and MSPs with 5–25 employees.", rows: 2 },
          { key: "doNotPitch", label: "Don't pitch to", hint: "We close the conversation politely instead.", placeholder: "Companies that built their own CRM.", rows: 2 },
          { key: "never", label: "Never say", hint: "This customer's own restrictions.", placeholder: "Promise prices or discounts.", rows: 2 },
        ],
      },
    ],
  },
  {
    id: "procedures",
    title: "Procedures",
    note: "When something happens in a conversation, what we do next.",
    groups: [
      {
        title: "Approach",
        fields: [
          { key: "approach", label: "Conversation approach", hint: "What to ask first, and when to bring up the product.", placeholder: "Pain point first. Ask about missed calls, slow lead response or manual follow-ups. Only introduce the product once they describe a matching problem.", rows: 4 },
        ],
      },
    ],
  },
  {
    id: "voice",
    title: "Voice",
    note: "How replies sound, so they read like the customer.",
    groups: [
      {
        title: "Voice",
        fields: [
          { key: "voice", label: "Speaking style", hint: "Tone, formality and words they use. What we say comes from Instructions and Procedures.", placeholder: "Friendly and direct, plain words. Lowercase is fine on Reddit. Says \"we\" not \"I\". Never sounds salesy.", rows: 5 },
        ],
      },
    ],
  },
  {
    id: "handoff",
    title: "Handoff",
    note: "We send the demo link and hand interested prospects to the customer.",
    groups: [
      {
        title: "When someone is interested",
        fields: [
          { key: "demoUrl", label: "Demo or sign-up link", hint: "", placeholder: "https://example.com/demo" },
          { key: "callWhen", label: "When to offer a call", hint: "We ask what day and time works and hand it over; we never book it ourselves.", placeholder: "Bigger teams, or anyone moving from another CRM.", rows: 2 },
          { key: "handoffEmails", label: "Hand over to", hint: "Who takes over interested prospects. Separate several with commas.", placeholder: "you@company.com" },
        ],
      },
    ],
  },
];
const VIEW_IDS = [...VIEWS.map((v) => v.id), "test"] as string[];

// Test chat: you write as the prospect, we answer like the live LinkedIn replies.
type ChatMsg = { from: "us" | "them"; text: string; note?: string; tone?: "handoff" | "stop" | "interested" };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GEN_TIMEOUT_MS = 4 * 60 * 1000;

const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

function settingsFrom(raw: unknown): Settings {
  const s = (raw && typeof raw === "object" ? raw : {}) as Record<string, Record<string, unknown> | undefined>;
  const one = (c: Channel): ChannelSettings => {
    const r = s[c] || {};
    const length = r.length === "medium" || r.length === "long" ? r.length : "short";
    return {
      creativity: Math.min(1, Math.max(0, num(r.creativity, DEFAULT_CHANNEL.creativity))),
      length,
      language: typeof r.language === "string" ? r.language : "",
      delayMinMinutes: Math.min(1440, Math.max(0, num(r.delayMinMinutes, DEFAULT_CHANNEL.delayMinMinutes))),
      delayMaxMinutes: Math.min(1440, Math.max(0, num(r.delayMaxMinutes, DEFAULT_CHANNEL.delayMaxMinutes))),
    };
  };
  return { linkedin: one("linkedin"), reddit: one("reddit"), email: one("email") };
}

/** White dropdown card instead of the native OS menu. */
function Dropdown({ value, options, onChange }: {
  value: string; options: { value: string; label: string }[]; onChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState(0);
  const [up, setUp] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const current = options.find((o) => o.value === value) || options[0];

  useEffect(() => {
    if (!open) return;
    setHover(Math.max(0, options.findIndex((o) => o.value === value)));
    const r = ref.current?.getBoundingClientRect();
    setUp(Boolean(r && window.innerHeight - r.bottom < 280 && r.top > window.innerHeight - r.bottom));
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open, options, value]);

  const pick = (v: string) => { onChange(v); setOpen(false); };

  return (
    <div ref={ref} className="pb-dd">
      <button
        type="button"
        className="pb-input pb-ddBtn"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "Escape") { setOpen(false); return; }
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!open) { setOpen(true); return; }
            setHover((h) => (h + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
          }
          if (e.key === "Enter" && open) { e.preventDefault(); pick(options[hover].value); }
        }}
      >
        <span>{current?.label}</span>
        <ChevronsUpDown size={13} />
      </button>
      {open ? (
        <ul className="pb-ddMenu" data-up={up || undefined} role="listbox">
          {options.map((o, i) => (
            <li
              key={o.value || "_"}
              role="option"
              aria-selected={o.value === value}
              className="pb-ddItem"
              data-hover={i === hover || undefined}
              onMouseEnter={() => setHover(i)}
              onMouseDown={(e) => { e.preventDefault(); pick(o.value); }}
            >
              <span>{o.label}</span>
              {o.value === value ? <Check size={13} /> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * Stepped pill slider (visitors.now style): filled pill, round thumb, dots for
 * the remaining steps. Drag, click a step, or use the arrow keys.
 */
function StepSlider({ value, max, label, onChange }: { value: number; max: number; label: string; onChange: (v: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(false);
  const steps = max + 1;
  const frac = (i: number) => (i + 1) / steps;
  const clamp = (v: number) => Math.min(max, Math.max(0, v));
  const fromX = (clientX: number) => {
    const el = ref.current;
    if (!el) return value;
    const r = el.getBoundingClientRect();
    const usable = Math.max(1, r.width - 40);
    return clamp(Math.round(((clientX - r.left - 20) / usable) * steps - 1));
  };
  const set = (v: number) => { if (v !== value) onChange(v); };
  const f = frac(value);
  return (
    <div
      ref={ref}
      className="pb-step"
      onPointerDown={(e) => {
        (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
        setActive(true);
        set(fromX(e.clientX));
      }}
      onPointerMove={(e) => { if (active) set(fromX(e.clientX)); }}
      onPointerUp={() => setActive(false)}
      onPointerCancel={() => setActive(false)}
    >
      {Array.from({ length: steps }, (_, i) => i > value ? (
        <span key={i} className="pb-stepDot" style={{ left: `calc(${frac(i) * 100}% - ${frac(i) * 40}px + 20px)` }} />
      ) : null)}
      <div className="pb-stepRow">
        <div className="pb-stepFill" style={{ width: `calc(${f * 100}% - ${f * 40}px)` }} />
        <div
          className="pb-stepThumb"
          data-active={active || undefined}
          tabIndex={0}
          role="slider"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={max}
          aria-valuenow={value}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" || e.key === "ArrowUp") { e.preventDefault(); set(clamp(value + 1)); }
            if (e.key === "ArrowLeft" || e.key === "ArrowDown") { e.preventDefault(); set(clamp(value - 1)); }
            if (e.key === "Home") { e.preventDefault(); set(0); }
            if (e.key === "End") { e.preventDefault(); set(max); }
          }}
        />
        <div className="pb-stepRest" style={{ width: `calc(${(1 - f) * 100}% - ${(1 - f) * 40}px)` }} />
      </div>
    </div>
  );
}

const creativityLabel = (v: number) => (v < 0.34 ? "Reserved" : v > 0.66 ? "Creative" : "Balanced");

function PlaybookInner() {
  const { organisationId, workspaceId } = useWorkspace();
  const o = typeof organisationId === "string" ? organisationId : "";
  const w = typeof workspaceId === "string" ? workspaceId : "";
  const [form, setForm] = useState<Form>(emptyForm);
  const [saved, setSaved] = useState<Form>(emptyForm);
  const savedRef = useRef<Form>(emptyForm());
  // True only after the user typed or clicked something; snapshots never overwrite that.
  const editedRef = useRef(false);
  const [meta, setMeta] = useState({ status: "", version: 0, hasContent: false });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [justSaved, setJustSaved] = useState(false);
  const [channel, setChannel] = useState<Channel>("linkedin");
  const params = useSearchParams();
  const urlView = params.get("view") || "";
  const [view, setViewState] = useState<ViewId>(VIEW_IDS.includes(urlView) ? (urlView as ViewId) : "instructions");
  useEffect(() => { if (VIEW_IDS.includes(urlView)) setViewState(urlView as ViewId); }, [urlView]);
  const setView = (id: ViewId) => {
    setViewState(id);
    try { window.history.replaceState(null, "", `${window.location.pathname}?view=${id}`); } catch { /* ignore */ }
  };
  // Team test: email the new-customer review to me; my reply updates this playbook.
  const [testing, setTesting] = useState(false);
  const [testNote, setTestNote] = useState("");
  // Left panel: collapsible and resizable like Supabase Logs; remembered per browser.
  const [sideOpen, setSideOpen] = useState(true);
  const [sideW, setSideW] = useState(320);
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    try {
      const w = Number(localStorage.getItem("pb.sideW"));
      if (w >= 240 && w <= 560) setSideW(w);
      if (localStorage.getItem("pb.sideOpen") === "0") setSideOpen(false);
    } catch { /* storage unavailable */ }
  }, []);
  useEffect(() => {
    try { localStorage.setItem("pb.sideW", String(sideW)); localStorage.setItem("pb.sideOpen", sideOpen ? "1" : "0"); } catch { /* ignore */ }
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

  // Draft generation
  const [gen, setGen] = useState<{ at: number; fromVersion: number } | null>(null);
  const genRef = useRef(gen);
  genRef.current = gen;

  useEffect(() => {
    if (!o || !w) return;
    return onSnapshot(doc(db, "Organisation", o, "WorkSpace", w), (snap) => {
      const data = snap.data() || {};
      const raw = (data.replyPlaybook || {}) as Record<string, unknown>;
      const ins = (raw.instructions && typeof raw.instructions === "object" ? raw.instructions : {}) as Record<string, unknown>;
      const fields = { ...EMPTY };
      (Object.keys(EMPTY) as (keyof Playbook)[]).forEach((k) => {
        const v = (INSTRUCTION_KEYS as readonly string[]).includes(k) ? ins[k] : raw[k];
        fields[k] = Array.isArray(v) ? v.join(", ") : typeof v === "string" ? v : "";
      });
      if (!fields.voice && typeof raw.tone === "string") fields.voice = raw.tone;
      const procedures = (Array.isArray(raw.procedures) ? raw.procedures : [])
        .map((x) => (x && typeof x === "object" ? x as Record<string, unknown> : {}))
        .map((x) => ({ when: typeof x.when === "string" ? x.when : "", do: typeof x.do === "string" ? x.do : "" }))
        .filter((x) => x.when || x.do);
      const next: Form = { fields, procedures, settings: settingsFrom(raw.settings) };
      const version = num(raw.version, 0);
      const hasContent = Boolean(fields.product || fields.oneLiner || fields.approach || fields.businessContext || procedures.length);
      setMeta({ status: typeof raw.status === "string" ? raw.status : hasContent ? "approved" : "", version, hasContent });

      const pending = genRef.current;
      const finished = Boolean(pending && version > pending.fromVersion);
      // Only replace what's on screen when nothing is being edited, or when a
      // requested draft just arrived.
      // Compare with the values saved BEFORE this snapshot. React runs the updater
      // later, after savedRef has moved on, so read it into a const first.
      if (finished || !editedRef.current) {
        editedRef.current = false;
        setForm(next);
      }
      savedRef.current = next;
      setSaved(next);

      if (pending) {
        const req = (data.replyPlaybookRequest || {}) as Record<string, unknown>;
        if (finished) {
          setGen(null);
        } else if (req.at === pending.at && typeof req.error === "string" && req.error) {
          setGen(null);
          setError("We couldn't draft it right now. Try again in a minute.");
        }
      }
      setLoading(false);
    }, () => setLoading(false));
  }, [o, w]);

  useEffect(() => {
    if (!gen) return;
    const t = window.setTimeout(() => {
      if (genRef.current?.at === gen.at) {
        setGen(null);
        setError("The draft is taking longer than usual. It will show up here when it's ready.");
      }
    }, GEN_TIMEOUT_MS);
    return () => window.clearTimeout(t);
  }, [gen]);

  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const emails = form.fields.handoffEmails.split(/[,;\s]+/).map((e) => e.trim()).filter(Boolean);
  const badEmail = emails.find((e) => !EMAIL.test(e));
  const isDraft = meta.status === "draft" && meta.hasContent;
  const generating = Boolean(gen);

  const setField = (k: keyof Playbook, v: string) => { editedRef.current = true; setForm((f) => ({ ...f, fields: { ...f.fields, [k]: v } })); };
  const setProc = (i: number, patch: Partial<Procedure>) =>
    { editedRef.current = true; setForm((f) => ({ ...f, procedures: f.procedures.map((x, j) => (j === i ? { ...x, ...patch } : x)) })); };
  const addProc = () => { editedRef.current = true; setForm((f) => ({ ...f, procedures: [...f.procedures, { when: "", do: "" }].slice(0, 20) })); };
  const removeProc = (i: number) => { editedRef.current = true; setForm((f) => ({ ...f, procedures: f.procedures.filter((_, j) => j !== i) })); };
  const setChan = (patch: Partial<ChannelSettings>) =>
    { editedRef.current = true; setForm((f) => ({ ...f, settings: { ...f.settings, [channel]: { ...f.settings[channel], ...patch } } })); };

  const save = async () => {
    if (!o || !w || saving) return;
    if (badEmail) { setError(`"${badEmail}" isn't a valid email.`); return; }
    setSaving(true);
    setError("");
    try {
      const f = form.fields;
      const t = (k: keyof Playbook) => f[k].trim();
      const patch: Record<string, unknown> = {
        product: t("product"), oneLiner: t("oneLiner"), targetCustomers: t("targetCustomers"), doNotPitch: t("doNotPitch"),
        approach: t("approach"), demoUrl: t("demoUrl"), callWhen: t("callWhen"), never: t("never"),
        instructions: { businessContext: t("businessContext"), role: t("role"), language: t("language"), formatting: t("formatting") },
        voice: t("voice"),
        tone: t("voice"), // legacy field read by older code
        procedures: form.procedures.map((x) => ({ when: x.when.trim(), do: x.do.trim() })).filter((x) => x.when && x.do).slice(0, 20),
        handoffEmails: emails.map((e) => e.toLowerCase()),
        settings: form.settings,
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, "Organisation", o, "WorkSpace", w), { replyPlaybook: patch }, { merge: true });
      editedRef.current = false;
      setJustSaved(true);
      window.setTimeout(() => setJustSaved(false), 2000);
    } catch (e) {
      setError((e as { message?: string })?.message || "Couldn't save. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const testAsNewCustomer = async () => {
    if (!o || !w || testing || dirty) return;
    setTesting(true);
    setError("");
    setTestNote("");
    try {
      const call = httpsCallable<{ organisationId: string; workspaceId: string; testToMe: boolean; fresh: boolean }, { sentTo?: string | null }>(functions, "generateReplyPlaybookNow");
      const res = await call({ organisationId: o, workspaceId: w, testToMe: true, fresh: true });
      setTestNote(`Sent to ${res.data.sentTo || "you"}. Reply to it with what's missing; the playbook updates and you get the new version.`);
    } catch (e) {
      const code = String((e as { code?: string })?.code || "");
      setError(code === "functions/permission-denied" ? "Team only: sign in with the admin account."
        : (e as { message?: string })?.message || "Couldn't send the test email.");
    } finally {
      setTesting(false);
    }
  };

  const approve = async () => {
    if (!o || !w || saving || dirty) return;
    setSaving(true);
    setError("");
    try {
      await setDoc(doc(db, "Organisation", o, "WorkSpace", w), {
        replyPlaybook: { status: "approved", approvedAtMs: Date.now(), approvedVersion: meta.version },
      }, { merge: true });
    } catch (e) {
      setError((e as { message?: string })?.message || "Couldn't approve. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const generate = async () => {
    if (!o || !w || generating || dirty) return;
    setError("");
    const at = Date.now();
    setGen({ at, fromVersion: meta.version });
    try {
      await setDoc(doc(db, "Organisation", o, "WorkSpace", w), {
        replyPlaybookRequest: { at, text: "", fresh: true, source: "playbook_page", sendEmail: false },
      }, { merge: true });
    } catch (e) {
      setGen(null);
      setError((e as { message?: string })?.message || "Couldn't start the draft. Try again.");
    }
  };

  // ---- Test chat (nothing is sent, nothing is saved) ----
  const [chat, setChat] = useState<ChatMsg[]>([]);
  const [chatDraft, setChatDraft] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState("");
  const chatEndRef = useRef<HTMLDivElement>(null);
  const firstMessageRef = useRef("");
  useEffect(() => { chatEndRef.current?.scrollIntoView({ block: "end" }); }, [chat, chatBusy]);
  // Start from the real first message the customer's LinkedIn sends after someone accepts.
  const startChat = async () => {
    setChatError("");
    setChatDraft("");
    let opener = firstMessageRef.current;
    if (!opener && o && w) {
      try {
        const snap = await getDocs(query(collection(db, "Organisation", o, "WorkSpace", w, "Agents"), where("type", "==", "followups"), limit(10)));
        const d = snap.docs.find((x) => Array.isArray(x.data().sources) && x.data().sources.includes("linkedin"));
        const fu = (d?.data().followUp || {}) as Record<string, unknown>;
        opener = typeof fu.afterConnectionAccepted === "string" ? fu.afterConnectionAccepted : "";
        firstMessageRef.current = opener;
      } catch { /* start empty */ }
    }
    setChat(opener ? [{ from: "us", text: opener.replace(/\{\{\s*first_?name\s*\}\}/gi, "Alex") }] : []);
  };
  useEffect(() => { if (view === "test" && chat.length === 0) void startChat(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, o, w]);
  const sendTest = async () => {
    const text = chatDraft.trim();
    if (!text || chatBusy || !o || !w) return;
    const next: ChatMsg[] = [...chat, { from: "them", text }];
    setChat(next);
    setChatDraft("");
    setChatBusy(true);
    setChatError("");
    try {
      const call = httpsCallable<
        { organisationId: string; workspaceId: string; firstName: string; messages: { from: string; text: string }[] },
        { action: string; message: string; interested: boolean; handoffTo: string; reason: string; emailTo: string }
      >(functions, "testReplyChat", { timeout: 120_000 });
      // Only real messages go to the backend, never the notes shown here.
      const res = await call({ organisationId: o, workspaceId: w, firstName: "Alex",
        messages: next.filter((m) => !m.note).map((m) => ({ from: m.from, text: m.text })) });
      const r = res.data;
      const to = r.emailTo || "you";
      if (r.action === "stop") {
        setChat((c) => [...c, { from: "us", text: "", note: `We stop here. Nothing more is sent to this person. ${r.reason || ""}`.trim(), tone: "stop" }]);
      } else if (r.action === "handoff") {
        setChat((c) => [...c, { from: "us", text: "", note: `Not answered automatically. Goes to ${to}: ${r.reason || "needs a person"}`, tone: "handoff" }]);
      } else {
        setChat((c) => [...c,
          ...(r.message ? [{ from: "us" as const, text: r.message }] : []),
          ...(r.interested || r.handoffTo === "customer"
            ? [{ from: "us" as const, text: "", note: `Interested: an email with this chat goes to ${to}.`, tone: "interested" as const }] : []),
        ]);
      }
    } catch (e) {
      const code = String((e as { code?: string })?.code || "");
      setChatError(code === "functions/not-found" ? "The test chat isn't deployed yet (testReplyChat)."
        : code === "functions/permission-denied" ? "Team only: sign in with the admin account."
        : (e as { message?: string })?.message || "Couldn't get a reply. Try again.");
    } finally {
      setChatBusy(false);
    }
  };

  const cs = form.settings[channel];
  const chanMeta = CHANNELS.find((c) => c.key === channel);

  const views = VIEWS.map((v) => {
    const fs = v.groups.flatMap((g) => g.fields);
    const filled = fs.filter((f) => form.fields[f.key].trim()).length + (v.id === "procedures" ? form.procedures.filter((x) => x.when && x.do).length : 0);
    const total = fs.length + (v.id === "procedures" ? Math.max(form.procedures.length, 1) : 0);
    return { ...v, count: v.id === "procedures" ? String(form.procedures.filter((x) => x.when && x.do).length) : `${filled}/${total}` };
  });
  const isTest = view === "test";
  const active = views.find((v) => v.id === view) || (isTest
    ? { id: "test" as ViewId, title: "Test chat", note: "Write as the prospect and see how we'd answer. Nothing is sent.", groups: [], count: "" }
    : views[0]);

  const renderField = (f: Field) => (
    <label key={f.key} className="pb-row">
      <span className="pb-label">
        {f.label}
        {f.hint ? <span className="pb-hint">{f.hint}</span> : null}
      </span>
      {f.rows ? (
        <textarea className="pb-input" rows={f.rows} style={{ height: f.rows * 28 + 32 }} value={form.fields[f.key]} placeholder={f.placeholder}
          disabled={generating} onChange={(e) => setField(f.key, e.target.value)} />
      ) : (
        <input className="pb-input" value={form.fields[f.key]} placeholder={f.placeholder}
          disabled={generating} onChange={(e) => setField(f.key, e.target.value)} />
      )}
    </label>
  );

  const groupsJsx = active.groups.map((g) => (
    <section key={g.title} className="pb-group2">
      {active.groups.length > 1 || active.id === "procedures" ? <h2 className="pb-h2">{g.title}</h2> : null}
      <div className={`pb-card${generating ? " is-busy" : ""}`}>{g.fields.map(renderField)}</div>
    </section>
  ));

  const settingsCard = (
    <div className="pb-card">
      <div className="pb-cardHead">
        <span className="pb-title">Reply settings</span>
      </div>
      <div className="pb-tabs" role="tablist">
        {CHANNELS.map((c) => (
          <button key={c.key} type="button" role="tab" aria-selected={channel === c.key}
            className="pb-tab" data-active={channel === c.key || undefined} onClick={() => setChannel(c.key)}>
            {c.label}
          </button>
        ))}
      </div>
      {chanMeta?.note ? <p className="pb-chanNote">{chanMeta.note}</p> : null}
      <div className="pb-stack">
        <span className="pb-label pb-labelTop">
          Creativity
          <span className="pb-hint">Low stays close to the wording. High varies phrasing more.</span>
        </span>
        <div className="pb-sliderWrap">
          <div className="pb-sliderTop">
            <span>{creativityLabel(cs.creativity)}</span>
            <span className="pb-mono">{cs.creativity.toFixed(1)}</span>
          </div>
          <StepSlider value={Math.round(cs.creativity * 10)} max={10} label="Creativity"
            onChange={(v) => setChan({ creativity: v / 10 })} />
          <div className="pb-sliderEnds"><span>Reserved</span><span>Creative</span></div>
        </div>
      </div>
      <div className="pb-stack">
        <span className="pb-label pb-labelTop">Reply length</span>
        <div className="pb-seg pb-segCol">
          {LENGTHS.map((l) => (
            <button key={l.key} type="button" className="pb-segBtn" data-active={cs.length === l.key || undefined}
              onClick={() => setChan({ length: l.key })}>
              <span>{l.label}</span>
              <span className="pb-segHint">{l.hint}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="pb-stack">
        <span className="pb-label pb-labelTop">
          Language
          <span className="pb-hint">By default we answer in the prospect&apos;s language.</span>
        </span>
        <Dropdown
          value={cs.language}
          options={LANGUAGES.map((l) => ({ value: l, label: l || "Match the prospect" }))}
          onChange={(v) => setChan({ language: v })}
        />
      </div>
      <div className="pb-stack">
        <span className="pb-label pb-labelTop">
          Reply after
          <span className="pb-hint">Each automatic reply waits a random time in this range, so it reads like a person, not a bot. Also only inside sending hours.</span>
        </span>
        <div className="pb-delayRow">
          <Dropdown value={String(cs.delayMinMinutes)} options={DELAYS.map((d) => ({ value: String(d.value), label: d.label }))}
            onChange={(v) => { const n = Number(v); setChan({ delayMinMinutes: n, delayMaxMinutes: Math.max(n, cs.delayMaxMinutes) }); }} />
          <span className="pb-mono">to</span>
          <Dropdown value={String(cs.delayMaxMinutes)} options={DELAYS.filter((d) => d.value >= cs.delayMinMinutes).map((d) => ({ value: String(d.value), label: d.label }))}
            onChange={(v) => setChan({ delayMaxMinutes: Number(v) })} />
        </div>
      </div>
    </div>
  );

  const proceduresJsx = (
    <section className="pb-group2">
      <div className="pb-h2Row">
        <h2 className="pb-h2">Procedures</h2>
        <button type="button" className="pb-btn" disabled={generating || form.procedures.length >= 20} onClick={addProc}>
          <Plus size={13} /> Add procedure
        </button>
      </div>
      <div className={`pb-card${generating ? " is-busy" : ""}`}>
        {form.procedures.length === 0 ? (
          <div className="pb-empty">
            <span className="pb-title">No procedures yet</span>
            <span className="pb-note">e.g. When they ask about pricing → hand the conversation to the customer.</span>
          </div>
        ) : form.procedures.map((x, i) => (
          <div key={i} className="pb-proc">
            <span className="pb-procN pb-mono">{String(i + 1).padStart(2, "0")}</span>
            <label className="pb-procField">
              <span className="pb-hint">When</span>
              <input className="pb-input" value={x.when} placeholder="they want a demo or ask how to start"
                disabled={generating} onChange={(e) => setProc(i, { when: e.target.value })} />
            </label>
            <label className="pb-procField">
              <span className="pb-hint">Then</span>
              <input className="pb-input" value={x.do} placeholder="share the demo link and hand over to the customer"
                disabled={generating} onChange={(e) => setProc(i, { do: e.target.value })} />
            </label>
            <button type="button" className="pb-ghost pb-procDel" aria-label="Remove procedure" disabled={generating} onClick={() => removeProc(i)}>
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>
    </section>
  );

  return (
    <div className="pb-page" data-dragging={dragging || undefined}>
      <style>{CSS}</style>

      {sideOpen ? (
      <>
      <aside className="pb-side" style={{ width: sideW, flexBasis: sideW }}>
        <div className="pb-sideHead">
          <p className="pb-sideTitle">Playbook</p>
          {loading ? null : !meta.hasContent ? <span className="pb-pill">Not set up</span>
            : isDraft ? <span className="pb-pill" data-tone="draft">Draft</span>
            : <span className="pb-pill" data-tone="live">Live</span>}
        </div>

        <div className="pb-group">
          <p className="pb-groupTitle">Sections</p>
          <div className="pb-list">
            {views.map((v) => (
              <button key={v.id} type="button" className="pb-listItem" data-active={v.id === active.id || undefined}
                onClick={() => setView(v.id)}>
                <span>{v.title}</span>
                <span className="pb-mono">{v.count}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="pb-group pb-groupTight">
          <p className="pb-groupTitle">Try it</p>
          <div className="pb-list">
            <button type="button" className="pb-listItem" data-active={isTest || undefined} onClick={() => setView("test")}>
              <span>Test chat</span>
              <span className="pb-mono">{chat.filter((m) => m.from === "them").length || ""}</span>
            </button>
          </div>
        </div>
      </aside>
      <div className="pb-sep" role="separator" aria-orientation="vertical" aria-label="Resize panel"
        aria-valuemin={240} aria-valuemax={560} aria-valuenow={sideW} onPointerDown={startResize}>
        <span className="pb-grip"><GripVertical size={10} /></span>
      </div>
      </>
      ) : null}

      <div className="pb-main">
        <div className="pb-bar">
          <button type="button" className="pb-ghost" aria-label={sideOpen ? "Hide sections" : "Show sections"}
            title={sideOpen ? "Hide sections" : "Show sections"} onClick={() => setSideOpen((v) => !v)}>
            {sideOpen ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
          </button>
          <span className="pb-barDiv" />
          <div className="pb-barText">
            <span className="pb-barTitle">{active.title}</span>
            <span className="pb-barNote">{active.note}</span>
          </div>
          <div className="pb-actions">
            {justSaved ? <span className="pb-saved"><Check size={13} /> Saved</span> : null}
            <button type="button" className="pb-btn" disabled={testing || generating || loading || dirty} onClick={() => void testAsNewCustomer()}
              title="Drafts the playbook from scratch and emails it to you as if you were a new customer">
              {testing ? <Loader2 size={13} className="pb-spin" /> : <Mail size={13} />}
              {testing ? "Sending…" : "Test as new customer"}
            </button>
            <button type="button" className="pb-btn" disabled={generating || loading || dirty} onClick={() => void generate()}
              title={dirty ? "Save or discard your changes first" : "Writes the whole playbook again from the website and Knowledge"}>
              {generating ? <Loader2 size={13} className="pb-spin" /> : <Sparkles size={13} />}
              {generating ? "Drafting…" : meta.hasContent ? "Regenerate with AI" : "Generate with AI"}
            </button>
            <button type="button" className="pb-btn" disabled={!dirty || saving} onClick={() => { editedRef.current = false; setForm(saved); setError(""); }}>Discard</button>
            <button type="button" className="pb-btn pb-primary" disabled={!dirty || saving || generating} onClick={() => void save()}>
              {saving ? "Saving…" : "Save changes"}
            </button>
          </div>
        </div>

        <div className="pb-content">
          {testNote ? (
            <div className="pb-alert pb-ok" role="status">
              <span>{testNote}</span>
              <button type="button" aria-label="Dismiss" onClick={() => setTestNote("")}><X size={13} /></button>
            </div>
          ) : null}
          {error ? (
            <div className="pb-alert" role="alert">
              <span>{error}</span>
              <button type="button" aria-label="Dismiss" onClick={() => setError("")}><X size={13} /></button>
            </div>
          ) : null}

          {generating ? (
            <div className="pb-alert pb-ok" role="status">
              <span>Drafting from the website and Knowledge. About a minute, the fields fill in on their own.</span>
            </div>
          ) : null}

          {isDraft && !generating ? (
            <section className="pb-card pb-draft">
              <div>
                <span className="pb-title">This version is a draft</span>
                <span className="pb-note">Check each section. Replies only go out automatically once it's approved.</span>
              </div>
              <button type="button" className="pb-btn pb-primary" disabled={dirty || saving} onClick={() => void approve()}
                title={dirty ? "Save your changes first" : undefined}>
                Approve
              </button>
            </section>
          ) : null}

          {isTest ? (
            <section className="pb-card pb-chat">
              <div className="pb-chatHead">
                <div>
                  <span className="pb-title">Alex (test prospect)</span>
                  <span className="pb-note">LinkedIn · uses the saved playbook, guardrails and order goal. Save changes first to test them.</span>
                </div>
                <button type="button" className="pb-btn" disabled={chatBusy} onClick={() => void startChat()}>
                  <RotateCcw size={13} /> Start over
                </button>
              </div>
              <div className="pb-chatBody">
                {chat.length === 0 ? <p className="pb-note pb-chatEmpty">Write the first message as the prospect.</p> : null}
                {chat.map((m, i) => m.note ? (
                  <div key={i} className="pb-chatNote" data-tone={m.tone}>{m.note}</div>
                ) : (
                  <div key={i} className="pb-msg" data-from={m.from}>
                    <span className="pb-msgWho">{m.from === "us" ? "Libby (sent from her LinkedIn)" : "Alex"}</span>
                    <span className="pb-bubble">{m.text}</span>
                  </div>
                ))}
                {chatBusy ? <div className="pb-msg" data-from="us"><span className="pb-bubble pb-typing"><Loader2 size={13} className="pb-spin" /> Writing…</span></div> : null}
                <div ref={chatEndRef} />
              </div>
              {chatError ? <p className="pb-chatErr" role="alert">{chatError}</p> : null}
              <form className="pb-chatForm" onSubmit={(e) => { e.preventDefault(); void sendTest(); }}>
                <textarea className="pb-input" rows={2} value={chatDraft} placeholder="Reply as the prospect, e.g. “We do most contracts in sales, legal is slow. What is this?”"
                  disabled={chatBusy} onChange={(e) => setChatDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void sendTest(); } }} />
                <button type="submit" className="pb-btn pb-primary" disabled={chatBusy || !chatDraft.trim()}>
                  <Send size={13} /> Send
                </button>
              </form>
            </section>
          ) : loading ? (
            <section className="pb-card pb-pad">
              <span className="pb-skel" /><span className="pb-skel" /><span className="pb-skel pb-skelShort" />
            </section>
          ) : active.id === "instructions" ? (
            <div className="pb-split">
              <div className="pb-splitMain">{groupsJsx}</div>
              <aside className="pb-splitSide">{settingsCard}</aside>
            </div>
          ) : active.id === "procedures" ? (
            <>
              {proceduresJsx}
              {groupsJsx}
            </>
          ) : (
            groupsJsx
          )}
        </div>
      </div>
    </div>
  );
}

export default function PlaybookPage() {
  return (
    <Suspense fallback={null}>
      <PlaybookInner />
    </Suspense>
  );
}

const CSS = `
.pb-page{--pb-fg:#171717;--pb-light:#464646;--pb-lighter:#696969;--pb-muted:#8f8f8f;--pb-border:rgba(0,0,0,.08);--pb-control:#dfdfdf;--pb-accent:rgba(0,0,0,.04);--pb-purple:#926ce9;--pb-lav:#b5a5f2;--pb-lavh:#a897ec;--pb-green:#3ecf8e;--pb-orange:#eea13f;--pb-mono:"Source Code Pro",ui-monospace,Menlo,monospace;
  display:flex;height:calc(100vh - 48px);min-height:0;overflow:hidden;background:#fff;color:var(--pb-fg);font-family:var(--font-inter,"Inter"),ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:13px;line-height:1.5;font-weight:450;-webkit-font-smoothing:antialiased}
.pb-page *{box-sizing:border-box}
.pb-side{flex:0 0 320px;width:320px;height:100%;overflow-y:auto;display:flex;flex-direction:column}
.pb-sep{position:relative;flex:none;width:1px;background:var(--pb-border);cursor:col-resize;touch-action:none}
.pb-sep::after{content:"";position:absolute;inset:0 -3px}
.pb-sep:hover,.pb-page[data-dragging] .pb-sep{background:rgba(0,0,0,.2)}
.pb-grip{position:absolute;z-index:2;top:50%;left:50%;transform:translate(-50%,-50%);display:flex;align-items:center;justify-content:center;width:12px;height:16px;border:1px solid var(--pb-border);border-radius:2px;background:#fff;color:var(--pb-lighter);opacity:0;transition:opacity .2s}
.pb-sep:hover .pb-grip,.pb-page[data-dragging] .pb-grip{opacity:1}
.pb-page[data-dragging]{cursor:col-resize;user-select:none}
.pb-ghost{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;flex:none;border:0;border-radius:6px;background:transparent;color:var(--pb-lighter);cursor:pointer}
.pb-ghost:hover{background:var(--pb-accent);color:var(--pb-fg)}
.pb-barDiv{align-self:stretch;width:1px;margin:-8px 4px;background:var(--pb-border)}
.pb-sideHead{display:flex;align-items:center;gap:8px;height:48px;flex:none;padding:0 16px;border-bottom:1px solid var(--pb-border)}
.pb-sideTitle{margin:0;font-size:18px;line-height:28px;color:var(--pb-fg)}
.pb-pill{display:inline-flex;align-items:center;height:16px;padding:0 5.5px;border:1px solid rgba(0,0,0,.15);border-radius:999px;font-size:9px;line-height:1;font-weight:500;letter-spacing:.07em;text-transform:uppercase;color:var(--pb-light);background:#fff;white-space:nowrap}
.pb-pill[data-tone=live]{color:#1f7a52;border-color:rgba(62,207,142,.6)}
.pb-pill[data-tone=draft]{color:#9a5f12;border-color:rgba(238,161,63,.6)}
.pb-group{padding:12px 8px 24px}
.pb-genBody{display:flex;flex-direction:column;gap:2px;padding:16px}
.pb-genBody .pb-input{margin-top:10px}
.pb-cardFoot{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:10px 16px;border-top:1px solid var(--pb-border)}
.pb-cardFoot .pb-hint{margin-right:auto}
.pb-groupTitle{margin:0;padding:8px;font-size:13px;font-weight:500;color:var(--pb-fg)}
.pb-list{margin:4px;border:1px solid var(--pb-border);border-radius:6px;overflow:hidden}
.pb-listItem{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;height:36px;padding:0 10px;border:0;border-bottom:1px solid var(--pb-border);background:#fff;font:inherit;font-size:12px;color:rgba(23,23,23,.7);text-align:left;cursor:pointer}
.pb-listItem:last-child{border-bottom:0}
.pb-listItem:hover{background:rgba(0,0,0,.02);color:var(--pb-fg)}
.pb-listItem[data-active]{color:var(--pb-fg);font-weight:500;box-shadow:inset 2px 0 0 var(--pb-fg)}
.pb-main{flex:1;min-width:0;height:100%;overflow-y:auto;display:flex;flex-direction:column}
.pb-bar{position:sticky;top:0;z-index:5;display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:48px;flex:none;padding:8px 40px 8px 8px;background:#fff;border-bottom:1px solid var(--pb-border)}
.pb-barText{flex:1;display:flex;align-items:baseline;gap:10px;min-width:0;padding-left:8px}
.pb-barTitle{font-size:13px;font-weight:500;color:var(--pb-fg);white-space:nowrap}
.pb-barNote{font-size:12px;color:var(--pb-lighter);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pb-content{display:flex;flex-direction:column;gap:24px;padding:24px 40px 120px}
.pb-group2{display:flex;flex-direction:column;gap:10px;min-width:0}
.pb-h2{margin:0;font-size:15px;line-height:22px;font-weight:450;color:var(--pb-fg)}
.pb-h2Row{display:flex;align-items:center;justify-content:space-between;gap:12px}
.pb-split{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:24px;align-items:start}
.pb-splitMain{display:flex;flex-direction:column;gap:24px;min-width:0}
.pb-splitSide{position:sticky;top:72px}
.pb-cardHead{padding:14px 16px 0}
.pb-stack{display:flex;flex-direction:column;gap:8px;padding:14px 16px}
.pb-stack+.pb-stack{border-top:1px solid var(--pb-border)}
.pb-labelTop{padding-top:0}
.pb-segCol{grid-template-columns:repeat(3,minmax(0,1fr))}
.pb-split .pb-row{grid-template-columns:minmax(150px,28%) minmax(0,1fr)}
.pb-empty{display:flex;flex-direction:column;gap:2px;padding:20px 16px}
.pb-proc{display:grid;grid-template-columns:28px minmax(0,1fr) minmax(0,1.3fr) 26px;gap:12px;align-items:end;padding:14px 16px}
.pb-proc+.pb-proc{border-top:1px solid var(--pb-border)}
.pb-procN{padding-bottom:8px}
.pb-procField{display:flex;flex-direction:column;gap:4px;min-width:0}
.pb-procDel{margin-bottom:4px}
.pb-actions{display:flex;align-items:center;gap:8px}
.pb-saved{display:inline-flex;align-items:center;gap:4px;font-size:12px;color:#1f7a52}
.pb-btn{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 10px;border:1px solid var(--pb-control);border-radius:6px;background:#fff;color:var(--pb-fg);font:inherit;font-size:12px;font-weight:450;cursor:pointer;white-space:nowrap;box-shadow:0 1px 2px rgba(0,0,0,.05);transition:background .12s,border-color .12s}
.pb-btn:hover:not(:disabled){background:var(--pb-accent)}
.pb-btn:disabled{opacity:.5;cursor:default}
.pb-primary{background:var(--pb-lav);border-color:#a393ec;color:#171717}
.pb-primary:hover:not(:disabled){background:var(--pb-lavh)}
.pb-spin{animation:pb-spin .9s linear infinite}
@keyframes pb-spin{to{transform:rotate(360deg)}}
.pb-alert{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 12px;border:1px solid rgba(188,69,45,.3);border-radius:8px;font-size:13px;color:#bc452d;background:#fff}
.pb-alert.pb-ok{color:#1f7a52;border-color:rgba(62,207,142,.5)}
.pb-alert button{border:0;background:none;color:inherit;cursor:pointer;display:inline-flex;padding:2px}
.pb-card{border:1px solid var(--pb-border);border-radius:10.67px;background:#fff}
.pb-card.is-busy{opacity:.6}
.pb-pad{padding:16px;display:flex;flex-direction:column;gap:10px}
.pb-skel{display:block;height:12px;border-radius:4px;background:linear-gradient(90deg,rgba(0,0,0,.04),rgba(0,0,0,.08),rgba(0,0,0,.04));background-size:200% 100%;animation:pb-sk 1.4s ease infinite}
.pb-skelShort{width:40%}
@keyframes pb-sk{to{background-position:-200% 0}}
.pb-title{display:block;font-size:13px;font-weight:500;color:var(--pb-fg)}
.pb-note{display:block;font-size:13px;color:var(--pb-lighter)}
.pb-draft{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 16px;border-color:rgba(238,161,63,.45)}
.pb-row{display:grid;grid-template-columns:minmax(180px,30%) minmax(0,1fr);gap:24px;padding:16px;align-items:start}
.pb-row+.pb-row{border-top:1px solid var(--pb-border)}
.pb-label{display:flex;flex-direction:column;gap:2px;padding-top:7px;font-size:13px;color:var(--pb-light)}
.pb-hint{font-size:12px;color:var(--pb-muted);line-height:16px}
.pb-input{width:100%;min-height:34px;padding:7px 10px;border:1px solid var(--pb-control);border-radius:6px;background:#fff;color:var(--pb-fg);font:inherit;font-size:13px;line-height:20px;outline:0;resize:none;overflow-y:auto;transition:border-color .12s,box-shadow .12s}
.pb-input::placeholder{color:#a8a8a8}
.pb-input:focus{border-color:var(--pb-lav);box-shadow:0 0 0 3px rgba(181,165,242,.3)}
.pb-input:disabled{color:var(--pb-lighter);cursor:default}
.pb-dd{position:relative}
.pb-ddBtn{display:flex;align-items:center;justify-content:space-between;gap:8px;text-align:left;cursor:pointer}
.pb-ddBtn svg{color:var(--pb-lighter);flex:none}
.pb-ddMenu{position:absolute;z-index:40;left:0;right:0;top:calc(100% + 4px);margin:0;padding:4px;list-style:none;background:#fff;border:1px solid var(--pb-border);border-radius:8px;box-shadow:0 1px 3px #0000000f,0 8px 16px #0000000f;max-height:260px;overflow-y:auto}
.pb-ddMenu[data-up]{top:auto;bottom:calc(100% + 4px)}
.pb-ddItem{display:flex;align-items:center;justify-content:space-between;gap:8px;height:30px;padding:0 8px;border-radius:5px;font-size:13px;color:var(--pb-fg);cursor:pointer}
.pb-ddItem[data-hover]{background:var(--pb-accent)}
.pb-ddItem svg{color:var(--pb-fg)}
.pb-tabs{display:flex;gap:16px;padding:0 16px;border-bottom:1px solid var(--pb-border)}
.pb-tab{position:relative;height:40px;border:0;background:none;padding:0;font:inherit;font-size:13px;color:var(--pb-lighter);cursor:pointer}
.pb-tab:hover{color:var(--pb-fg)}
.pb-tab[data-active]{color:var(--pb-fg)}
.pb-tab[data-active]::after{content:"";position:absolute;left:0;right:0;bottom:-1px;height:1px;background:var(--pb-fg)}
.pb-chanNote{margin:0;padding:10px 16px;font-size:12px;color:var(--pb-lighter);border-bottom:1px solid var(--pb-border)}
.pb-chanNote+.pb-row{border-top:0}
.pb-tabs+.pb-row{border-top:0}
.pb-sliderWrap{display:flex;flex-direction:column;gap:6px;padding-top:4px}
.pb-sliderTop{display:flex;justify-content:space-between;font-size:13px;color:var(--pb-light)}
.pb-mono{font-family:var(--pb-mono);font-size:12px;color:var(--pb-lighter)}
.pb-step{position:relative;height:32px;margin:4px 0;cursor:pointer;touch-action:none;user-select:none}
.pb-stepDot{position:absolute;top:50%;width:6px;height:6px;border-radius:50%;background:#d4d4d4;transform:translate(-50%,-50%);pointer-events:none}
.pb-stepRow{position:absolute;inset:0;display:flex;align-items:center;gap:4px}
.pb-stepFill{height:32px;border-radius:999px;background:var(--pb-lav);transition:width .15s cubic-bezier(.4,0,.2,1)}
.pb-stepRest{height:32px;border-radius:999px;background:transparent;transition:width .15s cubic-bezier(.4,0,.2,1)}
.pb-stepThumb{flex:none;width:32px;height:32px;border-radius:50%;background:#fff;outline:0;box-shadow:0 1px 3px #0000000f,0 8px 16px #0000000f,0 0 0 1px #00000008;transition:transform 50ms ease-out}
.pb-stepThumb[data-active]{transform:scale(1.05)}
.pb-stepThumb:focus-visible{box-shadow:0 1px 3px #0000000f,0 8px 16px #0000000f,0 0 0 3px rgba(181,165,242,.45)}
.pb-sliderEnds{display:flex;justify-content:space-between;font-size:12px;color:var(--pb-muted)}
.pb-seg{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.pb-segBtn{display:flex;flex-direction:column;align-items:flex-start;gap:1px;padding:8px 10px;border:1px solid var(--pb-control);border-radius:6px;background:#fff;font:inherit;font-size:13px;color:var(--pb-fg);text-align:left;cursor:pointer}
.pb-segBtn:hover{background:var(--pb-accent)}
.pb-segBtn[data-active]{border-color:var(--pb-purple);box-shadow:0 0 0 1px var(--pb-purple)}
.pb-segHint{font-size:12px;color:var(--pb-muted)}
.pb-groupTight{padding-top:0}
.pb-delayRow{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;gap:8px}
.pb-chat{display:flex;flex-direction:column;height:calc(100vh - 48px - 48px - 72px);min-height:420px}
.pb-chatHead{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;border-bottom:1px solid var(--pb-border)}
.pb-chatBody{flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:12px;padding:16px}
.pb-chatEmpty{margin:auto}
.pb-msg{display:flex;flex-direction:column;gap:3px;max-width:72%}
.pb-msg[data-from=us]{align-self:flex-end;align-items:flex-end}
.pb-msg[data-from=them]{align-self:flex-start}
.pb-msgWho{font-size:11px;color:var(--pb-muted)}
.pb-bubble{display:inline-flex;align-items:center;gap:6px;padding:8px 12px;border-radius:10px;font-size:13px;line-height:19px;white-space:pre-wrap;border:1px solid var(--pb-border);background:#fff;color:var(--pb-fg)}
.pb-msg[data-from=us] .pb-bubble{background:#f6f6f6}
.pb-typing{color:var(--pb-lighter)}
.pb-chatNote{align-self:center;max-width:80%;padding:4px 10px;border:1px solid var(--pb-border);border-radius:999px;font-size:12px;color:var(--pb-lighter);background:#fff;text-align:center}
.pb-chatNote[data-tone=interested]{color:#1f7a52;border-color:rgba(62,207,142,.5)}
.pb-chatNote[data-tone=handoff]{color:#9a5f12;border-color:rgba(238,161,63,.5)}
.pb-chatErr{margin:0;padding:8px 16px;font-size:12px;color:#bc452d;border-top:1px solid var(--pb-border)}
.pb-chatForm{display:flex;align-items:flex-end;gap:8px;padding:12px 16px;border-top:1px solid var(--pb-border)}
.pb-chatForm .pb-input{flex:1}
@media(max-width:1200px){.pb-split{grid-template-columns:1fr}.pb-splitSide{position:static}}
@media(max-width:900px){.pb-page{flex-direction:column;height:auto;overflow:visible}.pb-side{width:auto;flex:none;height:auto;border-right:0;border-bottom:1px solid var(--pb-border)}.pb-main{height:auto;overflow:visible}.pb-bar{padding:8px 16px 8px 8px;flex-wrap:wrap}.pb-sep{display:none}.pb-side{width:auto!important}.pb-content{padding:16px 16px 80px}.pb-split{grid-template-columns:1fr}.pb-splitSide{position:static}.pb-proc{grid-template-columns:1fr;gap:6px}.pb-procN{display:none}.pb-row{grid-template-columns:1fr;gap:6px}.pb-label{padding-top:0}.pb-seg{grid-template-columns:1fr}}
`;