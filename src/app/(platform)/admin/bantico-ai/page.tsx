// FILE: app/admin/bantico-ai/page.tsx  →  Ask AI: create an agent by chatting (same agent as the Create agent modal)
"use client";

/**
 * Ask AI — create an agent by writing instead of clicking.
 *
 * The chat walks through the same steps as the "Create agent" modal on the
 * Agents page and saves exactly the same Firestore documents:
 *   1. Who to reach (job titles, industry, locations, company size), filled
 *      from what the user writes plus the saved Knowledge.
 *   2. First message after a LinkedIn connection is accepted.
 *   3. No-reply follow-up and how many days to wait.
 *   4. Sending hours (synced to all of this customer's LinkedIn agents).
 *   5. Review → Save agent → Activate.
 *
 * Messages are always written by the user. Bantico never writes them.
 * Composer: HextaUI Prompt Input
 *   npx shadcn@latest add https://hextaui.com/r/pro/prompt-input.json
 */

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ThinkingOrb } from "thinking-orbs";
import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, updateDoc,
} from "firebase/firestore";
import {
  Bell, Bot, Check, ChevronDown, ChevronUp, Clock3, History, Inbox, LayoutDashboard,
  Linkedin, Menu as MenuIcon, Plus, Search, Send, Settings2, Sparkles, Users, X,
  ChartNoAxesColumnIncreasing, CircleHelp, Target, Building2, MessageSquare,
  BookOpen, Lightbulb, Wand2, SquarePen, Trash2,
} from "lucide-react";
import {
  PromptInput,
  PromptInputBody,
  PromptInputTextarea,
  PromptInputTools,
  PromptInputActions,
  PromptInputSubmit,
} from "@/components/blocks/prompt-input/prompt-input";
import {
  PromptInputInset,
  PromptInputFooter,
  PromptInputSelect,
  PromptInputSuggestions,
} from "@/components/blocks/prompt-input/prompt-controls";

import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

/* ───────────────────────────── Types ───────────────────────────── */

type Step = "who" | "confirm" | "useExisting" | "accepted" | "followup" | "delay" | "hours" | "review" | "done";

type Targeting = {
  name: string;
  prompt: string;
  industry: string;
  titles: string[];
  locations: string[];
  skipStaff: string[];
  sizes: string[];
};

type SendingWindow = { enabled: boolean; timeZone: string; startHour: number; endHour: number; days: number[] };

type Review = {
  targeting: Targeting;
  accepted: string;
  followUp: string;
  delayDays: number;
  window: SendingWindow;
  keepExisting: boolean;
  existingName: string;
};

type ChatMessage = {
  id: string;
  from: "user" | "bantico";
  text: string;
  targeting?: Targeting;
  review?: Review;
  done?: { icpId: string; followUpId: string };
  /** What Bantico did before answering, shown as "Worked for 2s" (like HextaUI Thinking). */
  steps?: string[];
  seconds?: number;
};

type AgentRow = { id: string; data: Record<string, unknown> };

/* ─────────────────────────── Constants ─────────────────────────── */

const NAV = [
  { label: "Dashboard", href: "/admin/dashboard", icon: LayoutDashboard },
  { label: "Agents", href: "/admin/agents", icon: Bot },
  { label: "Ask AI", href: "/admin/bantico-ai", icon: Sparkles },
] as const;
const MORE_NAV = [
  { label: "Inbox", href: "/admin/inbox", icon: Inbox },
  { label: "Leads", href: "/admin/leads", icon: Users },
  { label: "Activity", href: "/admin/activity", icon: Clock3 },
  { label: "Insights", href: "/admin/insights", icon: ChartNoAxesColumnIncreasing },
  { label: "Campaigns", href: "/admin/campaigns", icon: Send },
  { label: "Integrations", href: "/admin/integrations", icon: Settings2 },
] as const;

const SUGGESTIONS = [
  { label: "Consultants in New York", prompt: "I need to reach out to consultants in New York", icon: Users },
  { label: "Founders of small SaaS companies", prompt: "Founders and CEOs of SaaS companies with 11-50 people in the United States", icon: Building2 },
  { label: "Clinic owners in Florida", prompt: "Owners and managing directors of clinics in Florida", icon: Target },
];

const HISTORY_KEY = "bantico-ai-chat-history-v1";

// Same lists as the Create agent modal (agents/page.tsx).
const TIME_ZONES: [string, string, RegExp][] = [
  ["America/New_York", "New York (ET)", /new york|nyc|\bet\b|eastern|boston|miami|florida/i],
  ["America/Chicago", "Chicago (CT)", /chicago|\bct\b|central|texas|dallas|austin/i],
  ["America/Denver", "Denver (MT)", /denver|\bmt\b|mountain/i],
  ["America/Los_Angeles", "Los Angeles (PT)", /los angeles|\bla\b|\bpt\b|pacific|san francisco|\bsf\b|california|seattle/i],
  ["Europe/London", "London (UK)", /london|\buk\b|britain|england/i],
  ["Europe/Berlin", "Berlin (CET)", /berlin|\bcet\b|germany|frankfurt|munich|europe/i],
  ["Asia/Dubai", "Dubai (GST)", /dubai|\bgst\b|uae/i],
  ["Australia/Sydney", "Sydney (AET)", /sydney|\baet\b|australia|melbourne/i],
];
const DAYS: [number, string][] = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [0, "Sun"]];
const COMPANY_SIZES: { key: string; min: number; max: number | null }[] = [
  { key: "1-10", min: 1, max: 10 }, { key: "11-50", min: 11, max: 50 }, { key: "51-200", min: 51, max: 200 },
  { key: "201-500", min: 201, max: 500 }, { key: "501-1000", min: 501, max: 1000 },
  { key: "1001-5000", min: 1001, max: 5000 }, { key: "5001+", min: 5001, max: null },
];
const DEFAULT_WINDOW: SendingWindow = { enabled: true, timeZone: "America/New_York", startHour: 9, endHour: 17, days: [1, 2, 3, 4, 5] };

/* ─────────────────────────── Helpers ─────────────────────────── */

const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now() + Math.random()));
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const strList = (v: unknown) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
const unique = (a: string[]) => [...new Set(a.filter(Boolean))];
const hourLabel = (h: number) => (h === 0 || h === 24 ? "12am" : h === 12 ? "12pm" : h < 12 ? `${h}am` : `${h - 12}pm`);
const isYes = (t: string) => /^(y|yes|yeah|yep|ok|okay|sure|correct|looks good|good|perfect|go|continue|next|weiter|ja|passt|👍)[.! ]*$/i.test(t.trim());
const zoneLabel = (z: string) => TIME_ZONES.find(([v]) => v === z)?.[1] || z;

function windowLabel(w: SendingWindow) {
  if (!w.enabled) return "Any time";
  const days = DAYS.filter(([d]) => w.days.includes(d)).map(([, l]) => l);
  const dayText = days.length === 5 && !w.days.includes(0) && !w.days.includes(6) ? "Mon–Fri" : days.length === 7 ? "Every day" : days.join(", ");
  return `${dayText} · ${hourLabel(w.startHour)}–${hourLabel(w.endHour)} · ${zoneLabel(w.timeZone)}`;
}

function sizeRange(keys: string[]) {
  const picked = COMPANY_SIZES.filter((s) => keys.includes(s.key));
  if (!picked.length) return { min: 0, max: 0 };
  const min = Math.min(...picked.map((s) => s.min));
  const max = picked.some((s) => s.max == null) ? 0 : Math.max(...picked.map((s) => s.max as number));
  return { min, max };
}

function sizesFromNumbers(min: number, max: number) {
  return COMPANY_SIZES.filter((s) => (s.max == null ? max === 0 || max >= s.min : s.max >= min && (max === 0 || s.min <= max))).map((s) => s.key);
}

function titleCase(word: string) {
  if (/^[A-Z]{2,}s?$/.test(word)) return word.replace(/s$/, "");
  // Keep words that already have their own capitals (SaaS, HubSpot, B2B, NYC).
  return word.split(/(\s+|-)/).map((w) => (/[a-z][A-Z]|^[A-Z0-9]{2,}$/.test(w) ? w : /^(of|and|for|the|in)$/i.test(w) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())).join("");
}

function singular(phrase: string) {
  const words = phrase.trim().split(/\s+/);
  const last = words.pop() || "";
  let one = last;
  if (/^[A-Z]{2,}s$/.test(last)) one = last.slice(0, -1);
  else if (/ies$/i.test(last)) one = last.replace(/ies$/i, "y");
  else if (/(ss|us|is)$/i.test(last)) one = last;
  else if (/s$/i.test(last)) one = last.slice(0, -1);
  return [...words, one].join(" ");
}

const SIZE_WORDS: [RegExp, string[]][] = [
  [/\b(solo|freelance|one-person|tiny)\b/i, ["1-10"]],
  [/\b(small|smb|smbs|small business(es)?)\b/i, ["1-10", "11-50"]],
  [/\b(mid-?size|medium|mid-?market)\b/i, ["51-200", "201-500"]],
  [/\b(enterprise|large|big)\b/i, ["1001-5000", "5001+"]],
];

/** Turns "I need to reach out to consultants in New York" into agent targeting. */
function parseTargeting(raw: string, knowledge: Record<string, unknown>): Targeting {
  const text = raw.replace(/\s+/g, " ").trim();
  let rest = text
    .replace(/^(hi|hey|hello)[,!.]?\s*/i, "")
    .replace(/^(i|we)\s+(need|want|would like|'d like)\s+(to\s+)?/i, "")
    .replace(/^(please\s+)?(reach out to|reach|find|target|contact|get in touch with|connect with|talk to|message|look for|search for)\s+/i, "")
    .replace(/^(more\s+)?(people|leads|customers|clients)\s+(like|such as)\s+/i, "");

  // Locations: "... in New York", "... based in Germany"
  let locations: string[] = [];
  const locMatch = rest.match(/\b(?:based\s+in|located\s+in|in|from|across)\s+(?:the\s+)?([A-Za-z][^.,;!?]*?)(?=\s+(?:who|that|with|which|working|at|of)\b|[.,;!?]|$)/i);
  if (locMatch && !/\b(compan|startup|firm|agenc|business|industry|space|sector|saas|tech|house)/i.test(locMatch[1])) {
    locations = locMatch[1].split(/\s*(?:,|\band\b|\bor\b|\/)\s*/).map((s) => titleCase(s.trim())).filter(Boolean);
    rest = rest.replace(locMatch[0], " ");
  }

  // Company size: "10-50 people", "11–50 employees", "small companies"
  let sizes: string[] = [];
  const num = rest.match(/(\d{1,5})\s*(?:-|–|to)\s*(\d{1,5})\s*(?:people|employees|staff|person)/i);
  const under = rest.match(/(?:under|less than|fewer than|up to)\s*(\d{1,5})\s*(?:people|employees|staff)/i);
  if (num) { sizes = sizesFromNumbers(Number(num[1]), Number(num[2])); rest = rest.replace(num[0], " "); }
  else if (under) { sizes = sizesFromNumbers(1, Number(under[1])); rest = rest.replace(under[0], " "); }
  else for (const [re, keys] of SIZE_WORDS) if (re.test(rest)) { sizes = keys; break; }

  // Skip companies that already employ ... ("without HR", "no in-house HR")
  let skipStaff: string[] = [];
  if (/\b(without|no|don'?t have( an?)?|not having)\s+(in-house\s+|internal\s+|an?\s+)?(hr|human resources|people team)\b/i.test(text)) {
    skipStaff = ["Human Resources", "HR Manager", "Head of People", "People Operations", "Talent Acquisition", "Recruiter", "HR Director"];
  }

  // Industry: "... of SaaS companies", "... at agencies", "... in fintech"
  let industry = "";
  const ind = rest.match(/\b(?:of|at|from|in|for)\s+(?:small\s+|mid-?size\s+|large\s+|b2b\s+)?([^,.;!?]*?)\s*(companies|company|startups|startup|firms|firm|agencies|agency|businesses|business|brands|practices|clinics|studios)\b/i);
  if (ind) {
    const core = ind[1].replace(/\b(with|who|that)\b.*$/i, "").trim();
    industry = core ? titleCase(core) : titleCase(ind[2].replace(/s$/i, ""));
    rest = rest.replace(ind[0], " ");
  }

  // Job titles: what's left before "who/that/with".
  const rolePart = rest.split(/\b(?:who|that|which|with|working|looking)\b/i)[0]
    .replace(/\b(small|mid-?size|large|b2b|the|some|all|any)\b/gi, " ")
    .trim();
  let titles = rolePart
    .split(/\s*(?:,|\band\b|\bor\b|\/|&)\s*/i)
    .map((t) => t.replace(/[^\p{L}\p{N}\s-]/gu, "").trim())
    .filter((t) => t && t.length <= 40 && !/^(people|person|leads|someone|anyone|companies|businesses)$/i.test(t))
    .map((t) => titleCase(singular(t)));
  titles = unique(titles).slice(0, 12);

  // Fill gaps from Knowledge.
  const profile = (knowledge.businessProfile && typeof knowledge.businessProfile === "object" ? knowledge.businessProfile : {}) as Record<string, unknown>;
  if (!titles.length) titles = strList(profile.decisionMakers).slice(0, 8);
  if (!locations.length) locations = strList(profile.targetLocations).slice(0, 6);
  if (!sizes.length) {
    const min = Number(profile.companySizeMin) || 0;
    const max = Number(profile.companySizeMax) || 0;
    if (min || max) sizes = sizesFromNumbers(min || 1, max);
  }
  if (!industry) industry = strList(profile.targetDetails)[0] || "";

  const who = titles[0] ? `${titles[0]}s` : industry || "Ideal customers";
  const name = `${who}${locations[0] ? ` in ${locations[0]}` : ""}`.slice(0, 60);
  return { name, prompt: text, industry, titles, locations, skipStaff, sizes };
}

/** Lines like "titles: Founder, CEO" or "locations: Boston" change one field. */
function applyEdits(t: Targeting, raw: string): Targeting | null {
  const next = { ...t };
  let changed = false;
  for (const line of raw.split(/\n|;/)) {
    const m = line.match(/^\s*(titles?|job titles?|roles?|locations?|location|places?|industry|size|company size|skip|exclude|name)\s*[:=]\s*(.+)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    const items = value.split(/\s*(?:,|\band\b|\/)\s*/i).map((s) => s.trim()).filter(Boolean);
    if (/title|role/.test(key)) next.titles = unique(items.map(titleCase));
    else if (/location|place/.test(key)) next.locations = items;
    else if (key === "industry") next.industry = value;
    else if (/size/.test(key)) {
      const n = value.match(/(\d+)\s*(?:-|–|to)\s*(\d+)/);
      next.sizes = n ? sizesFromNumbers(Number(n[1]), Number(n[2])) : [];
    } else if (/skip|exclude/.test(key)) next.skipStaff = unique(items.map(titleCase));
    else if (key === "name") next.name = value.slice(0, 60);
    changed = true;
  }
  return changed ? next : null;
}

function parseWindow(raw: string, base: SendingWindow): SendingWindow | null {
  const text = raw.trim();
  if (isYes(text) || /^(default|keep|same)$/i.test(text)) return base;
  if (/\b(any ?time|24\/7|always|no limit)\b/i.test(text)) return { ...base, enabled: false };
  const w = { ...base, enabled: true };
  let changed = false;
  const hours = text.match(/(\d{1,2})(?::00)?\s*(am|pm)?\s*(?:-|–|to|until|bis)\s*(\d{1,2})(?::00)?\s*(am|pm)?/i);
  if (hours) {
    const to24 = (h: number, ap?: string) => (ap?.toLowerCase() === "pm" && h < 12 ? h + 12 : ap?.toLowerCase() === "am" && h === 12 ? 0 : h);
    const start = to24(Number(hours[1]), hours[2]);
    let end = to24(Number(hours[3]), hours[4] || (hours[2] && Number(hours[3]) <= start ? "pm" : undefined));
    if (end <= start && end < 12) end += 12;
    if (start >= 0 && start <= 23 && end > start && end <= 24) { w.startHour = start; w.endHour = end; changed = true; }
  }
  const zone = TIME_ZONES.find(([, , re]) => re.test(text));
  if (zone) { w.timeZone = zone[0]; changed = true; }
  if (/\b(every ?day|daily|7 days|weekends? too|incl(uding)? weekends?)\b/i.test(text)) { w.days = [0, 1, 2, 3, 4, 5, 6]; changed = true; }
  else if (/\b(weekdays|mon(day)?\s*(-|–|to)\s*fri(day)?)\b/i.test(text)) { w.days = [1, 2, 3, 4, 5]; changed = true; }
  return changed ? w : null;
}

/** **bold** and `code` in chat bubbles. */
function RichText({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("**") && p.endsWith("**") ? <strong key={i}>{p.slice(2, -2)}</strong>
          : p.startsWith("`") && p.endsWith("`") ? <code key={i}>{p.slice(1, -1)}</code>
            : <span key={i}>{p}</span>)}
    </>
  );
}

/** A step is "Label" or "Label\nwhat Bantico thought". */
const stepLabel = (st: string) => st.split("\n")[0];
const stepDetail = (st: string) => st.split("\n").slice(1).join(" ").trim();

/** Icon for one thinking step, picked from its wording. */
function StepIcon({ label }: { label: string }) {
  if (/knowledge|reading/i.test(label)) return <BookOpen size={15} strokeWidth={1.8} />;
  if (/checking|picking|finding|looking/i.test(label)) return <Search size={15} strokeWidth={1.8} />;
  if (/putting|updating|building/i.test(label)) return <Wand2 size={15} strokeWidth={1.8} />;
  return <Lightbulb size={15} strokeWidth={1.8} />;
}

/** The small dotted lavender icon used in the sidebar. */
function DottedMark({ size = 36, dark = false }: { size?: number; dark?: boolean }) {
  return (
    <span className={`bai-dottedMark ${dark ? "bai-dottedMarkDark" : ""}`} style={{ width: size, height: size }} aria-hidden="true">
      {Array.from({ length: 16 }, (_, i) => {
        const a = ((i * 360) / 16 - 90) * Math.PI / 180;
        return <i key={i} style={{ left: `${50 + Math.cos(a) * 39}%`, top: `${50 + Math.sin(a) * 39}%`, opacity: .65 + (i % 4) * .11 }} />;
      })}
    </span>
  );
}

/**
 * Pixel-blast background on white, in Serus' colours. Plain 2D canvas.
 */
function PixelBlastBackground() {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const CELL = 5;          // grid step in px
    const DOT = 3;           // pixel size inside each cell (gap = CELL - DOT)
    const SCALE = 2.6;       // clouds across the width (higher = smaller clouds)
    const SPEED = 0.06;      // drift speed
    const SPLIT = 0.012;     // how far the colours split on the edges
    const FRINGE: Record<number, string> = {
      7: "#d9d9d9",  // all channels → light grey (Serus gray-400)
      4: "#f6b4d0",  // pink
      2: "#bfe8c4",  // green
      1: "#b9d8ff",  // blue
      6: "#f7dfa0",  // yellow
      3: "#b5e6ea",  // cyan
      5: "#d4c4f7",  // lavender
    };
    // 8x8 Bayer matrix → thresholds 0..1
    const B8 = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38,
      60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25,
      15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21].map((v) => (v + .5) / 64);
    // Small value-noise + fbm for soft cloud shapes.
    const hash = (x: number, y: number) => {
      const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
      return n - Math.floor(n);
    };
    const noise = (x: number, y: number) => {
      const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
      const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
      const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
      return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    };
    let t = 0;
    const cloud = (x: number, y: number) => {
      const n = noise(x + t, y - t * .4) * .55 + noise(x * 2.1 - t * .7, y * 2.1 + t * .3) * .3
        + noise(x * 4.3 + t * .5, y * 4.3) * .15;
      return Math.max(0, Math.min(1, (n - .42) * 3.2));   // contrast → clear clouds and empty gaps
    };
    let w = 0, h = 0, raf = 0, last = 0;
    const resize = () => {
      w = canvas.clientWidth; h = canvas.clientHeight;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      const cols = Math.ceil(w / CELL), rows = Math.ceil(h / CELL);
      const paths: Record<number, Path2D> = {};
      for (let r = 0; r < rows; r++) {
        const ny = ((r * CELL) / Math.max(w, 1)) * SCALE;
        for (let c = 0; c < cols; c++) {
          const nx = ((c * CELL) / Math.max(w, 1)) * SCALE;
          const th = B8[(c & 7) + (r & 7) * 8];
          const m = (cloud(nx - SPLIT, ny) > th ? 4 : 0) | (cloud(nx, ny) > th ? 2 : 0)
            | (cloud(nx + SPLIT, ny + SPLIT) > th ? 1 : 0);
          if (!m) continue;
          (paths[m] ||= new Path2D()).rect(c * CELL, r * CELL, DOT, DOT);
        }
      }
      for (const key of Object.keys(paths)) {
        ctx.fillStyle = FRINGE[Number(key)];
        ctx.fill(paths[Number(key)]);
      }
    };
    const loop = (now: number) => {
      if (!document.hidden && now - last > 50) {          // ~20 fps is plenty
        t += SPEED * ((now - last) / 50 || 1) * .2; last = now; draw();
      }
      raf = requestAnimationFrame(loop);
    };
    resize();
    draw();
    setShown(true);
    if (!still) raf = requestAnimationFrame(loop);
    const onResize = () => { resize(); draw(); };
    window.addEventListener("resize", onResize);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", onResize); };
  }, []);
  return (
    <div className="bai-wave" aria-hidden="true">
      <canvas ref={ref} style={{ opacity: shown ? 1 : 0 }} />
    </div>
  );
}

function parseStoredArray<T>(key: string): T[] {
  try {
    const data = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function isRunning(a: Record<string, unknown>) {
  const status = str(a.status).toLowerCase();
  return a.active !== false && (a.active === true || ["active", "running", "live"].includes(status)) &&
    !["paused", "stopped", "disabled", "archived"].includes(status);
}

// useSearchParams needs a Suspense boundary in the App Router.
export default function BanticoAIPage() {
  return <Suspense fallback={null}><BanticoAIChat /></Suspense>;
}

function BanticoAIChat() {
  const { organisationId, workspaceId, user } = useWorkspace();
  const orgId = typeof organisationId === "string" ? organisationId : "";
  const wsId = typeof workspaceId === "string" ? workspaceId : "";
  const userId = typeof user?.uid === "string" ? user.uid : "";

  const router = useRouter();
  const pathname = usePathname() || "/admin/bantico-ai";
  const searchParams = useSearchParams();
  const chatParam = searchParams?.get("chat") || "";
  // Chats are saved in Firestore (WorkSpace/{ws}/AskAiChats/{id}) and listed under
  // Ask AI in the main sidebar. ?chat=<id> opens one.
  const [chatId, setChatId] = useState<string>("");
  const loadedChat = useRef<string>("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [step, setStep] = useState<Step>("who");
  const [thinking, setThinking] = useState(false);
  const [thinkingLabel, setThinkingLabel] = useState("Thinking");
  const [liveSteps, setLiveSteps] = useState<string[]>([]);
  const [liveIndex, setLiveIndex] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [targeting, setTargeting] = useState<Targeting | null>(null);
  const [accepted, setAccepted] = useState("");
  const [followUp, setFollowUp] = useState("");
  const [delayDays, setDelayDays] = useState(3);
  const [sendWindow, setSendWindow] = useState<SendingWindow>(DEFAULT_WINDOW);
  const [keepExisting, setKeepExisting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [activating, setActivating] = useState(false);
  const [activated, setActivated] = useState(false);

  const [knowledge, setKnowledge] = useState<Record<string, unknown>>({});
  const [agents, setAgents] = useState<AgentRow[]>([]);
  const [chats, setChats] = useState<{ id: string; title: string; updatedAtMs: number }[]>([]);
  const [moreOpen, setMoreOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const threadEnd = useRef<HTMLDivElement | null>(null);

  // Knowledge + this customer's agents (for defaults and the existing follow-up agent).
  async function loadWorkspace() {
    if (!orgId || !wsId) return;
    try {
      const [ws, list] = await Promise.all([
        getDoc(doc(db, "Organisation", orgId, "WorkSpace", wsId)),
        getDocs(collection(db, "Organisation", orgId, "WorkSpace", wsId, "Agents")),
      ]);
      setKnowledge((ws.data() || {}) as Record<string, unknown>);
      setAgents(list.docs.map((d) => ({ id: d.id, data: (d.data() || {}) as Record<string, unknown> })));
    } catch (error) {
      console.warn("[Ask AI] Could not load workspace:", error);
    }
  }
  useEffect(() => { void loadWorkspace(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [orgId, wsId]);
  // Saved chats for the sidebar, newest first.
  useEffect(() => {
    if (!orgId || !wsId) return;
    const q = query(collection(db, "Organisation", orgId, "WorkSpace", wsId, "AskAiChats"), orderBy("updatedAtMs", "desc"), limit(60));
    return onSnapshot(q, (snap) => setChats(snap.docs.map((d) => ({
      id: d.id, title: str(d.data().title) || "New chat", updatedAtMs: Number(d.data().updatedAtMs) || 0,
    }))), (error) => console.warn("[Ask AI] Could not load chats:", error));
  }, [orgId, wsId]);
  // Running "Thinking 3s" timer while Bantico works.
  useEffect(() => {
    if (!thinking) return;
    const t0 = Date.now();
    const id = window.setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 250);
    return () => window.clearInterval(id);
  }, [thinking]);
  useEffect(() => { threadEnd.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, thinking]);

  const linkedInAgents = useMemo(() => agents.filter((a) => strList(a.data.sources).includes("linkedin")), [agents]);
  // The customer's LinkedIn follow-up agent: the active one first, else the newest with a first message.
  const existingFollowUp = useMemo(() => {
    const list = linkedInAgents.filter((a) => str(a.data.type).toLowerCase() === "followups");
    return list.find((a) => isRunning(a.data)) ||
      list.find((a) => str((a.data.followUp as Record<string, unknown> | undefined)?.afterConnectionAccepted)) || null;
  }, [linkedInAgents]);
  // Sending hours already used by this customer (they're synced across LinkedIn agents).
  const savedWindow = useMemo<SendingWindow>(() => {
    const w = linkedInAgents.map((a) => a.data.sendingWindow as SendingWindow | undefined).find((x) => x && typeof x === "object");
    return w ? { ...DEFAULT_WINDOW, ...w } : DEFAULT_WINDOW;
  }, [linkedInAgents]);

  function push(message: Omit<ChatMessage, "id">) {
    setMessages((m) => [...m, { id: uid(), ...message }]);
  }
  /** Bantico answers after a short "thinking" pause. */
  function reply(message: Omit<ChatMessage, "id" | "from">, nextStep?: Step, steps: string[] = []) {
    const perStep = 900;
    const total = Math.max(550, steps.length * perStep);
    const started = Date.now();
    setThinkingLabel(steps[0] ? stepLabel(steps[0]) : "Thinking");
    setLiveSteps(steps);
    setLiveIndex(0);
    setElapsed(0);
    setThinking(true);
    steps.forEach((label, i) => { if (i) window.setTimeout(() => { setThinkingLabel(stepLabel(label)); setLiveIndex(i); }, i * perStep); });
    window.setTimeout(() => {
      setThinking(false);
      push({ from: "bantico", ...message, ...(steps.length ? { steps, seconds: Math.max(1, Math.round((Date.now() - started) / 1000)) } : {}) });
      if (nextStep) setStep(nextStep);
    }, total);
  }

  function resetChat() {
    setMessages([]); setStep("who"); setTargeting(null); setAccepted(""); setFollowUp("");
    setDelayDays(3); setSendWindow(savedWindow); setKeepExisting(false); setActivated(false); setNotice("");
    setChatId(""); loadedChat.current = "";
    if (chatParam) router.push(pathname);
  }

  // Open a saved chat from the sidebar (?chat=<id>).
  useEffect(() => {
    if (!orgId || !wsId) return;
    if (!chatParam) {
      if (loadedChat.current) { loadedChat.current = ""; setChatId(""); setMessages([]); setStep("who"); setTargeting(null); }
      return;
    }
    if (chatParam === loadedChat.current || chatParam === chatId) return;
    loadedChat.current = chatParam;
    void (async () => {
      try {
        const snap = await getDoc(doc(db, "Organisation", orgId, "WorkSpace", wsId, "AskAiChats", chatParam));
        if (!snap.exists()) return;
        const c = (snap.data() || {}) as Record<string, unknown>;
        setChatId(chatParam);
        setMessages(Array.isArray(c.messages) ? (c.messages as ChatMessage[]) : []);
        setStep((str(c.step) as Step) || "who");
        setTargeting((c.targeting as Targeting) || null);
        setAccepted(str(c.accepted)); setFollowUp(str(c.followUp));
        setDelayDays(Number(c.delayDays) || 3);
        setSendWindow((c.sendWindow as SendingWindow) || DEFAULT_WINDOW);
        setKeepExisting(c.keepExisting === true); setActivated(c.activated === true);
      } catch (error) {
        console.warn("[Ask AI] Could not open chat:", error);
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatParam, orgId, wsId]);

  // Save the chat after every change (first message creates it).
  useEffect(() => {
    if (!orgId || !wsId || !messages.length || thinking) return;
    const firstUser = messages.find((m) => m.from === "user");
    const title = (targeting?.name || firstUser?.text || "New chat").slice(0, 80);
    const clean = JSON.parse(JSON.stringify(messages)) as ChatMessage[];
    const data = {
      title, messages: clean, step, targeting: targeting || null, accepted, followUp, delayDays,
      sendWindow, keepExisting, activated, updatedAt: serverTimestamp(), updatedAtMs: Date.now(),
      createdByUid: userId || null,
    };
    const id = chatId || doc(collection(db, "Organisation", orgId, "WorkSpace", wsId, "AskAiChats")).id;
    if (!chatId) { setChatId(id); loadedChat.current = id; window.history.replaceState(null, "", `?chat=${id}`); }
    setDoc(doc(db, "Organisation", orgId, "WorkSpace", wsId, "AskAiChats", id),
      { ...data, ...(chatId ? {} : { createdAt: serverTimestamp(), createdAtMs: Date.now() }) }, { merge: true })
      .catch((error) => console.warn("[Ask AI] Could not save chat:", error));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, step, thinking, activated]);

  function rememberPrompt(_prompt: string) { /* chats are saved to Firestore automatically */ }

  function openChat(id: string) {
    if (id === chatId) return;
    router.push(`${pathname}?chat=${id}`);
  }

  async function deleteChat(id: string) {
    if (!orgId || !wsId) return;
    try {
      await deleteDoc(doc(db, "Organisation", orgId, "WorkSpace", wsId, "AskAiChats", id));
      if (id === chatId) resetChat();
    } catch (error) {
      console.warn("[Ask AI] Could not delete chat:", error);
    }
  }

  function askMessages() {
    const f = existingFollowUp;
    const opener = str((f?.data.followUp as Record<string, unknown> | undefined)?.afterConnectionAccepted);
    if (f && opener) {
      reply({ text: `You already have a Follow-up agent ("${str(f.data.name) || "Follow-up agent"}"). It sends this after someone accepts:\n\n"${opener.slice(0, 220)}${opener.length > 220 ? "…" : ""}"\n\nType **keep** to use those messages, or **new** to write new ones.` }, "useExisting", ["Checking your agents", "Reading your Follow-up agent"]);
    } else {
      reply({ text: "What should the first message say after someone accepts? Write it exactly the way it should go out. You can use `{{firstName}}` and `{{companyName}}`." }, "accepted", ["Checking your agents"]);
    }
  }

  function askHours() {
    setSendWindow(savedWindow);
    reply({ text: `When should requests and messages go out? Right now: **${windowLabel(savedWindow)}**.\n\nType **ok**, or change it, e.g. "7am-5pm New York", "9-17 Berlin every day" or "any time".` }, "hours", [`Checking your sending hours\nYour LinkedIn agents use ${windowLabel(savedWindow)}.`]);
  }

  function showReview(w: SendingWindow) {
    if (!targeting) return;
    const f = existingFollowUp;
    const fu = (f?.data.followUp || {}) as Record<string, unknown>;
    reply({
      text: "Here's the agent. Check it, then save.",
      review: {
        targeting,
        accepted: keepExisting ? str(fu.afterConnectionAccepted) : accepted,
        followUp: keepExisting ? str(fu.noReply) : followUp,
        delayDays: keepExisting ? Number(fu.delayDays) || 3 : delayDays,
        window: w,
        keepExisting,
        existingName: str(f?.data.name),
      },
    }, "review", [
      `Checking the targeting\n${targeting.titles.join(", ")}${targeting.locations.length ? ` in ${targeting.locations.join(", ")}` : ""}.`,
      `Checking the messages\n${keepExisting ? "Using the messages from your Follow-up agent." : `First message after accept${followUp ? `, follow-up after ${delayDays} days` : ", no follow-up"}.`}`,
      `Putting the agent together\nSending hours: ${windowLabel(w)}. Daily limit comes from your LinkedIn plan.`,
    ]);
  }

  function startFromPrompt(text: string) {
    if (/\b(reddit|twitter|on x|x\.com|email)\b/i.test(text) && !/linkedin/i.test(text)) {
      reply({ text: "Agents made in this chat run on **LinkedIn** for now. For Reddit or X, use **Create agent** at the top. Who should I look for on LinkedIn?" }, "who");
      return;
    }
    rememberPrompt(text);
    const t = parseTargeting(text, knowledge);
    if (!t.titles.length && !t.industry) {
      reply({ text: "Who should Bantico reach? Name a role or a kind of company, e.g. \"consultants in New York\" or \"founders of SaaS companies with 11-50 people\"." }, "who");
      return;
    }
    setTargeting(t);
    const profile = (knowledge.businessProfile && typeof knowledge.businessProfile === "object" ? knowledge.businessProfile : {}) as Record<string, unknown>;
    const offer = str(profile.offering) || str(profile.description).slice(0, 140);
    const sells = offer ? `You sell: ${offer.slice(0, 140)}${offer.length > 140 ? "…" : ""}` : "No product saved in Knowledge yet, so I'm going only by your message.";
    reply({ text: "I read your Knowledge and your message. Here's who I'd look for on LinkedIn:", targeting: t }, "confirm", [
      `Reading your Knowledge\n${sells}`,
      `Picking job titles and locations\nThey want ${t.titles.join(", ") || "decision-makers"}${t.locations.length ? ` in ${t.locations.join(", ")}` : ", no location given"}${t.industry ? `, in ${t.industry}` : ""}.`,
      `Checking company size\n${t.sizes.length ? `${t.sizes.map((x) => x.replace("-", "–")).join(", ")} employees.` : "No size given, so any company size."}${t.skipStaff.length ? " Skipping companies that already have HR." : ""}`,
    ]);
  }

  function handleSend(raw: string) {
    const text = raw.trim();
    if (!text || thinking || saving) return;
    push({ from: "user", text });

    switch (step) {
      case "who": {
        startFromPrompt(text);
        return;
      }
      case "confirm": {
        if (!targeting) return;
        if (isYes(text)) { askMessages(); return; }
        const edited = applyEdits(targeting, text) || parseTargeting(text, knowledge);
        setTargeting(edited);
        reply({ text: "Updated. Here's the new targeting:", targeting: edited }, undefined, ["Updating the targeting"]);
        return;
      }
      case "useExisting": {
        if (/^(keep|k|use (them|those|it)|yes|ok)/i.test(text)) {
          setKeepExisting(true);
          askHours();
        } else if (/^(new|n|write new|replace|change)/i.test(text)) {
          setKeepExisting(false);
          reply({ text: "What should the first message say after someone accepts? You can use `{{firstName}}` and `{{companyName}}`." }, "accepted");
        } else {
          reply({ text: "Type **keep** to use the existing messages, or **new** to write new ones." });
        }
        return;
      }
      case "accepted": {
        if (text.length < 8) { reply({ text: "That's very short. Write the full first message the way it should go out." }); return; }
        setAccepted(text);
        reply({ text: "And the follow-up if they don't reply? Type **skip** for no follow-up." }, "followup");
        return;
      }
      case "followup": {
        if (/^(skip|none|no|nein|kein)$/i.test(text)) { setFollowUp(""); askHours(); return; }
        setFollowUp(text);
        reply({ text: "After how many days without a reply should it go out? (1–30, usually **3**)" }, "delay");
        return;
      }
      case "delay": {
        const n = Number((text.match(/\d+/) || [])[0]);
        setDelayDays(n >= 1 && n <= 30 ? n : 3);
        askHours();
        return;
      }
      case "hours": {
        const w = parseWindow(text, sendWindow);
        if (!w) { reply({ text: "I didn't get that. Type **ok**, or something like \"8am-4pm Chicago\" or \"any time\"." }); return; }
        setSendWindow(w);
        showReview(w);
        return;
      }
      case "review": {
        if (/^(save|yes|ok|go)/i.test(text)) { void saveAgent(); return; }
        reply({ text: "Click **Save agent** below. To change something, start a **New chat** on the left." });
        return;
      }
      case "done": {
        // A new description after saving starts the next agent in the same chat.
        setAccepted(""); setFollowUp(""); setDelayDays(3); setKeepExisting(false); setActivated(false);
        startFromPrompt(text);
        return;
      }
    }
  }

  async function saveAgent() {
    if (!targeting || !orgId || !wsId || saving) return;
    setSaving(true);
    const agentsRef = collection(db, "Organisation", orgId, "WorkSpace", wsId, "Agents");
    const range = sizeRange(targeting.sizes);
    const followUpDoc = {
      afterConnectionAccepted: accepted.trim(),
      noReply: followUp.trim(),
      delayDays: Math.max(1, Math.min(30, delayDays || 3)),
      variables: ["{{firstName}}", "{{companyName}}"],
    };
    try {
      // 1) Ideal customers agent: finds people and sends the connection requests.
      const icp = await addDoc(agentsRef, {
        name: targeting.name,
        description: targeting.prompt,
        type: "icp",
        industry: targeting.industry,
        titles: targeting.titles,
        locations: targeting.locations,
        excludedIndustries: [],
        companyNameKeywords: "",
        excludeCompaniesWithStaffTitles: targeting.skipStaff,
        domains: [],
        sources: ["linkedin"],
        companySizes: targeting.sizes,
        companySizeMin: range.min,
        companySizeMax: range.max,
        prospecting: { status: "paused", statusDetail: "Press Start to find people and send requests." },
        followUp: keepExisting ? {} : followUpDoc,
        sendingWindow: sendWindow,
        status: "paused",
        active: false,
        createdVia: "ask_ai",
        createdByUid: userId || null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // 2) Follow-up agent: sends the first message after accept + the no-reply follow-up.
      //    One per customer: reuse the existing one instead of creating a second.
      let followUpId = existingFollowUp?.id || "";
      if (!keepExisting) {
        if (existingFollowUp) {
          await updateDoc(doc(agentsRef, existingFollowUp.id), { followUp: followUpDoc, updatedAt: serverTimestamp() });
        } else {
          const fu = await addDoc(agentsRef, {
            name: "Follow-up agent LinkedIn",
            description: "Sends the first message after a connection is accepted and the follow-up if there's no reply.",
            type: "followups",
            sources: ["linkedin"],
            followUp: followUpDoc,
            replyAgent: { mode: "off", goal: "", link: "" },
            sendingWindow: sendWindow,
            status: "paused",
            active: false,
            createdVia: "ask_ai",
            createdByUid: userId || null,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          followUpId = fu.id;
        }
      }

      // 3) Sending hours are per customer: keep every LinkedIn agent in sync.
      try {
        const all = await getDocs(agentsRef);
        await Promise.all(all.docs
          .filter((d) => d.id !== icp.id && strList((d.data() || {}).sources).includes("linkedin"))
          .map((d) => updateDoc(d.ref, { sendingWindow: sendWindow, updatedAt: serverTimestamp() })));
      } catch (syncError) {
        console.warn("[Ask AI] Could not sync sending hours:", syncError);
      }

      await loadWorkspace();
      setSaving(false);
      setStep("done");
      push({
        from: "bantico",
        text: `Saved **${targeting.name}**. It's paused until you activate it. Once active, it sends up to the safe daily limit for your LinkedIn plan (about 15–30 requests a day), only inside your sending hours.`,
        done: { icpId: icp.id, followUpId },
      });
    } catch (error) {
      console.error("[Ask AI] Could not save agent:", error);
      setSaving(false);
      push({ from: "bantico", text: "I couldn't save the agent. Check your connection and click **Save agent** again." });
    }
  }

  async function activate(icpId: string, followUpId: string) {
    if (!orgId || !wsId || activating) return;
    setActivating(true);
    try {
      const agentsRef = collection(db, "Organisation", orgId, "WorkSpace", wsId, "Agents");
      // Only one LinkedIn follow-up agent may run: leave another active one alone.
      const otherFollowUpRunning = linkedInAgents.some((a) => a.id !== followUpId &&
        str(a.data.type).toLowerCase() === "followups" && isRunning(a.data));
      await updateDoc(doc(agentsRef, icpId), { active: true, status: "active", updatedAt: serverTimestamp() });
      if (followUpId && !otherFollowUpRunning) {
        await updateDoc(doc(agentsRef, followUpId), { active: true, status: "active", updatedAt: serverTimestamp() });
      }
      setActivated(true);
      await loadWorkspace();
      push({ from: "bantico", text: "Active. Bantico is searching LinkedIn now and will start sending inside your sending hours." });
    } catch (error) {
      console.error("[Ask AI] Could not activate:", error);
      push({ from: "bantico", text: "I couldn't activate it. Open the agent and press **Activate** there." });
    } finally {
      setActivating(false);
    }
  }

  const placeholder = {
    who: "Who should Bantico reach? e.g. consultants in New York",
    confirm: "Type yes, or change something…",
    useExisting: "keep or new",
    accepted: "Write the first message…",
    followup: "Write the follow-up, or type skip…",
    delay: "Days to wait, e.g. 3",
    hours: "ok, or e.g. 7am-5pm New York",
    review: "Click Save agent below",
    done: "Describe another agent…",
  }[step];

  // Group like ChatGPT/Claude: Today, Yesterday, Previous 7 days, Previous 30 days, then by month.
  const chatGroups = (() => {
    const day = 24 * 60 * 60 * 1000;
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const today = start.getTime();
    const groups: { label: string; items: typeof chats }[] = [];
    const add = (label: string, c: (typeof chats)[number]) => {
      const g = groups.find((x) => x.label === label);
      if (g) g.items.push(c); else groups.push({ label, items: [c] });
    };
    for (const c of chats) {
      const t = c.updatedAtMs;
      const label = t >= today ? "Today" : t >= today - day ? "Yesterday" : t >= today - 7 * day ? "Previous 7 days"
        : t >= today - 30 * day ? "Previous 30 days" : new Date(t).toLocaleDateString("en-US", { month: "long", year: "numeric" });
      add(label, c);
    }
    return groups;
  })();
  const started = messages.length > 0;

  const composer = (
    <div className="bai-chatComposer">
      <PromptInput layout="expanded" onSubmit={(message) => handleSend(message.text)} status={thinking || saving ? "submitted" : "ready"}>
        {/* "Agent" layout from HextaUI: the body sits in a muted inset with a footer row. */}
        <PromptInputInset>
          <PromptInputBody>
            <PromptInputTools>
              <PromptInputSelect
                label="Agent"
                options={[{ value: "icp", label: "Ideal customers", icon: <Target />, description: "Finds people on LinkedIn and sends requests" }]}
                value="icp"
                onValueChange={() => undefined}
              />
            </PromptInputTools>
            <PromptInputTextarea autoFocus placeholder={placeholder} className="min-h-16" />
            <PromptInputActions>
              <PromptInputSubmit />
            </PromptInputActions>
          </PromptInputBody>
          <PromptInputFooter>
            <PromptInputSelect
              label="Source"
              options={[{ value: "linkedin", label: "LinkedIn", icon: <Linkedin />, description: "Connection requests and messages" }]}
              value="linkedin"
              onValueChange={() => undefined}
            />
            <PromptInputSelect
              label="Sending hours"
              options={[{ value: "hours", label: windowLabel(savedWindow), icon: <Clock3 />, description: "Change them in the chat" }]}
              value="hours"
              onValueChange={() => undefined}
            />
            <Link href="/admin/agents" className="bai-footerLink"><Bot size={14} /> Agents{agents.length ? ` (${agents.length})` : ""}</Link>
          </PromptInputFooter>
        </PromptInputInset>
        {!started ? (
          <PromptInputSuggestions
            className="pt-3"
            suggestions={SUGGESTIONS.map((x) => { const Icon = x.icon; return { label: x.label, prompt: x.prompt, icon: <Icon data-icon="inline-start" /> }; })}
          />
        ) : null}
      </PromptInput>
    </div>
  );

  return (
    <div className={"bai-app"}>
      <style jsx global>{`
/* Bantico AI single-page styling; the baI-* classes prevent global collisions. */
.bai-app {
  --canvas:#fafafa; --ink:#171717; --muted:#8f8f8f; --muted2:#666;
  --purple:#b8a4f8; --purple-light:#f6f2ff; --purple-hover:#e1d8fd;
  display:flex; min-height:100vh; width:100%; background:var(--canvas); color:var(--ink);
  font-family:Geist,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; font-size:14px;
  -webkit-font-smoothing:antialiased; letter-spacing:-.01em;
}
.bai-app *, .bai-app *::before, .bai-app *::after {box-sizing:border-box;}
.bai-app button,.bai-app input,.bai-app textarea,.bai-app select {font:inherit;}
.bai-app button {cursor:pointer;}
.bai-app button:focus-visible,.bai-app a:focus-visible,.bai-app input:focus-visible,.bai-app textarea:focus-visible,.bai-app select:focus-visible {outline:2px solid #a290e5;outline-offset:3px;}
.bai-app a {text-decoration:none; color:inherit;}
.bai-sidebar {width:220px; flex:0 0 220px; position:sticky; top:0; height:100vh; display:flex; flex-direction:column; padding:14px 8px 9px; background:var(--canvas); z-index:5;}
.bai-logo {height:32px; display:flex; gap:10px; align-items:center; padding-left:8px; font-size:19px; font-weight:500; letter-spacing:-.75px; margin-bottom:15px;}
.bai-logoMark {height:18px;width:18px;border-radius:50%;background:#111;display:grid;place-items:center;transform:rotate(-27deg);}
.bai-logoMark span {width:6px;height:6px;border-radius:50%;background:#fff;transform:translate(2px,-2px);}
.bai-navigation {display:flex;flex-direction:column;gap:2px;}
.bai-navItem {height:34px;display:flex;align-items:center;gap:10px;border-radius:9px;padding:0 10px;font-size:13.5px;font-weight:500;transition:background .15s;}
.bai-navItem svg {flex-shrink:0;}
.bai-navItem:hover {background:#f0f0f0;}
.bai-navActive {background:#efefef;}
.bai-navigationGroup {padding-top:12px;margin-top:5px;border-top:1px solid #eaeaea;}
.bai-sidebarSearch {margin-top:13px;padding-top:12px;border-top:1px solid #e9e9e9;}
.bai-newSearch {display:flex;align-items:center;gap:10px;width:100%;height:36px;background:none;border:0;padding:0 10px;text-align:left;font-weight:500;}
.bai-keyboardHint {margin-left:auto;font-size:10px;background:#eee;padding:2px 5px;border-radius:5px;color:#888;}
.bai-historyTitle {display:flex;align-items:center;gap:10px;padding:9px 10px;font-weight:500;}
.bai-historyCount {margin-left:auto;color:#aaa;font-size:11px;}
.bai-historySearch {height:27px;border:1px solid #d7d7d7;background:#fff;border-radius:20px;display:flex;gap:6px;align-items:center;padding:0 10px;color:#999;margin:1px 0 11px;box-shadow:0 1px 1px #00000004;}
.bai-historySearch input {background:transparent;border:0;min-width:0;flex:1;outline:none;font-size:11px;}
.bai-historySearch input:focus-visible{outline:none;}
.bai-historySearch input::placeholder {color:#aaa;}
.bai-historyItems {display:flex;flex-direction:column;gap:2px;min-height:24px;}
.bai-historyItem {max-width:100%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;background:none;border:0;color:#797979;font-size:11.5px;padding:9px 8px;text-align:left;border-radius:8px;}
.bai-historyItem:hover,.bai-historyItemActive {background:#efefef;color:#171717;}
.bai-noHistory {font-size:11px;color:#aaa;margin:2px 8px;}
.bai-sidebarBottom {margin-top:auto; border-top:1px solid #eaeaea;padding-top:8px;}
.bai-moreToggle{display:flex;width:100%;align-items:center;gap:10px;background:transparent;border:0;border-radius:9px;height:34px;padding:0 10px;margin-bottom:8px;text-align:left;font-size:12px;color:#777;}
.bai-moreToggle:hover{background:#eee;}
.bai-moreToggle span{flex:1;}
.bai-moreLinks{display:flex;flex-direction:column;padding-bottom:8px;}
.bai-workspace {width:100%;display:flex;align-items:center;gap:8px;text-align:left;padding:8px;background:white;border:1px solid #eee;border-radius:14px;box-shadow:0 2px 3px #00000008;}
.bai-workspaceBadge {height:29px;width:29px;display:grid;place-items:center;border-radius:50%;background:#171717;color:white;font-weight:600;}
.bai-workspaceName {flex:1;font-size:12px;font-weight:600;display:flex;flex-direction:column;gap:2px;}
.bai-workspaceName small {color:#999;font-size:11px;font-weight:400;}
.bai-mainColumn {flex:1; min-width:0; min-height:100vh;display:flex;flex-direction:column;}
.bai-header {height:72px;display:flex;align-items:center;justify-content:flex-end;gap:15px;padding:10px 21px 10px 24px;flex-shrink:0;}
.bai-headerAgentButton {border:0;background:#171717;color:#fff;display:inline-flex;align-items:center;gap:9px;border-radius:30px;padding:0 18px;height:40px;font-size:13px;font-weight:500;}
.bai-headerAgentButton:hover{background:#333;}
.bai-headerCircle,.bai-creditPill {height:40px;min-width:40px;display:flex;align-items:center;justify-content:center;gap:8px;border:0;border-radius:25px;background:#fff;box-shadow:0 1px 3px #00000005;}
.bai-creditPill {min-width:69px;padding:0 14px;font-size:12px;}
.bai-headerCircle:hover,.bai-creditPill:hover{background:#f1f1f1;}
.bai-headerMenuWrap{position:relative;}
.bai-avatar {height:40px;width:40px;border:0;border-radius:50%;background:#7b239f;color:#fff;font-size:17px;display:grid;place-items:center;}
.bai-content {flex:1;display:flex;min-height:0;justify-content:center;align-items:center;padding:30px 24px 70px;}
.bai-hero {width:100%;max-width:627px;display:flex;flex-direction:column;align-items:center;gap:28px;transform:translateY(12px);}
.bai-heroTitleWrap {display:flex;flex-direction:column;align-items:center;gap:9px;}
.bai-heroGlyph{display:grid;place-items:center;width:36px;height:36px;color:#b8a4f8;animation:appear .45s ease-out;}
.bai-heroTitleWrap h1 {margin:0;font-family:"Reckless Standard","Instrument Serif",Georgia,serif;font-size:40px;line-height:1.25;font-weight:400;letter-spacing:-.8px;text-align:center;white-space:nowrap;}
.bai-searchSection {display:flex;flex-direction:column;align-items:center;gap:16px;width:100%;}
.bai-composer {width:100%;max-width:560px;background:#fff;border-radius:30px;box-shadow:0 9px 18px -6px #0000001c,0 1px 2px #0000000a;padding:13px 15px 15px;}
.bai-tabs {display:flex;align-items:center;justify-content:space-between;gap:4px;margin-bottom:16px;}
.bai-tab {border:0;background:transparent;color:#777;border-radius:20px;padding:7px 9px;display:flex;align-items:center;justify-content:center;gap:7px;height:33px;white-space:nowrap;font-size:11.5px;transition:background .15s,color .15s;}
.bai-tab svg {flex-shrink:0;}
.bai-tab:hover {background:#f4f4f4;color:#333;}
.bai-tabActive,.bai-tabActive:hover {background:#f2f2f2;color:#171717;font-weight:600;}
.bai-brandLetter {display:inline-flex;align-items:center;justify-content:center;width:15px;font-size:12px;font-weight:700;letter-spacing:-1px;}
.bai-composerBody {height:55px;padding:0 5px;}
.bai-composerBody input {width:100%;height:25px;border:0;background:transparent;outline:none;color:#171717;letter-spacing:-.26px;font-size:14px;}
.bai-composerBody input:focus-visible {outline:none;}
.bai-composerBody input::placeholder {color:#b0b0b0;}
.bai-composerFooter {display:flex;gap:8px;align-items:flex-end;min-height:48px;}
.bai-popupAnchor {position:relative;}
.bai-durationButton,.bai-modeButton {height:31px;display:flex;align-items:center;gap:7px;border:0;padding:0 10px;border-radius:11px;white-space:nowrap;color:#5d5d5d;background:#f1f1f1;font-size:11.5px;font-weight:500;}
.bai-durationButton:hover{background:#e7e7e7;}
.bai-durationButton:focus:not(:focus-visible){outline:none;box-shadow:none;}
.bai-modeButton{background:var(--purple-light);color:#282136;}
.bai-modeButton:hover{background:var(--purple-hover);}
.bai-modeIcon{color:#7567bf;display:grid;place-items:center;}
.bai-searchButton {height:47px;display:flex;align-items:center;gap:14px;margin-left:auto;background:var(--purple);color:#15131a;border:0;border-radius:30px;padding:0 19px 0 22px;font-size:16px;font-weight:500;letter-spacing:-.2px;transition:background .15s,transform .15s;}
.bai-searchButton:hover:not(:disabled){background:#aa94f3;transform:translateY(12px);}
.bai-searchButton:disabled{opacity:.65;cursor:not-allowed;}
.bai-disclaimer {display:flex;align-items:center;gap:6px;color:#969696;font-size:10.5px;text-align:center;margin:0;line-height:1.35;}
.bai-suggestions {width:100%;display:flex;gap:9px;align-items:center;justify-content:center;flex-wrap:wrap;margin-top:2px;}
.bai-suggestion {display:flex;align-items:center;gap:8px;padding:7px 14px 7px 9px;white-space:nowrap;font-size:11.5px;color:#8e8e8e;background:white;border:0;border-radius:30px;box-shadow:0 2px 9px #0000000b,0 1px 2px #00000006;transition:background .15s,color .15s,transform .15s;}
.bai-suggestion:hover{background:#e1d8fd;color:#19141f;transform:translateY(12px);}
.bai-suggestionIcon{width:34px;height:34px;border-radius:50%;background:#fafafa;display:grid;place-items:center;}
.bai-dropdown{position:absolute;z-index:20;bottom:calc(100% + 8px);left:0;min-width:200px;padding:7px;background:white;border:1px solid #eaeaea;border-radius:15px;box-shadow:0 8px 28px #00000016;}
.bai-dropdownHeading{font-size:11px;color:#999;padding:10px 11px 6px;}
.bai-dropdownOption{width:100%;border:0;background:transparent;display:flex;gap:15px;align-items:center;justify-content:space-between;text-align:left;padding:10px 10px;border-radius:9px;color:#262626;}
.bai-dropdownOption:hover{background:#f5f5f5;}
.bai-dropdownOption span {display:flex;flex-direction:column;gap:4px;}
.bai-dropdownOption strong,.bai-modeOption strong{font-size:12px;font-weight:500;}
.bai-dropdownOption small,.bai-modeOption small{font-size:10.5px;color:#8b8b8b;font-weight:400;}
.bai-durationDropdown{min-width:215px;}
.bai-modeDropdown{min-width:320px;}
.bai-modeOption{display:flex;width:100%;border:0;background:transparent;gap:10px;align-items:center;padding:10px;border-radius:10px;text-align:left;}
.bai-modeOption:hover,.bai-modeOptionActive{background:#f6f4fb;}
.bai-modeOption>span:nth-child(2){display:flex;flex-direction:column;gap:4px;flex:1;}
.bai-optionIcon{width:34px;height:34px;border-radius:10px;display:grid;place-items:center;background:#f2f2f2;}
.bai-modeOptionActive .bai-optionIcon{background:#e8ddff;color:#6d54b1;}
.bai-notificationDropdown{top:calc(100% + 7px);bottom:auto;left:auto;right:0;padding:15px;}
.bai-notificationDropdown strong{font-size:13px;}
.bai-notificationDropdown p{color:#999;font-size:12px;margin:12px 0 0;}
.bai-mobileFooter{display:none;}
.bai-resultsShell{width:min(710px,100%);min-height:520px;display:flex;flex-direction:column;align-items:center;}
.bai-backLink{border:0;background:transparent;display:flex;align-items:center;gap:7px;align-self:flex-start;color:#777;font-size:12px;margin-bottom:60px;}
.bai-resultsHeading{display:flex;align-items:center;gap:10px;}
.bai-resultsHeading h1{font-family:Georgia,serif;font-weight:400;letter-spacing:-.6px;font-size:37px;margin:0;}
.bai-resultsGlyph{color:#a990f6;}
.bai-resultsQuery{font-size:15px;color:#5a5a5a;text-align:center;max-width:560px;margin:12px 0;}
.bai-resultMeta{display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin:6px 0 25px;}
.bai-resultMeta span{display:flex;align-items:center;gap:6px;padding:7px 12px;background:#fff;border:1px solid #eee;border-radius:99px;color:#666;font-size:11px;}
.bai-emptyResultCard{border:1px solid #efefef;background:#fff;border-radius:26px;padding:36px 34px;text-align:center;display:flex;flex-direction:column;align-items:center;max-width:560px;box-shadow:0 3px 10px #00000005;}
.bai-emptyResultIcon{height:50px;width:50px;border-radius:17px;display:grid;place-items:center;color:#9978ed;background:#f6f2ff;}
.bai-emptyResultCard h2{font-size:18px;margin:18px 0 2px;font-weight:600;}
.bai-emptyResultCard p{max-width:440px;font-size:13px;line-height:1.6;color:#777;}
.bai-resultAgentButton{border:0;border-radius:30px;background:#171717;color:#fff;display:flex;align-items:center;gap:7px;height:37px;padding:0 17px;margin-top:12px;}
.bai-toast{position:fixed;bottom:24px;right:25px;z-index:50;display:flex;align-items:center;gap:9px;background:#171717;color:#fff;border-radius:14px;padding:13px 14px;max-width:min(440px,calc(100vw - 30px));box-shadow:0 8px 22px #0002;font-size:12px;}
.bai-toast span{flex:1;line-height:1.4;}
.bai-toast button{background:transparent;border:0;color:#fff;display:grid;place-items:center;}
.bai-modalBackdrop{position:fixed;inset:0;z-index:70;display:flex;align-items:center;justify-content:center;background:#0003;backdrop-filter:blur(3px);padding:18px;}
.bai-modal{position:relative;background:white;width:100%;max-width:550px;max-height:95vh;overflow:auto;border-radius:29px;padding:27px 22px 21px;box-shadow:0 16px 45px #0002;}
.bai-modalProgress{display:flex;gap:6px;margin:4px 0 30px;align-items:center;}
.bai-modalProgress span{width:22px;height:4px;border-radius:5px;background:#8b7bd2;}
.bai-modalProgress i{width:4px;height:4px;background:#d2d2d2;border-radius:50%;}
.bai-modalClose{position:absolute;top:22px;right:20px;border:0;background:transparent;color:#999;}
.bai-modal h2{font-size:22px;letter-spacing:-.5px;margin:0 0 3px;font-weight:600;}
.bai-modalSubtitle{color:#777;font-size:13px;margin:0 0 22px;}
.bai-fieldLabel{font-size:12px;font-weight:600;color:#555;display:block;margin:14px 0 8px;}
.bai-modalInput,.bai-modalTextarea,.bai-modalSelect{border:1px solid #e4e4e4;border-radius:11px;width:100%;font-size:13px;padding:11px 12px;background:#fff;color:#171717;resize:vertical;}
.bai-channelPicker{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;}
.bai-channelChoice{display:flex;align-items:center;gap:8px;border:1px solid #e8e8e8;border-radius:12px;padding:10px;font-size:12px;cursor:pointer;}
.bai-channelChoice input{accent-color:#a58aee;}
.bai-channelChoice span{flex:1;}
.bai-channelChoiceChecked{border-color:#a993eb;background:#fcfaff;}
.bai-modalInfo{display:flex;align-items:flex-start;gap:9px;border-radius:11px;padding:10px 12px;margin:18px 0;background:#f4f4f4;color:#777;font-size:11px;line-height:1.45;}
.bai-modalInfo svg{flex-shrink:0;}
.bai-modalFooter{display:flex;gap:9px;border-top:1px solid #f0f0f0;margin:18px -22px 0;padding:18px 22px 0;}
.bai-cancelButton,.bai-saveButton{display:flex;align-items:center;justify-content:center;gap:5px;border:0;border-radius:26px;background:#f1f1f1;height:39px;flex:1;font-size:12px;}
.bai-saveButton{background:#171717;color:white;}
.bai-saveButton:disabled{background:#999;cursor:not-allowed;}
@keyframes appear {from{opacity:0;transform:scale(.9)}to{opacity:1;transform:scale(1)}}
@media(max-width:1000px){.bai-sidebar{width:190px;flex-basis:190px}.bai-hero{max-width:590px}.bai-suggestion{font-size:11px}.bai-suggestionIcon{width:29px;height:29px}}
@media(max-width:720px){.bai-sidebar{width:56px;flex-basis:56px;padding:13px 6px}.bai-logo{padding-left:10px}.bai-logo>span:last-child,.bai-navItem span,.bai-sidebarSearch,.bai-sidebarBottom {display:none}.bai-navItem{justify-content:center;padding:0;height:42px}.bai-navigationGroup{padding-top:8px}.bai-header{height:66px;gap:8px;padding:10px 13px}.bai-headerAgentButton{padding:0 11px;font-size:11px;height:36px}.bai-creditPill{display:none}.bai-headerCircle,.bai-avatar{height:36px;min-width:36px;width:36px}.bai-content{padding:25px 18px 55px}.bai-heroTitleWrap h1{font-size:34px}.bai-hero{gap:25px}.bai-composer{border-radius:24px;padding:11px}.bai-tabs{gap:1px;justify-content:space-around}.bai-tab{padding:7px 6px;font-size:10px;gap:4px}.bai-composerFooter{flex-wrap:wrap}.bai-searchButton{font-size:13px;height:39px}.bai-durationButton,.bai-modeButton{font-size:10px}.bai-suggestions{gap:7px}.bai-suggestion{white-space:normal}.bai-dropdown{z-index:30}}
@media(max-width:450px){.bai-heroTitleWrap h1{font-size:29px}.bai-content{padding:24px 12px}.bai-tab{flex-direction:column;height:46px;padding:5px 6px;gap:3px;font-size:9px}.bai-composerBody{height:60px}.bai-modeButton,.bai-durationButton{padding:0 7px;font-size:10px}.bai-modeButton{max-width:150px;overflow:hidden;text-overflow:ellipsis}.bai-hero{gap:20px}.bai-suggestions{display:grid;grid-template-columns:1fr}.bai-suggestion{justify-content:flex-start}.bai-resultsHeading h1{font-size:29px}.bai-modal{padding:23px 15px}.bai-modalFooter{margin-left:-15px;margin-right:-15px;padding-left:15px;padding-right:15px}}

/* Reference-accurate Serus-like layout: single-file, no external stylesheet.
   This shell covers the inherited dashboard chrome to prevent double sidebars. */
.bai-app{position:fixed;inset:0;z-index:40;width:100vw;height:100dvh;min-height:0;overflow:hidden;background:#fafafa;}
.bai-dottedMark{position:relative;display:inline-block;flex:none;vertical-align:middle;color:#a996fa;}
.bai-dottedMark i{position:absolute;display:block;width:13%;height:13%;transform:translate(-50%,-50%);border-radius:50%;background:currentColor;}
.bai-dottedMarkDark{color:#161616;}
.bai-sidebar{width:220px;flex:0 0 220px;background:#fafafa;position:relative;top:auto;z-index:3;padding:11px 8px 9px;}
.bai-logo{height:33px;padding-left:9px;margin-bottom:12px;font-size:19px;font-weight:500;letter-spacing:-.7px;gap:10px;}
.bai-logoMark{width:18px;height:18px;}
.bai-navigation{gap:2px;}
.bai-navItem{height:33px;font-size:13px;font-weight:500;border-radius:9px;gap:10px;}
.bai-navActive{background:#f0f0f0;}
.bai-sidebarSearch{margin-top:7px;padding-top:7px;}
/* Don't cover the platform: the main navigation (MainSidebar) stays visible.
   The left column here only holds New chat + the chat history. */
.bai-app{position:relative!important;inset:auto!important;z-index:auto!important;width:100%!important;height:100dvh!important;}
.bai-sidebar .bai-logo,.bai-sidebar .bai-navigation,.bai-sidebar .bai-sidebarBottom{display:none!important;}
.bai-sidebar{width:230px!important;flex:0 0 230px!important;padding:14px 10px!important;border-right:1px solid #efefef;background:#fafafa;}
.bai-chatNav{margin-top:0!important;padding-top:0!important;border-top:0!important;}
/* New chat + history now live in the main sidebar under Ask AI. */
.bai-sidebar{display:none!important;}
/* Inside the platform layout: its header (Create agent, bell, avatar) is already there,
   so the page has no header of its own and scrolls with the platform. */
.bai-header{display:none!important;}
.bai-app{height:auto!important;min-height:calc(100dvh - 110px);overflow:visible!important;}
.bai-mainColumn{height:auto!important;min-height:0;overflow:visible!important;}
.bai-sidebar{position:sticky!important;top:0;height:calc(100dvh - 110px)!important;border-right:0;}
.bai-content{min-height:calc(100dvh - 110px)!important;}
.bai-chat{min-height:calc(100dvh - 110px)!important;}
/* The whole right side scrolls (wheel works anywhere), no visible scrollbar. */
.bai-mainColumn{overflow-y:auto!important;scrollbar-width:none;}
.bai-mainColumn::-webkit-scrollbar{display:none;}
.bai-chat{height:auto!important;min-height:calc(100dvh - 68px);}
.bai-thread{overflow:visible!important;flex:1 0 auto;scrollbar-width:none;}
.bai-thread::-webkit-scrollbar{display:none;}
.bai-chatDock{position:sticky;bottom:0;z-index:2;}
.bai-chatList{scrollbar-width:none;}
.bai-chatList::-webkit-scrollbar{display:none;}
/* Chat history, clean like HextaUI Chat Sidebar. */
.bai-sidebar{min-height:0;}
.bai-chatNav{margin-top:10px;padding-top:10px;border-top:1px solid #ececec;display:flex;flex-direction:column;min-height:0;flex:1;}
.bai-newChat{display:flex;align-items:center;gap:10px;width:100%;height:34px;padding:0 10px;border:0;background:transparent;border-radius:9px;font-size:13px;font-weight:500;color:#171717;text-align:left;}
.bai-newChat:hover{background:#efefef;}
.bai-chatList{margin-top:10px;overflow-y:auto;min-height:0;flex:1;display:flex;flex-direction:column;gap:14px;padding-bottom:10px;}
.bai-chatGroupLabel{margin:0 0 4px;padding:0 10px;font-size:11.5px;color:#9a9a9a;font-weight:500;}
.bai-chatRow{position:relative;display:flex;align-items:center;border-radius:9px;}
.bai-chatRow:hover,.bai-chatRow.is-active{background:#efefef;}
.bai-chatRowBtn{flex:1;min-width:0;border:0;background:transparent;text-align:left;padding:8px 10px;font-size:13px;color:#333;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.bai-chatRow.is-active .bai-chatRowBtn{color:#171717;font-weight:500;}
.bai-chatRowDel{opacity:0;border:0;background:transparent;color:#999;width:28px;height:28px;display:grid;place-items:center;border-radius:7px;margin-right:3px;}
.bai-chatRow:hover .bai-chatRowDel,.bai-chatRowDel:focus-visible{opacity:1;}
.bai-chatRowDel:hover{background:#e2e2e2;color:#171717;}
.bai-newSearch{height:35px;font-size:13px;gap:10px;font-weight:500;}
.bai-historyTitle{background:transparent;border:0;width:100%;height:36px;display:flex;align-items:center;gap:11px;padding:0 9px;text-align:left;font-size:13px;font-weight:500;cursor:pointer;}
.bai-historyTitle span{flex:1;}
.bai-historyTitle:hover,.bai-newSearch:hover{background:#f2f2f2;border-radius:8px;}
.bai-historySearch{height:26px;margin:5px 0 12px;}
.bai-historyItems{gap:2px;}
.bai-noHistory{font-size:11px;margin:1px 8px;color:#929292;}
.bai-sidebarBottom{padding-bottom:3px;}
.bai-moreToggle{margin-bottom:0;}
.bai-mainColumn{height:100dvh;min-height:0;overflow:auto;}
.bai-header{height:68px;gap:14px;padding:8px 20px 8px 24px;}
.bai-headerAgentButton{height:39px;border-radius:24px;padding:0 17px;}
.bai-headerCircle,.bai-creditPill,.bai-avatar{height:39px;min-height:39px;}
.bai-content{min-height:calc(100dvh - 68px);padding:0px 24px 14px;align-items:center;justify-content:center;}
/* Match the reference search field width at Bantico’s current desktop scale. */
.bai-hero{width:100%;max-width:690px;gap:28px;transform:translateY(-2px);margin-inline:auto;}
.bai-heroTitleWrap{gap:12px;}
.bai-heroGlyph{width:42px;height:42px;overflow:visible;}
.bai-solvingHero{width:64px;height:64px;display:flex;align-items:center;justify-content:center;flex:none;transform:scale(.66);transform-origin:center center;}
.bai-suggestionIcon:has(canvas){background:transparent;}

.bai-heroTitleWrap h1{font-family:"Reckless Standard","Instrument Serif",Georgia,"Times New Roman",serif;font-size:40px;font-weight:400;letter-spacing:-1.45px;line-height:1.2;}
.bai-searchSection{width:100%;gap:16px;margin-inline:auto;}
.bai-composer{width:100%;max-width:none;min-height:174px;margin-inline:auto;padding:16px;border-radius:32px;box-shadow:0 9px 18px -6px rgb(0 0 0 / .11),0 1px 2px rgb(0 0 0 / .04);}
.bai-tabs{display:flex;flex-wrap:wrap;justify-content:flex-start;gap:24px;margin-bottom:16px;}
.bai-tab{height:32px;padding:7px 9px;font-size:12px;gap:7px;}
.bai-tabActive{background:#f1f1f1;}
.bai-composerBody{height:56px;padding:0 5px 27px;}
.bai-composerBody input{height:24px;font-size:14px;}
.bai-composerFooter{margin-top:8px;align-items:flex-end;min-height:46px;gap:8px;}
.bai-durationButton,.bai-modeButton{height:32px;padding:0 10px;border-radius:11px;font-size:12px;gap:8px;}
.bai-durationButton{height:30px;padding:0 9px;gap:6px;}
.bai-searchButton{height:46px;padding:0 17px 0 20px;min-width:141px;border-radius:25px;justify-content:center;font-size:14px;font-weight:500;gap:12px;background:#b8a4f8;}
.bai-searchButton:hover:not(:disabled){background:#a992f1;transform:none;}
.bai-searchButton:disabled{opacity:1;color:#171717;background:#b8a4f8;cursor:default;}
.bai-disclaimer{font-size:11px;gap:6px;}
.bai-suggestions{width:100%;margin-top:0;display:flex;flex-wrap:nowrap;gap:8px;align-items:center;justify-content:center;}
.bai-suggestion{height:48px;padding:6px 15px 6px 8px;font-size:12px;gap:8px;flex:0 1 auto;white-space:nowrap;line-height:1;box-shadow:0 2px 9px #0000000b,0 1px 2px #00000006;}
.bai-suggestion:hover{background:#eee6ff;transform:none;}
.bai-suggestionIcon{height:32px;width:32px;flex:none;}
.bai-dropdown{z-index:70;}
.bai-modalBackdrop{z-index:95;}
.bai-toast{z-index:96;}
/* Serus reference popover: w-56, p-2, gap-1, rounded-2xl, soft ring and shadow. */
.bai-durationDropdown {
  position:absolute;
  bottom:calc(100% + 5px);
  left:-4px;
  width:224px;
  min-width:224px;
  display:flex;
  flex-direction:column;
  gap:4px;
  padding:8px;
  border:0;
  border-radius:16px;
  background:#fff;
  box-shadow:0 4px 6px -1px rgb(0 0 0 / 0.10),0 2px 4px -2px rgb(0 0 0 / 0.10),0 0 0 1px rgb(23 23 23 / 0.10);
  color:#171717;
  font-size:12px;
  z-index:70;
  transform-origin:bottom left;
  animation:bai-popover-in 100ms ease-out both;
  font-family:Geist,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
}
.bai-durationHeading {
  padding:4px 12px 8px;
  margin:0;
  color:#8f8f8f;
  font-size:12px;
  line-height:16px;
  font-weight:400;
  white-space:nowrap;
}
.bai-durationOption {
  display:flex;
  align-items:center;
  justify-content:space-between;
  width:100%;
  min-height:40px;
  padding:10px 12px;
  border:0;
  border-radius:12px;
  background:transparent;
  text-align:left;
  font-size:12px;
  line-height:20px;
  font-weight:400;
  color:#8f8f8f;
  cursor:pointer;
  transition:background 150ms ease,color 150ms ease;
}
.bai-durationOption:hover {background:#f2f2f2;color:#171717;}
.bai-durationOption.bai-durationSelected {color:#171717;}
.bai-durationCheck {color:#222;font-size:14px;font-weight:400;line-height:1;}
.bai-durationUpgrade {background:#ebebeb;color:#8f8f8f;border-radius:6px;padding:2px 6px;font-size:11px;font-weight:500;line-height:15px;white-space:nowrap;}
@keyframes bai-popover-in {from{opacity:0;transform:translateY(8px) scale(.95)}to{opacity:1;transform:translateY(0) scale(1)}}
@media(max-width:1000px){.bai-sidebar{width:190px;flex-basis:190px}.bai-hero{max-width:690px;transform:translateY(-2px)}.bai-composer{max-width:none}.bai-suggestion{font-size:11px}}
@media(max-width:720px){.bai-sidebar{width:56px;flex-basis:56px;padding:12px 6px}.bai-header{height:66px;gap:8px}.bai-content{min-height:calc(100dvh - 66px);padding:20px 15px 18px}.bai-hero{max-width:100%;gap:25px;transform:translateY(-2px)}.bai-heroTitleWrap h1{font-size:34px}.bai-tabs{gap:5px;justify-content:space-between;flex-wrap:nowrap}.bai-tab{font-size:10px;padding:6px 5px;gap:4px}.bai-composer{padding:13px;min-height:160px;border-radius:25px}.bai-composerBody{height:56px}.bai-composerFooter{flex-wrap:wrap}.bai-searchButton{height:42px;min-width:118px;font-size:12px}.bai-suggestions{flex-wrap:wrap;gap:7px}.bai-suggestion{height:39px}.bai-newSearch,.bai-historyTitle{display:none}}
@media(max-width:450px){.bai-heroTitleWrap h1{font-size:29px}.bai-composer{padding:12px;min-height:170px}.bai-tabs{gap:1px}.bai-tab{font-size:9px;gap:4px}.bai-composerBody{height:60px}.bai-durationButton,.bai-modeButton{font-size:10px;padding:0 7px}.bai-searchButton{font-size:11px}.bai-suggestions{display:flex;flex-wrap:wrap}.bai-suggestion{white-space:normal}.bai-hero{gap:22px}}


/* Results page: Serus reference layout and responsive spacing. */
.bai-content:has(.bai-resultsShell){display:block;min-height:calc(100dvh - 68px);padding:30px 24px 70px;}
.bai-resultsShell{width:100%;max-width:868px;min-height:0;align-items:stretch;gap:12px;margin:0 auto;}
.bai-backLink{height:40px;margin:0 0 0 0;padding:0 17px;border-radius:28px;background:#fff;box-shadow:0 1px 3px #00000008;font-size:13px;font-weight:500;color:#171717;align-self:flex-start;gap:8px;}
.bai-backLink:hover{background:#f2f2f2;}
.bai-scanCard,.bai-scanInfoCard,.bai-scanListCard{background:#fff;border-radius:29px;padding:22px 24px;border:0;box-shadow:0 1px 2px #00000008;width:100%;}
.bai-scanCard{padding:22px 24px 23px;}
.bai-scanState{display:flex;align-items:center;gap:9px;font-size:14px;font-weight:500;line-height:20px;}
.bai-scanState .bai-dottedMark{color:#b8a4f8;}
.bai-scanTrack{height:4px;background:#f0f0f0;border-radius:6px;overflow:hidden;margin:13px 0 20px;}
.bai-scanTrack span{display:block;width:33%;height:100%;border-radius:6px;background:#8b7bd2;}
.bai-scanQuery{font-size:18px;line-height:25px;font-weight:600;letter-spacing:-.45px;overflow-wrap:anywhere;margin:0 0 5px;}
.bai-scanSubtitle{font-size:13px;color:#666;margin:0 0 5px;}
.bai-scanID{font-size:11px;color:#999;margin:0;overflow-wrap:anywhere;}
.bai-scanMeta{display:flex;flex-wrap:wrap;gap:8px;margin-top:15px;}
.bai-scanMeta span{display:flex;gap:6px;align-items:center;background:#fafafa;border-radius:20px;padding:5px 10px;color:#777;font-size:11px;}
.bai-scanActions{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:20px 0 8px;}
.bai-scanActions button{background:transparent;border:0;color:#8b7bd2;font-size:12px;height:28px;display:flex;align-items:center;justify-content:center;gap:7px;border-radius:15px;}
.bai-scanActions button:hover{background:#f6f2ff;}
.bai-scanPrimary{width:100%;height:40px;background:#b8a4f8;color:#171717;border-radius:22px;border:0;font-size:13px;font-weight:500;}
.bai-scanPrimary:hover{background:#a995f5;}
.bai-scanJSON{font-size:11px;line-height:1.5;background:#fafafa;border-radius:12px;padding:12px;white-space:pre-wrap;overflow-wrap:anywhere;max-height:280px;overflow:auto;}
.bai-scanInfoCard{padding:24px;min-height:169px;}
.bai-scanInfoCard h2,.bai-scanListCard h2{font-size:18px;letter-spacing:-.4px;font-weight:600;line-height:27px;margin:0;}
.bai-scanInfoCard h2 span,.bai-scanListCard h2 span{color:#929292;}
.bai-scanInfoBody{margin-top:18px;}
.bai-scanInfoBody p{font-size:13px;font-weight:500;margin:0 0 10px;}
.bai-scanSkeleton{height:22px;background:#f2f2f2;border-radius:6px;margin:0 0 9px;}
.bai-scanSkeletonWide{width:228px;max-width:75%;}.bai-scanSkeletonShort{width:170px;max-width:60%;}
.bai-scanFootnote{font-size:11px;color:#8f8f8f;margin:12px 0 0;}
.bai-scanListCard{padding:24px;min-height:161px;}
.bai-scanListHead{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;}
.bai-scanListControls{display:flex;align-items:center;gap:8px;}
.bai-scanFilter{height:34px;min-width:0;width:323px;border:1px solid #dedede;border-radius:22px;padding:0 14px;display:flex;align-items:center;gap:9px;color:#999;}
.bai-scanFilter input{flex:1;min-width:0;border:0;outline:none;font-size:12px;background:transparent;}
.bai-scanFilter input::placeholder{color:#999;}
.bai-scanListControls>button{height:34px;display:flex;align-items:center;gap:7px;border:0;border-radius:20px;background:#f6f6f6;color:#999;padding:0 13px;font-size:11px;cursor:default;}
.bai-scanEmptyGrid{display:grid;grid-template-columns:1fr 1fr;gap:11px;margin-top:24px;}
.bai-scanEmptyGrid>div{height:61px;border-radius:15px;background:#f2f2f2;}
.bai-scanNoData{font-size:11px;color:#929292;margin:12px 0 0;}
.bai-scanBottom{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:13px 20px;border-radius:24px;background:#f6f2ff;font-size:12px;color:#5f5279;}
.bai-scanBottom button{border:0;border-radius:24px;height:36px;padding:0 14px;display:flex;align-items:center;gap:8px;background:#171717;color:#fff;font-size:12px;white-space:nowrap;}
@media(max-width:900px){.bai-scanFilter{width:210px;}}
@media(max-width:720px){.bai-content:has(.bai-resultsShell){padding:16px 14px 45px;min-height:calc(100dvh - 66px);}.bai-scanCard,.bai-scanInfoCard,.bai-scanListCard{padding:20px;border-radius:24px;}.bai-scanListHead{flex-direction:column;}.bai-scanListControls{width:100%;}.bai-scanFilter{width:auto;flex:1;}.bai-scanBottom{flex-direction:column;align-items:flex-start;}}
@media(max-width:450px){.bai-content:has(.bai-resultsShell){padding:12px 10px 35px;}.bai-scanListControls>button{font-size:10px;padding:0 9px;}.bai-scanFilter{padding:0 9px;}.bai-scanQuery{font-size:16px;}}


/* Pixel-dot background behind the top of the page (Serus colours). */
.bai-mainColumn{position:relative;}
.bai-wave{position:absolute;top:0;left:0;right:0;height:60vh;pointer-events:none;z-index:0;overflow:hidden;opacity:.5; /* ← strength */
  -webkit-mask-image:radial-gradient(ellipse 90% 100% at 50% 0%,#000 0%,rgba(0,0,0,.45) 45%,rgba(0,0,0,0) 85%);
  mask-image:radial-gradient(ellipse 90% 100% at 50% 0%,#000 0%,rgba(0,0,0,.45) 45%,rgba(0,0,0,0) 85%);}
/* Dots: soft fade at the top edge, gone before the thinking orb. */
.bai-wave{height:max(170px,calc((100dvh - 110px - 470px) / 2))!important;opacity:.6;
  -webkit-mask-image:linear-gradient(to bottom,transparent 0%,#000 28%,#000 50%,transparent 100%),radial-gradient(ellipse 60% 140% at 50% 30%,#000 35%,transparent 80%);
  -webkit-mask-composite:source-in;
  mask-image:linear-gradient(to bottom,transparent 0%,#000 28%,#000 50%,transparent 100%),radial-gradient(ellipse 60% 140% at 50% 30%,#000 35%,transparent 80%);
  mask-composite:intersect;}
.bai-wave canvas{display:block;width:100%;height:100%;transition:opacity 1.5s ease;}
.bai-header,.bai-content,.bai-mobileFooter{position:relative;z-index:1;}
/* ── Ask AI chat ── */
.bai-heroSub{margin:0;color:#8f8f8f;font-size:14px;text-align:center;}
/* The page sets --muted to a grey text colour; the composer needs the normal shadcn values. */
.bai-chatComposer textarea,.bai-chatComposer textarea:focus,.bai-chatComposer textarea:focus-visible{outline:none!important;box-shadow:none!important;border-color:transparent!important;}
.bai-chatComposer{width:100%;--muted:oklch(0.97 0 0);--muted-foreground:oklch(0.556 0 0);}
a.bai-headerAgentButton,a.bai-headerAgentButton:hover{color:#fff!important;}
.bai-footerLink{margin-left:auto;display:inline-flex;align-items:center;gap:6px;color:#666;font-size:13px;padding:4px 8px;border-radius:8px;}
.bai-footerLink:hover{background:#ececec;color:#171717;}
.bai-sourceChip{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:999px;background:#f2f2f2;color:#555;font-size:12px;font-weight:500;}
.bai-contentChat{align-items:stretch!important;justify-content:center;padding:0 24px!important;}
.bai-chat{width:100%;max-width:720px;margin:0 auto;display:flex;flex-direction:column;height:calc(100dvh - 68px);}
.bai-thread{flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:18px;padding:12px 2px 24px;}
.bai-chatDock{position:sticky;bottom:0;padding:8px 0 18px;background:linear-gradient(to top,#fafafa 75%,rgba(250,250,250,0));}
.bai-msg{display:flex;gap:10px;align-items:flex-start;}
.bai-msgUser{justify-content:flex-end;}
.bai-msgAvatar{width:28px;height:28px;flex:0 0 28px;display:grid;place-items:center;border-radius:50%;background:#fff;box-shadow:0 1px 3px #0000000d;}
.bai-msgBody{display:flex;flex-direction:column;gap:10px;max-width:min(560px,100%);min-width:0;}
.bai-msgUser .bai-msgBody{align-items:flex-end;}
.bai-bubble{font-size:14px;line-height:1.55;color:#171717;white-space:pre-wrap;overflow-wrap:anywhere;}
.bai-msgUser .bai-bubble{background:#fff;border-radius:18px 18px 4px 18px;padding:10px 14px;box-shadow:0 1px 3px #0000000d;}
.bai-msgBot .bai-bubble{padding-top:4px;}
.bai-bubble code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;background:#f2f2f2;border-radius:6px;padding:1px 6px;}
.bai-typing{display:flex;gap:4px;padding-top:12px!important;}
/* "Worked for 2s" line, styled like HextaUI Thinking. */
.bai-worked{font-size:13px;color:#8f8f8f;}
.bai-worked summary{list-style:none;display:inline-flex;align-items:center;gap:8px;cursor:pointer;padding:4px 0;user-select:none;}
.bai-worked summary::-webkit-details-marker{display:none;}
.bai-worked summary:hover{color:#171717;}
.bai-worked[open] .bai-workedChevron{transform:rotate(180deg);}
.bai-workedChevron{transition:transform .2s;}
.bai-worked ul{list-style:none;margin:6px 0 2px;padding:0 0 0 6px;border-left:1px solid #ececec;display:flex;flex-direction:column;gap:6px;}
.bai-worked li{display:flex;align-items:center;gap:7px;padding-left:10px;font-size:12.5px;color:#777;}
.bai-worked li svg{color:#8b7bd2;}
.bai-workedOrb{width:16px;height:16px;border-radius:50%;flex:0 0 16px;background:radial-gradient(circle at 32% 30%,#ffffff 0%,#d9cffd 28%,#a290e5 62%,#6d5fc4 100%);box-shadow:0 0 0 1px #0000000a;}
.bai-workedOrbLive{animation:bai-orb 1.6s ease-in-out infinite;}
@keyframes bai-orb{0%,100%{transform:scale(1);filter:hue-rotate(0deg)}50%{transform:scale(1.12);filter:hue-rotate(-25deg)}}
.bai-orbSlot{width:20px;height:20px;flex:0 0 20px;display:grid;place-items:center;}
.bai-orbSlot canvas{width:20px!important;height:20px!important;}
.bai-trailText{display:flex;flex-direction:column;gap:4px;min-width:0;}
.bai-trailText p{margin:0;color:#171717;font-size:14px;line-height:1.55;}
.bai-trail li{align-items:flex-start!important;}
.bai-trail li svg{margin-top:2px;}
.bai-think{display:flex;flex-direction:column;gap:12px;font-size:14px;}
.bai-thinkHead{display:flex;align-items:center;gap:8px;color:#8f8f8f;}
.bai-thinkHead .bai-shimmer{font-size:14px;}
.bai-thinkTime{color:#b0b0b0;font-size:12.5px;font-variant-numeric:tabular-nums;}
.bai-trail{list-style:none;margin:6px 0 4px 7px!important;padding:2px 0 2px 16px!important;border-left:1px solid #e8e8e8!important;display:flex;flex-direction:column;gap:12px!important;}
.bai-trail li{display:flex;align-items:center;gap:10px;padding-left:0!important;font-size:14px!important;color:#666!important;}
.bai-trail li svg{color:#8f8f8f!important;flex:0 0 15px;margin-left:-24px;background:#fafafa;box-sizing:content-box;padding:2px 0;}
.bai-trailIn{animation:bai-trail-in .3s ease-out both;}
@keyframes bai-trail-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
.bai-live{display:flex;align-items:center;gap:8px;padding:4px 0;font-size:13px;}
.bai-shimmer{background:linear-gradient(90deg,#8f8f8f 0%,#8f8f8f 35%,#7567bf 50%,#8f8f8f 65%,#8f8f8f 100%);background-size:200% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:bai-shimmer 1.4s linear infinite;}
@keyframes bai-shimmer{from{background-position:100% 0}to{background-position:-100% 0}}
@media (prefers-reduced-motion: reduce){.bai-workedOrbLive,.bai-shimmer{animation:none}.bai-shimmer{color:#777;background:none}}
.bai-typing span{width:6px;height:6px;border-radius:50%;background:#b8a4f8;animation:bai-dot 1s infinite ease-in-out;}
.bai-typing span:nth-child(2){animation-delay:.15s}.bai-typing span:nth-child(3){animation-delay:.3s}
@keyframes bai-dot{0%,80%,100%{opacity:.3;transform:translateY(0)}40%{opacity:1;transform:translateY(-3px)}}
.bai-card{background:#fff;border-radius:22px;padding:16px 18px;box-shadow:0 1px 2px #00000008,0 0 0 1px #0000000a;}
.bai-cardHead{display:flex;align-items:center;gap:8px;font-size:14px;margin-bottom:8px;color:#171717;}
.bai-cardHead svg{color:#0a66c2;}
.bai-rows{display:flex;flex-direction:column;}
.bai-row{display:flex;gap:14px;justify-content:space-between;align-items:flex-start;padding:10px 0;border-top:1px solid #f1f1f1;font-size:13px;}
.bai-row>span{color:#8f8f8f;flex:0 0 150px;padding-top:3px;}
.bai-chips{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end;}
.bai-chips i{font-style:normal;display:inline-flex;align-items:center;gap:5px;background:#f4f4f4;border-radius:999px;padding:4px 10px;font-size:12px;color:#171717;}
.bai-chips em{font-style:normal;color:#aaa;font-size:12px;padding-top:3px;}
.bai-val{text-align:right;color:#171717;}
.bai-val p{margin:0;white-space:pre-wrap;line-height:1.5;}
.bai-val small{display:block;color:#999;font-size:11px;margin-top:4px;}
.bai-rowText .bai-val{text-align:left;max-width:380px;}
.bai-cardActions{display:flex;gap:8px;margin-top:14px;}
.bai-cardActionsLoose{margin-top:0;}
.bai-btnGhost,.bai-btnDark{height:40px;border:0;border-radius:999px;padding:0 18px;display:inline-flex;align-items:center;justify-content:center;gap:6px;font-size:13px;font-weight:500;}
.bai-cardActions .bai-btnGhost,.bai-cardActions .bai-btnDark{flex:1;}
.bai-cardActionsLoose .bai-btnGhost,.bai-cardActionsLoose .bai-btnDark{flex:0 0 auto;}
.bai-btnGhost{background:#f1f1f1;color:#171717;}
.bai-btnGhost:hover{background:#e8e8e8;}
.bai-btnDark{background:#171717;color:#fff;}
.bai-btnDark:hover:not(:disabled){background:#333;}
.bai-btnDark:disabled{opacity:.6;cursor:default;}
/* Plain chat look (like HextaUI Thinking): no avatar, no cards, answer as text. */
.bai-prose{font-size:15px;line-height:1.6;color:#171717;}
.bai-prose h3{font-size:22px;line-height:1.3;font-weight:600;letter-spacing:-.4px;margin:6px 0 10px;}
.bai-prose p{margin:0 0 12px;}
.bai-prose ul{margin:0 0 14px;padding-left:22px;}
.bai-prose li{margin:0 0 8px;}
.bai-prose li::marker{color:#171717;}
.bai-prose blockquote{margin:0 0 14px;padding:2px 0 2px 14px;border-left:2px solid #e3e3e3;color:#333;white-space:pre-wrap;}
.bai-prose em{font-style:normal;background:#f2f2f2;border-radius:6px;padding:1px 6px;font-size:13.5px;}
.bai-proseHint{color:#555;}
.bai-worked{width:100%;}
.bai-worked summary{display:flex!important;width:100%;justify-content:flex-start;color:#8f8f8f;}
.bai-worked .bai-workedChevron{margin-left:auto;}
.bai-thread{gap:28px;padding-top:24px;}
.bai-msgBody{max-width:100%;}
.bai-msgBot .bai-msgBody{width:100%;}
.bai-msgUser .bai-msgBody{max-width:min(520px,85%);}
.bai-msgUser .bai-bubble{background:#f2f2f2;box-shadow:none;border-radius:20px;padding:9px 15px;font-size:15px;}
.bai-msgBot .bai-bubble{padding-top:0;font-size:15px;line-height:1.65;}
.bai-card{background:none;box-shadow:none;border-radius:0;padding:0;margin-top:2px;}
.bai-cardHead{font-size:15px;margin-bottom:6px;gap:6px;}
.bai-cardHead svg{display:none;}
.bai-row{border-top:0;padding:5px 0;justify-content:flex-start;align-items:baseline;font-size:15px;line-height:1.6;}
.bai-row>span{flex:0 0 120px;color:#8f8f8f;padding-top:0;font-size:14px;}
.bai-chips{justify-content:flex-start;gap:5px;}
.bai-chips i{background:#f2f2f2;border-radius:999px;padding:2px 9px;font-size:12.5px;color:#444;}
.bai-chips em{padding-top:0;font-size:13px;}
.bai-val,.bai-rowText .bai-val{text-align:left;font-size:15px;}
.bai-val p{color:#171717;}
.bai-cardActions{justify-content:flex-start;margin-top:12px;}
.bai-cardActions .bai-btnGhost,.bai-cardActions .bai-btnDark{flex:0 0 auto;height:36px;padding:0 16px;}
.bai-worked{margin-bottom:-2px;}
.bai-worked summary{font-size:14px;}
@media(max-width:720px){.bai-row{flex-direction:column;gap:6px}.bai-row>span{flex:none}.bai-chips{justify-content:flex-start}.bai-val,.bai-rowText .bai-val{text-align:left}}
      `}</style>

      <aside className="bai-sidebar" aria-label="Bantico navigation">
        <a href="/admin/dashboard" className="bai-logo" aria-label="Bantico home">
          <span className="bai-logoMark"><span /></span><span>Bantico</span>
        </a>
        <nav className="bai-navigation" aria-label="Main pages">
          {NAV.map((item) => {
            const Icon = item.icon;
            return <a key={item.href} href={item.href} className={`bai-navItem ${item.href === "/admin/bantico-ai" ? "bai-navActive" : ""}`} aria-current={item.href === "/admin/bantico-ai" ? "page" : undefined}>
              {item.href === "/admin/bantico-ai" ? <DottedMark size={18}/> : <Icon size={17} strokeWidth={1.8}/>}
              <span>{item.label}</span>
            </a>;
          })}
        </nav>
        <div className="bai-chatNav">
          <button className="bai-newChat" type="button" onClick={resetChat}><SquarePen size={16} strokeWidth={1.8}/><span>New chat</span></button>
          <div className="bai-chatList">
            {chatGroups.map((g) => (
              <div key={g.label} className="bai-chatGroup">
                <p className="bai-chatGroupLabel">{g.label}</p>
                {g.items.map((c) => (
                  <div key={c.id} className={`bai-chatRow ${c.id === chatId ? "is-active" : ""}`}>
                    <button type="button" className="bai-chatRowBtn" title={c.title} aria-current={c.id === chatId ? "page" : undefined} onClick={() => openChat(c.id)}>{c.title}</button>
                    <button type="button" className="bai-chatRowDel" aria-label={`Delete ${c.title}`} onClick={() => void deleteChat(c.id)}><Trash2 size={13}/></button>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
        <div className="bai-sidebarBottom">
          <button className="bai-moreToggle" type="button" onClick={() => setMoreOpen((v) => !v)} aria-expanded={moreOpen}><MenuIcon size={17}/><span>More pages</span>{moreOpen ? <ChevronUp size={15}/> : <ChevronDown size={15}/>}</button>
          {moreOpen && <nav className="bai-moreLinks" aria-label="Other Bantico pages">{MORE_NAV.map((item) => {const Icon = item.icon;return <a key={item.href} className="bai-navItem" href={item.href}><Icon size={16}/><span>{item.label}</span></a>;})}</nav>}
        </div>
      </aside>
      <div className={"bai-mainColumn"}>
        <PixelBlastBackground />

        <header className="bai-header">
          <Link className="bai-headerAgentButton" href="/admin/agents?create=true"><Sparkles size={17} strokeWidth={1.7}/> Create agent</Link>
          <div className="bai-headerMenuWrap">
            <button className="bai-headerCircle" type="button" aria-label="Notifications" aria-expanded={bellOpen} onClick={() => setBellOpen((v) => !v)}><Bell size={19}/></button>
            {bellOpen && <div className="bai-dropdown bai-notificationDropdown" role="dialog"><strong>Notifications</strong><p>No new notifications from this page.</p></div>}
          </div>
          <a className="bai-creditPill" href="/admin/agents" aria-label="Your agents"><Bot size={15}/> {agents.length}</a>
          <button className="bai-avatar" type="button" onClick={() => setNotice("Workspace settings are managed from your Bantico account.")} aria-label="Account">E</button>
        </header>

        <main className={`bai-content ${started ? "bai-contentChat" : ""}`}>
          {!started ? (
            <section className={"bai-hero"} aria-label="Create an agent by chatting">
              <div className={"bai-heroTitleWrap"}>
                <div className={"bai-heroGlyph"} aria-hidden="true"><span className="bai-solvingHero"><ThinkingOrb state="solving" size={64} /></span></div>
                <h1>Who should Bantico reach?</h1>
                <p className="bai-heroSub">Describe it in one sentence. Bantico sets up the agent with you, step by step.</p>
              </div>
              <div className={"bai-searchSection"}>
                {composer}
                <p className={"bai-disclaimer"}><Check size={13}/> You write the messages. Bantico finds the people and sends them at a safe pace.</p>
              </div>
            </section>
          ) : (
            <section className="bai-chat" aria-label="Agent setup chat">
              <div className="bai-thread" aria-live="polite">
                {messages.map((m) => (
                  <div key={m.id} className={`bai-msg ${m.from === "user" ? "bai-msgUser" : "bai-msgBot"}`}>
                    <div className="bai-msgBody">
                      {m.steps && m.steps.length > 0 && (
                        <details className="bai-worked" open>
                          <summary><span className="bai-orbSlot" aria-hidden="true"><ThinkingOrb state="solving" size={20} theme="light" color="#a290e5" /></span>Worked for {m.seconds || 1}s<ChevronDown size={14} className="bai-workedChevron" /></summary>
                          <ul className="bai-trail">{m.steps.map((st) => (
                            <li key={st}>
                              <StepIcon label={stepLabel(st)} />
                              <div className="bai-trailText"><span>{stepLabel(st)}</span>{stepDetail(st) && <p>{stepDetail(st)}</p>}</div>
                            </li>
                          ))}</ul>
                        </details>
                      )}
                      <div className="bai-bubble"><RichText text={m.text} /></div>

                      {m.targeting && (
                        <div className="bai-prose">
                          <h3>{m.targeting.name}</h3>
                          <ul>
                            <li><strong>Job titles:</strong> {m.targeting.titles.join(", ") || "Any"}</li>
                            <li><strong>Industry:</strong> {m.targeting.industry || "Any"}</li>
                            <li><strong>Locations:</strong> {m.targeting.locations.join(", ") || "Anywhere"}</li>
                            <li><strong>Company size:</strong> {m.targeting.sizes.length ? `${m.targeting.sizes.map((x) => x.replace("-", "–")).join(", ")} employees` : "Any"}</li>
                            {m.targeting.skipStaff.length > 0 && <li><strong>Skip companies that already employ:</strong> {m.targeting.skipStaff.join(", ")}</li>}
                          </ul>
                          <p className="bai-proseHint">Type <strong>yes</strong> to continue, or tell me what to change, for example <em>titles: Founder, CEO</em> or <em>locations: Boston</em>.</p>
                        </div>
                      )}

                      {m.review && (
                        <div className="bai-prose">
                          <h3>{m.review.targeting.name}</h3>
                          <p><strong>Who Bantico reaches on LinkedIn:</strong></p>
                          <ul>
                            <li><strong>Job titles:</strong> {m.review.targeting.titles.join(", ") || "Any"}</li>
                            {m.review.targeting.industry && <li><strong>Industry:</strong> {m.review.targeting.industry}</li>}
                            <li><strong>Locations:</strong> {m.review.targeting.locations.join(", ") || "Anywhere"}</li>
                            {m.review.targeting.sizes.length > 0 && <li><strong>Company size:</strong> {m.review.targeting.sizes.map((x) => x.replace("-", "–")).join(", ")} employees</li>}
                            {m.review.targeting.skipStaff.length > 0 && <li><strong>Skip companies that already employ:</strong> {m.review.targeting.skipStaff.join(", ")}</li>}
                          </ul>
                          <p><strong>After someone accepts</strong>{m.review.keepExisting ? <> (from {m.review.existingName || "your Follow-up agent"})</> : null}<strong>:</strong></p>
                          <blockquote>{m.review.accepted || "—"}</blockquote>
                          {m.review.followUp ? (
                            <>
                              <p><strong>Follow-up after {m.review.delayDays} days without a reply:</strong></p>
                              <blockquote>{m.review.followUp}</blockquote>
                            </>
                          ) : <p><strong>Follow-up:</strong> none</p>}
                          <p><strong>Sending hours:</strong> {windowLabel(m.review.window)}</p>
                          {step === "review" && (
                            <div className="bai-cardActions">
                              <button type="button" className="bai-btnDark" disabled={saving} onClick={() => void saveAgent()}>{saving ? "Saving…" : "Save agent"}</button>
                              <button type="button" className="bai-btnGhost" onClick={resetChat}>Start over</button>
                            </div>
                          )}
                        </div>
                      )}

                      {m.done && (
                        <div className="bai-cardActions bai-cardActionsLoose">
                          <Link className="bai-btnGhost" href={`/admin/agents/${m.done.icpId}`}>Open agent</Link>
                          <button type="button" className="bai-btnDark" disabled={activating || activated} onClick={() => void activate(m.done!.icpId, m.done!.followUpId)}>
                            {activated ? <><Check size={15}/> Active</> : activating ? "Activating…" : "Activate"}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
                {thinking && (
                  <div className="bai-msg bai-msgBot">
                    <div className="bai-msgBody">
                      <div className="bai-think" aria-live="polite" aria-label={thinkingLabel}>
                        <div className="bai-thinkHead">
                          <span className="bai-orbSlot" aria-hidden="true"><ThinkingOrb state="solving" size={20} theme="light" color="#a290e5" /></span>
                          <span className="bai-shimmer">Thinking</span>
                          <span className="bai-thinkTime">{elapsed}s</span>
                          <ChevronUp size={14} />
                        </div>
                        {liveSteps.length > 0 && (
                          <ul className="bai-trail">
                            {liveSteps.slice(0, liveIndex + 1).map((st, i) => (
                              <li key={st} className="bai-trailIn">
                                <StepIcon label={stepLabel(st)} />
                                <div className="bai-trailText">
                                  <span className={i === liveIndex ? "bai-shimmer" : ""}>{stepLabel(st)}</span>
                                  {stepDetail(st) && <p>{stepDetail(st)}</p>}
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  </div>
                )}
                <div ref={threadEnd} />
              </div>
              <div className="bai-chatDock">{composer}</div>
            </section>
          )}
        </main>
      </div>

      {notice && <div role="status" className={"bai-toast"}><CircleHelp size={16}/><span>{notice}</span><button type="button" onClick={() => setNotice("")} aria-label="Dismiss notification"><X size={16}/></button></div>}
    </div>
  );
}