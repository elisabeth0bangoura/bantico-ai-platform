// src/app/(platform)/MainSidebar.tsx
"use client";

/*
 * Supabase-style app shell: a fixed top header (logo / workspace / view, search, help, account)
 * and a 48px icon rail that expands on hover, with "G then …" keyboard shortcuts.
 *
 * Bantico is a self-serve outreach product.
 *
 * Customers: create campaigns, see what's running, read the replies in one inbox.
 * Bantico team: run the service. Orders, conversations, the review queue and
 *            each customer's reply playbook (Chatbase-style sections). The
 *            playbook pages, including Guardrails, are team only.
 *            Rarely used playbook pages (Actions, Procedures, Voice, Tests,
 *            Versions) are hidden from the rail but stay in ⌘K search.
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight,
  AudioLines,
  BookOpen,
  Bot,
  Check,
  ChevronsUpDown,
  Copy,
  CircleHelp,
  Database,
  Eye,
  FlaskConical,
  HeartPulse,
  History,
  Inbox,
  ListChecks,
  LogOut,
  Mail,
  MessageSquare,
  PackageCheck,
  Plug,
  Plus,
  Receipt,
  Search,
  Settings,
  ShieldCheck,
  Store,
  Workflow,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { signOut } from "firebase/auth";
import { doc, onSnapshot, type DocumentData } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { MainComponent12 } from "reicon-react";

import { auth, db, functions } from "@/lib/firebaseClient";
import { useWorkspace } from "./WorkspaceContext";
import { useViewMode } from "./useViewMode";

const HEADER_HEIGHT = 48;
/** Support is email only: our email agent answers this inbox. No chat widget. */
const SUPPORT_EMAIL = "hello@bantico.com";
const RAIL_WIDTH = 48; // collapsed rail; expands over the page on hover
const RAIL_EXPANDED = 224;
/** Same grey as the app's page background, so header, rail and page read as one surface. */
const SHELL_BG = "#fdfdfd";

/* Pages only the Bantico team may open (UX redirect; rules and APIs enforce access). */
// Customers see every team page except the list of all customer bases.
const ADMIN_ONLY_PATH_PREFIXES = [
  "/admin/customer-bases",
  "/admin/guardrails",
];
/** Not shown in the customer sidebar or ⌘K: customer bases, orders and the team-only pages. */
const CUSTOMER_HIDDEN_HREFS = ["/admin/customer-bases", "/orders", "/admin/guardrails"];

type SidebarItem = {
  label: string;
  href: string;
  icon: LucideIcon | React.ComponentType<{ className?: string }>;
  exact?: boolean;
  count?: number;
  description?: string;
  /** Second key after G, e.g. G then O opens Orders. */
  key?: string;
  /** Not shown in the rail; still reachable with ⌘K search and its G shortcut. */
  hidden?: boolean;
};

type SidebarSection = {
  label: string;
  /** Hidden header: the first group sits directly under the logo. */
  headerless?: boolean;
  items: SidebarItem[];
};

type WorkspaceDoc = {
  name?: string;
  businessName?: string;
  companyName?: string;
};

function cleanId(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!raw || raw === "null" || raw === "undefined") return "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

const safeString = (value: unknown) => String(value ?? "").trim();

/* ------------------------------ Navigation ------------------------------ */

/*
 * Classic customers (from before self-serve) keep the old portal:
 * Home, Orders, Conversations, Billing and Settings (plus their Network page from Home). Turn it on per workspace in
 * Firestore: Organisation/{org}/WorkSpace/{ws} -> customerPortal: "classic".
 */
/** Classic customers by user ID: Libby and Soo. */
export const CLASSIC_USER_IDS = new Set([
  "3ioPvuEy72SINQvRC456KE8Guaj1", // Libby
  "TaPQKmuwH0fZc7Y1DAfac3mRV3i2", // Soo
]);

const CLASSIC_ALLOWED_PREFIXES = ["/dashboard", "/orders", "/conversations", "/network", "/billing", "/admin/settings", "/settings"];

function classicSections(): SidebarSection[] {
  return [
    {
      label: "Workspace",
      headerless: true,
      items: [
        { label: "Home", key: "H", href: "/dashboard", icon: MainComponent12, exact: true, description: "Your outreach at a glance." },
        { label: "Orders", key: "O", href: "/orders", icon: PackageCheck, description: "Your outreach orders and their status." },
        { label: "Conversations", key: "C", href: "/conversations", icon: Inbox, description: "Every reply from your outreach in one inbox." },
      ],
    },
    {
      label: "Account",
      items: [
        { label: "Billing", key: "B", href: "/billing", icon: Receipt, description: "Your plan, invoices and payment details." },
        { label: "Settings", key: "S", href: "/admin/settings/account", icon: Settings, description: "Your workspace and connected accounts." },
      ],
    },
  ];
}

/** True when this workspace is set to the classic customer portal. */
function useClassicPortal(): boolean {
  const { organisationId: org, workspaceId: ws, isInternalAdmin, user } = useWorkspace();
  const { viewAsCustomer } = useViewMode();
  const classicUser = CLASSIC_USER_IDS.has(user?.uid || "");
  const organisationId = cleanId(org);
  const workspaceId = cleanId(ws);
  const [classic, setClassic] = useState(false);
  useEffect(() => {
    if (!organisationId || !workspaceId) { setClassic(false); return; }
    return onSnapshot(doc(db, "Organisation", organisationId, "WorkSpace", workspaceId),
      (snap) => {
        const data = snap.data();
        // Classic when the workspace is marked, or it belongs to Libby or Soo
        // (so the team sees the same thing in "Customer" view).
        setClassic(data?.customerPortal === "classic" || CLASSIC_USER_IDS.has(String(data?.ownerUid || "")));
      },
      () => setClassic(false));
  }, [organisationId, workspaceId]);
  // The team sees the full app unless it views as the customer.
  if (classicUser) return true;
  return classic && (!isInternalAdmin || viewAsCustomer);
}

function customerSections(): SidebarSection[] {
  // Same pages as the team, without "Customer bases"; Billing added for the customer.
  const sections = teamSections(0)
    .map((section) => ({
      ...section,
      items: section.items
        // Team-only pages ("This page is for the Bantico team only") stay out of the customer view.
        .filter((item) => !CUSTOMER_HIDDEN_HREFS.includes(item.href))
        .map((item) => (item.label === "Agents" ? { ...item, description: "Your agents: running, paused, leads found and requests sent." } : item)),
    }))
    .filter((section) => section.items.length > 0);
  sections.push({
    label: "Account",
    items: [
      {
        label: "Billing",
        key: "B",
        href: "/billing",
        icon: Receipt,
        description: "Your plan, invoices and payment details.",
      },
      {
        label: "Settings",
        key: "S",
        href: "/admin/settings/account",
        icon: Settings,
        description: "Your workspace and connected accounts.",
      },
    ],
  });
  return sections;
}

function teamSections(openRequestCount: number): SidebarSection[] {
  // Playbook pages share one route; ?view= picks the section (Chatbase-style).
  const playbook = (view?: string) => (view ? `/playbook?view=${view}` : "/playbook");
  return [
    {
      label: "Admin",
      headerless: true,
      items: [
        {
          label: "Home",
          key: "H",
          href: "/dashboard",
          icon: MainComponent12,
          exact: true,
          description: "What's running, what needs the team, what's due today.",
        },
        {
          label: "Orders",
          key: "O",
          href: "/orders",
          icon: PackageCheck,
          description: "Every customer order and its delivery status.",
        },
        {
          label: "Customer bases",
          key: "U",
          href: "/admin/customer-bases",
          icon: Store,
          description: "Open any customer's workspace.",
        },
      ],
    },
    {
      label: "Operate",
      items: [
        {
          label: "Conversations",
          key: "C",
          href: "/conversations",
          icon: Inbox,
          description: "Every prospect reply, its state and the next action.",
        },
        {
          label: "Review queue",
          key: "R",
          href: playbook("review"),
          icon: ListChecks,
          description: "Replies the system wasn't sure about. Every answer you approve is saved.",
        },
        {
          label: "Requests",
          key: "Q",
          href: "/requests",
          icon: Mail,
          count: openRequestCount || undefined,
          description: "Customer emails and change requests waiting for approval.",
        },
      ],
    },
    {
      label: "Playbook",
      items: [
        {
          label: "Instructions",
          key: "I",
          href: playbook(),
          icon: BookOpen,
          description: "Business context, role, language and formatting for replies.",
        },
        {
          label: "Data sources",
          key: "D",
          href: playbook("sources"),
          icon: Database,
          description: "Website, onboarding answers and approved answers replies may use.",
        },
        {
          label: "Actions",
          hidden: true,
          key: "A",
          href: playbook("actions"),
          icon: Zap,
          description: "Booking link, hand off, stop, follow-up and review.",
        },
        {
          label: "Procedures",
          hidden: true,
          key: "P",
          href: playbook("procedures"),
          icon: Workflow,
          description: "When a reply comes in, what happens next.",
        },
        {
          label: "Voice",
          hidden: true,
          key: "V",
          href: playbook("voice"),
          icon: AudioLines,
          description: "How replies sound, so they read like the customer.",
        },
        {
          label: "Guardrails",
          key: "G",
          href: "/admin/guardrails",
          icon: ShieldCheck,
          description: "Hard rules checked before every reply. Never shown to customers.",
        },
        {
          label: "Tests",
          hidden: true,
          key: "T",
          href: playbook("tests"),
          icon: FlaskConical,
          description: "Sample prospect replies run before a playbook goes live.",
        },
        {
          label: "Versions",
          hidden: true,
          key: "N",
          href: playbook("versions"),
          icon: History,
          description: "Every change, who asked for it, and what the customer approved.",
        },
      ],
    },
    {
      label: "Engine",
      items: [
        {
          label: "Agents",
          key: "E",
          href: "/agents?view=engine",
          icon: Bot,
          description: "Prospecting and reply engines per customer.",
        },
        {
          label: "Account health",
          key: "L",
          href: "/account-health",
          icon: HeartPulse,
          description: "Sending limits and connected account health.",
        },
      ],
    },
    {
      label: "Integrations",
      items: [
        {
          label: "Integrations",
          key: "J",
          href: "/admin/integrations",
          icon: Plug,
          description: "Connect and manage the tools and data sources used in Bantico.",
        },
      ],
    },
  ];
}

/* ------------------------- Active-route matching ------------------------- */

// Old /admin/* bookmarks still load the shared pages.
function normalizePath(path: string): string {
  const pathname = path.split("?")[0].split("#")[0];
  return pathname.replace(
    /^\/admin(?=\/(?:dashboard|agents|orders|conversations|requests|playbook|account-health)(?:\/|$))/,
    "",
  );
}

function hrefView(href: string): string {
  return new URLSearchParams(href.split("?")[1] || "").get("view") || "";
}

function isHrefActive(pathname: string, href: string, exact = false) {
  const current = normalizePath(pathname);
  const target = normalizePath(href);
  return exact ? current === target : current === target || current.startsWith(`${target}/`);
}

/**
 * Items sharing one route (all Playbook sections): an item with ?view= only
 * lights up for that view; the item without one owns every unclaimed view.
 */
function isItemActive(pathname: string, currentView: string, item: SidebarItem, claimed: Set<string>) {
  if (!isHrefActive(pathname, item.href, item.exact)) return false;
  const view = hrefView(item.href);
  if (view) return currentView === view;
  if (!currentView) return true;
  return !claimed.has(`${normalizePath(pathname)}|${currentView}`);
}

function claimedViews(sections: SidebarSection[]): Set<string> {
  const claimed = new Set<string>();
  sections.forEach((s) => s.items.forEach((item) => {
    const view = hrefView(item.href);
    if (view) claimed.add(`${normalizePath(item.href)}|${view}`);
  }));
  return claimed;
}

/* -------------------------------- Styles -------------------------------- */

const SHELL_CSS = `
@import url("https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap");
.bx-header,.bx-rail,.bx-pop,.bx-cmd{font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased;color:#171717}
.bx-header *,.bx-rail *,.bx-pop *,.bx-cmd *{box-sizing:border-box}
.bx-header button,.bx-rail button,.bx-pop button,.bx-cmd button,.bx-cmd input{font:inherit}

/* Header */
.bx-header{position:fixed;left:0;right:0;z-index:80;height:${HEADER_HEIGHT}px;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:0 12px 0 12px;background:${SHELL_BG};border-bottom:1px solid #ececee}
.bx-left,.bx-right{display:flex;align-items:center;gap:6px;min-width:0}
.bx-logo{display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:6px;flex:none}
.bx-slash{width:1px;height:18px;background:#e4e4e7;transform:rotate(20deg);margin:0 6px;flex:none}
.bx-crumb{display:inline-flex;align-items:center;gap:8px;height:30px;padding:0 8px;border:0;border-radius:6px;background:transparent;font-size:13px;font-weight:500;color:#171717;cursor:pointer;min-width:0;white-space:nowrap}
.bx-crumb:hover{background:#f0f0f0}
.bx-crumb span.bx-name{overflow:hidden;text-overflow:ellipsis;max-width:220px}
.bx-tag{display:inline-flex;align-items:center;height:18px;padding:0 6px;border:1px solid #e4e4e7;border-radius:999px;font-size:10px;font-weight:600;letter-spacing:.04em;color:#6b6b6b;text-transform:uppercase}
.bx-tag.is-team{border-color:#f5d9a8;background:#fff7e8;color:#a46412}
.bx-muted{color:#8f8f8f}
.bx-primary{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 12px;border:1px solid #a393ec;border-radius:999px;background:#b5a5f2;color:#171717;font-size:13px;font-weight:500;text-decoration:none;margin-left:6px;white-space:nowrap}
.bx-primary:hover{background:#a897ec}
.bx-seg{display:flex;gap:2px;padding:2px;border:1px solid #e4e4e7;border-radius:999px;margin-left:4px}
.bx-seg button{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 10px;border:0;border-radius:999px;background:transparent;font-size:12px;font-weight:500;color:#8f8f8f;cursor:pointer}
.bx-seg button[aria-pressed=true]{background:#fff;color:#171717;box-shadow:0 0 0 1px #e4e4e7,0 1px 2px rgba(0,0,0,.05)}
.bx-text{border:0;background:transparent;font-size:13px;color:#525252;padding:0 8px;height:30px;border-radius:6px;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center}
.bx-text:hover{background:#f0f0f0;color:#171717}
.bx-search{display:inline-flex;align-items:center;gap:8px;height:30px;width:200px;padding:0 8px 0 10px;border:1px solid #e4e4e7;border-radius:999px;background:#fff;color:#8f8f8f;font-size:13px;cursor:pointer}
.bx-search:hover{border-color:#d4d4d8}
.bx-search kbd{margin-left:auto;font-family:inherit;font-size:11px;color:#8f8f8f}
.bx-round{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;border:1px solid #e4e4e7;border-radius:999px;background:#fff;color:#525252;cursor:pointer;flex:none}
.bx-round:hover{background:#fafafa;color:#171717}
.bx-avatar{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:999px;border:1px solid #e4e4e7;background:#f4f4f5;color:#3f3f46;font-size:12px;font-weight:600;cursor:pointer;flex:none}

/* Popovers */
.bx-pop{position:fixed;z-index:120;min-width:240px;background:#fff;border:1px solid #ececee;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.08);padding:4px}
.bx-pop .bx-label{padding:6px 8px 4px;font-size:11px;color:#8f8f8f}
.bx-pop a,.bx-pop button.bx-item{display:flex;align-items:center;gap:8px;width:100%;height:32px;padding:0 8px;border:0;border-radius:6px;background:transparent;font-size:13px;color:#3f3f46;text-decoration:none;text-align:left;cursor:pointer}
.bx-pop a:hover,.bx-pop button.bx-item:hover{background:#f7f7f8;color:#171717}
.bx-pop svg{color:#8f8f8f;flex:none}
.bx-pop .bx-sep{height:1px;background:#ececee;margin:4px 0}
.bx-pop .bx-who{padding:8px;border-bottom:1px solid #ececee;margin-bottom:4px}
.bx-pop .bx-who b{display:block;font-size:13px;font-weight:500}
.bx-pop .bx-who span{display:block;font-size:12px;color:#8f8f8f;overflow:hidden;text-overflow:ellipsis}

/* Rail */
.bx-rail{position:fixed;left:0;bottom:0;z-index:75;width:${RAIL_WIDTH}px;display:flex;flex-direction:column;background:${SHELL_BG};border-right:1px solid #ececee;transition:width .15s ease,box-shadow .15s ease;overflow:hidden}
.bx-rail.is-open{width:${RAIL_EXPANDED}px;box-shadow:4px 0 24px rgba(0,0,0,.06)}
.bx-railScroll{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:8px 0}
.bx-group{display:flex;flex-direction:column;gap:1px;padding:0 6px}
.bx-divider{height:1px;background:#ececee;margin:8px 10px}
.bx-row{position:relative;display:flex;align-items:center;height:34px;border-radius:6px;color:#525252;text-decoration:none;white-space:nowrap}
.bx-row:hover{background:#f0f0f0;color:#171717}
.bx-row[aria-current=page]{background:#ededed;color:#171717}
.bx-row .bx-ico{width:36px;height:34px;display:flex;align-items:center;justify-content:center;flex:none}
.bx-row .bx-ico svg{width:18px;height:18px}
.bx-row .bx-lbl{font-size:13px;font-weight:500;opacity:0;transition:opacity .1s}
.bx-rail.is-open .bx-row .bx-lbl{opacity:1}
.bx-count{margin-left:auto;margin-right:6px;min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:#e5484d;color:#fff;font-size:11px;font-weight:600;display:flex;align-items:center;justify-content:center;opacity:0}
.bx-rail.is-open .bx-count{opacity:1}
.bx-dot{position:absolute;left:24px;top:7px;width:7px;height:7px;border-radius:50%;background:#e5484d;box-shadow:0 0 0 2px ${SHELL_BG}}
.bx-rail.is-open .bx-dot{display:none}
.bx-railFoot{flex:none;border-top:1px solid #ececee;padding:6px}
.bx-tip{position:fixed;z-index:130;display:flex;align-items:center;gap:10px;height:30px;padding:0 10px;background:#fff;border:1px solid #ececee;border-radius:6px;box-shadow:0 6px 18px rgba(0,0,0,.08);font-size:12px;color:#3f3f46;pointer-events:none;white-space:nowrap;font-family:Inter,system-ui,sans-serif}
.bx-tip kbd{font-family:inherit;font-size:11px;border:1px solid #e4e4e7;border-radius:4px;padding:0 5px;color:#6b6b6b;background:#fafafa}
.bx-tip em{font-style:normal;color:#a1a1aa}

/* Command palette */
.bx-cmdBack{position:fixed;inset:0;z-index:140;background:rgba(255,255,255,.6);backdrop-filter:blur(2px)}
.bx-cmd{position:fixed;left:50%;top:14vh;transform:translateX(-50%);z-index:141;width:min(560px,calc(100vw - 32px));background:#fff;border:1px solid #ececee;border-radius:10px;box-shadow:0 20px 60px rgba(0,0,0,.12);overflow:hidden}
.bx-cmdInput{display:flex;align-items:center;gap:10px;height:48px;padding:0 14px;border-bottom:1px solid #ececee;color:#8f8f8f}
.bx-cmdInput input{flex:1;border:0;outline:0;font-size:14px;color:#171717;background:transparent}
.bx-cmdList{max-height:360px;overflow-y:auto;padding:6px}
.bx-cmdList a{display:flex;align-items:center;gap:10px;height:36px;padding:0 10px;border-radius:6px;font-size:13px;color:#3f3f46;text-decoration:none}
.bx-cmdList a:hover,.bx-cmdList a[data-active=true]{background:#f7f7f8;color:#171717}
.bx-cmdList a svg{color:#8f8f8f}
.bx-cmdList a kbd{margin-left:auto;font-family:inherit;font-size:11px;color:#a1a1aa}
.bx-cmdGroupLabel{padding:8px 10px 5px;color:#969696;font-size:11px;font-weight:500;letter-spacing:.01em}
.bx-cmdGroupLabel:not(:first-child){margin-top:5px;border-top:1px solid #f0f0f0;padding-top:12px}

.bx-cmdFoot{padding:8px 14px;border-top:1px solid #ececee;font-size:11px;color:#a1a1aa}
.bx-help{width:min(460px,calc(100vw - 32px))}
.bx-helpBody{padding:20px}
.bx-helpBody h2{margin:0;font-size:15px;font-weight:500}
.bx-helpBody p{margin:4px 0 16px;font-size:13px;color:#707070}
.bx-helpMail{display:flex;align-items:center;gap:10px;padding:8px 8px 8px 12px;border:1px solid #ececee;border-radius:6px;font-family:"Source Code Pro",Menlo,monospace;font-size:13px}
.bx-helpMail svg{color:#8f8f8f;flex:none}
.bx-btn{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;color:#171717;font-size:12px;cursor:pointer;box-shadow:0 1px 2px rgba(0,0,0,.05);text-decoration:none;white-space:nowrap}
.bx-btn:hover{background:#fafafa}
.bx-btnPrimary{background:#b5a5f2;border-color:#a393ec;font-weight:500;font-size:13px;height:32px;padding:0 12px}
.bx-btnPrimary:hover{background:#a897ec}
.bx-helpFoot{display:flex;justify-content:flex-end;gap:8px;padding:12px 20px;border-top:1px solid #ececee}
/* Trial banner */
.bx-trial{position:relative;display:flex;align-items:center;justify-content:center;gap:12px;min-height:40px;padding:6px 48px;background:#171717;font-family:Inter,system-ui,sans-serif;font-size:13px;color:#d4d4d8;text-align:center;flex-wrap:wrap}
.bx-trial b{font-weight:500;color:#fff}
.bx-trialX{position:absolute;right:10px;top:50%;transform:translateY(-50%);display:grid;place-items:center;width:26px;height:26px;border:0;border-radius:6px;background:transparent;color:#a1a1aa;cursor:pointer}
.bx-trialX:hover{background:#2a2a2a;color:#fff}
.bx-trialBtn{height:28px;padding:0 12px;border:1px solid #a393ec;border-radius:6px;background:#b5a5f2;color:#171717;font:inherit;font-size:13px;font-weight:500;cursor:pointer;box-shadow:0 1px 2px rgba(0,0,0,.06)}
.bx-trialBtn:hover{background:#a897ec}
.bx-trialBtn:disabled{opacity:.6;cursor:default}
.bx-trialErr{color:#fca5a5;font-size:12px}
@media(max-width:1100px){.bx-search{width:auto}.bx-search span,.bx-search kbd{display:none}.bx-hideMd{display:none}}
`;

/* -------------------------------- Pieces -------------------------------- */

function useShellTopPx() {
  const [topPx, setTopPx] = useState(0);
  useEffect(() => {
    let frame = 0;
    const banner = document.querySelector(".top-level-banners");
    const measure = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        const el = document.querySelector(".top-level-banners") as HTMLElement | null;
        let next = 0;
        if (el) {
          const style = window.getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          const visible = style.display !== "none" && style.visibility !== "hidden" && rect.height > 0 && rect.bottom > 0;
          next = visible ? Math.max(0, Math.ceil(rect.bottom)) : 0;
        }
        setTopPx((current) => (current === next ? current : next));
      });
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);
    // The trial banner tells us when it shows or hides (X), so the header moves right away.
    window.addEventListener("bantico:banners", measure);
    const observer = banner instanceof HTMLElement ? new ResizeObserver(measure) : null;
    observer?.observe(banner as HTMLElement);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
      window.removeEventListener("bantico:banners", measure);
      observer?.disconnect();
    };
  }, []);
  return topPx;
}

function BanticoLogoMark({ size = 22 }: { size?: number }) {
  return (
    <span className="inline-flex shrink-0 items-center justify-center overflow-hidden" style={{ width: size, height: size, flex: "0 0 auto" }}>
      <img src="/Bantico_Logo.svg" alt="Bantico" width={size} height={size} draggable={false} className="block h-full w-full object-contain" />
    </span>
  );
}

/** Small popover anchored under a button. */
function usePopover() {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; right?: number }>({ left: 0, top: 0 });
  const anchor = useRef<HTMLButtonElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const toggle = (alignRight = false) => {
    const r = anchor.current?.getBoundingClientRect();
    if (r) setPos(alignRight ? { left: 0, right: window.innerWidth - r.right, top: r.bottom + 6 } : { left: r.left, top: r.bottom + 6 });
    setOpen((o) => !o);
  };
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (panel.current?.contains(t) || anchor.current?.contains(t)) return;
      setOpen(false);
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [open]);
  const style: React.CSSProperties = pos.right !== undefined ? { right: pos.right, top: pos.top } : { left: pos.left, top: pos.top };
  return { open, setOpen, toggle, anchor, panel, style };
}

/** Help & support: email us (same look as ⌘K search). */
function HelpModal({ onClose }: { onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onClose]);
  const copy = () => navigator.clipboard.writeText(SUPPORT_EMAIL).then(() => setCopied(true)).catch(() => setCopied(false));
  return (
    <>
      <div className="bx-cmdBack" onMouseDown={onClose} />
      <div className="bx-cmd bx-help" role="dialog" aria-modal="true" aria-labelledby="bx-help-title">
        <div className="bx-helpBody">
          <h2 id="bx-help-title">Questions? Email us</h2>
          <p>Send us an email with your question or the change you want. We reply by email, usually within minutes.</p>
          <div className="bx-helpMail">
            <Mail size={15} />
            <span style={{ flex: 1 }}>{SUPPORT_EMAIL}</span>
            <button type="button" className="bx-btn" onClick={copy}>{copied ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy</>}</button>
          </div>
        </div>
        <div className="bx-helpFoot">
          <button type="button" className="bx-btn" style={{ height: 32, fontSize: 13, padding: "0 12px" }} onClick={onClose}>Close</button>
          <a className="bx-btn bx-btnPrimary" href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Question about Bantico")}`} onClick={() => window.setTimeout(onClose, 300)}>
            <Mail size={14} /> Email us
          </a>
        </div>
      </div>
    </>
  );
}

/* ------------------------------ Desktop shell ------------------------------ */

function DesktopShell() {
  const router = useRouter();
  const pathname = usePathname() || "/dashboard";
  const searchParams = useSearchParams();
  const currentView = searchParams.get("view") || "";
  const shellTopPx = useShellTopPx();

  const {
    user: currentUser,
    organisationId: activeOrganisationId,
    workspaceId: activeWorkspaceId,
    workspaceName: adminWorkspaceName,
    isInternalAdmin,
    isAdminCustomerMode,
    exitCustomerBase,
    loading: workspaceLoading,
  } = useWorkspace();
  const { canToggle: canToggleViewMode, viewAsCustomer, setViewAsCustomer } = useViewMode();

  const customerPortalMode = !isInternalAdmin || viewAsCustomer;
  const classic = useClassicPortal();
  const organisationId = cleanId(activeOrganisationId);
  const workspaceId = cleanId(activeWorkspaceId);

  const [supportOpen, setSupportOpen] = useState(false);
  const [workspace, setWorkspace] = useState<WorkspaceDoc | null>(null);
  const [memberProfile, setMemberProfile] = useState<DocumentData | null>(null);
  const [openRequestCount, setOpenRequestCount] = useState(0);
  const [railOpen, setRailOpen] = useState(false);
  const [tip, setTip] = useState<{ label: string; key?: string; top: number } | null>(null);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState("");
  const [cmdIndex, setCmdIndex] = useState(0);
  const wsMenu = usePopover();
  const userMenu = usePopover();
  const gPending = useRef(false);

  // Keep customers off team pages even when they type the URL.
  useEffect(() => {
    if (workspaceLoading || !currentUser || !customerPortalMode) return;
    const adminOnly = ADMIN_ONLY_PATH_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`) ||
        normalizePath(pathname) === prefix || normalizePath(pathname).startsWith(`${prefix}/`),
    );
    if (adminOnly) router.replace("/dashboard");
  }, [workspaceLoading, currentUser, customerPortalMode, pathname, router]);

  // Classic customers only open Home, Orders, Billing and Settings.
  useEffect(() => {
    if (!classic) return;
    const path = normalizePath(pathname);
    const allowed = CLASSIC_ALLOWED_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
    if (!allowed) router.replace("/dashboard");
  }, [classic, pathname, router]);

  useEffect(() => {
    const openSupport = () => setSupportOpen(true);
    window.addEventListener("bantico:open-support", openSupport);
    return () => window.removeEventListener("bantico:open-support", openSupport);
  }, []);

  useEffect(() => {
    if (!organisationId || !workspaceId) { setWorkspace(null); return; }
    return onSnapshot(
      doc(db, "Organisation", organisationId, "WorkSpace", workspaceId),
      (snap) => setWorkspace(snap.exists() ? (snap.data() as WorkspaceDoc) : null),
      () => setWorkspace(null),
    );
  }, [organisationId, workspaceId]);

  useEffect(() => {
    if (!organisationId || !workspaceId || !currentUser?.uid) { setMemberProfile(null); return; }
    return onSnapshot(
      doc(db, "Organisation", organisationId, "WorkSpace", workspaceId, "People", currentUser.uid),
      (snap) => setMemberProfile(snap.exists() ? snap.data() : null),
      () => setMemberProfile(null),
    );
  }, [organisationId, workspaceId, currentUser?.uid]);

  // Requests badge (team only). CustomerSupportRequests is server-only.
  useEffect(() => {
    if (customerPortalMode || !organisationId || !workspaceId || !currentUser?.uid) { setOpenRequestCount(0); return; }
    let current = true;
    const refresh = () => {
      httpsCallable<{ organisationId: string; workspaceId: string; countOnly: boolean }, { openCount?: number }>(
        functions, "listCustomerSupportRequests",
      )({ organisationId, workspaceId, countOnly: true })
        .then((res) => current && setOpenRequestCount(Number(res.data?.openCount) || 0))
        .catch(() => current && setOpenRequestCount(0));
    };
    refresh();
    const timer = window.setInterval(refresh, 120_000);
    return () => { current = false; window.clearInterval(timer); };
  }, [customerPortalMode, organisationId, workspaceId, currentUser?.uid]);

  // Pages sit right of the rail and under the header (the rail expands over them).
  useEffect(() => {
    const apply = () => {
      document.documentElement.style.setProperty("--bantico-sidebar-width", `${RAIL_WIDTH}px`);
      const main = document.querySelector<HTMLElement>("main[data-platform-scroll]");
      if (!main) return;
      if (window.innerWidth < 768) {
        main.style.removeProperty("margin-left");
        main.style.removeProperty("width");
        // Mobile bar is 48px; add the trial banner's height.
        main.style.setProperty("padding-top", `${HEADER_HEIGHT + shellTopPx}px`, "important");
        return;
      }
      main.style.setProperty("margin-left", `${RAIL_WIDTH}px`, "important");
      main.style.setProperty("width", `calc(100% - ${RAIL_WIDTH}px)`, "important");
      main.style.setProperty("padding-top", `${HEADER_HEIGHT + shellTopPx}px`, "important");
    };
    apply();
    const frame = window.requestAnimationFrame(apply);
    window.addEventListener("resize", apply, { passive: true });
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", apply);
      document.documentElement.style.removeProperty("--bantico-sidebar-width");
      const main = document.querySelector<HTMLElement>("main[data-platform-scroll]");
      main?.style.removeProperty("margin-left");
      main?.style.removeProperty("width");
      main?.style.removeProperty("padding-top");
    };
  }, [shellTopPx]);

  const sections = useMemo(
    () => (classic ? classicSections() : customerPortalMode ? customerSections() : teamSections(openRequestCount)),
    [classic, customerPortalMode, openRequestCount],
  );
  const claimed = useMemo(() => claimedViews(sections), [sections]);
  const allItems = useMemo(() => sections.flatMap((s) => s.items), [sections]);
  // The rail shows the daily pages; rarely used playbook pages stay in ⌘K search.
  const railSections = useMemo(
    () => sections.map((s) => ({ ...s, items: s.items.filter((item) => !item.hidden) })).filter((s) => s.items.length > 0),
    [sections],
  );

  // ⌘K opens search; "G then <key>" jumps to a page (like Supabase).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setCmdQuery(""); setCmdIndex(0); setCmdOpen((o) => !o); return; }
      if (e.key === "Escape") { setCmdOpen(false); setSupportOpen(false); gPending.current = false; return; }
      const el = e.target as HTMLElement;
      if (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || e.altKey || e.metaKey || e.ctrlKey) return;
      const k = e.key.toUpperCase();
      if (gPending.current) {
        gPending.current = false;
        const match = allItems.find((item) => item.key === k);
        if (match) { e.preventDefault(); router.push(match.href); }
        return;
      }
      if (k === "G") { gPending.current = true; window.setTimeout(() => { gPending.current = false; }, 1200); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [allItems, router]);

  const workspaceName =
    workspace?.name || workspace?.businessName || workspace?.companyName || adminWorkspaceName || "Workspace";
  const profileEmail = safeString(memberProfile?.email) || currentUser?.email || "Signed in";
  const initial = (safeString(memberProfile?.name) || profileEmail || "B").trim().charAt(0).toUpperCase();
  const searchTerm = cmdQuery.trim().toLowerCase();
  const cmdPageItems = allItems.filter((item) =>
    `${item.label} ${item.description || ""}`.toLowerCase().includes(searchTerm)
  );
  const cmdItems = cmdPageItems;

  async function handleLogout() {
    userMenu.setOpen(false);
    try {
      await signOut(auth);
      router.replace("/login");
    } catch (error) {
      console.error("Failed to log out:", error);
    }
  }

  const showTip = (item: SidebarItem, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setTip({ label: item.label, key: item.key, top: r.top + r.height / 2 - 15 });
  };

  return (
    <>
      <style>{SHELL_CSS}</style>

      {/* ---------------- Header ---------------- */}
      <header className="bx-header" style={{ top: shellTopPx }}>
        <div className="bx-left">
          <Link href="/dashboard" className="bx-logo" aria-label="Bantico home"><BanticoLogoMark /></Link>
          <span className="bx-slash" aria-hidden="true" />
          <button type="button" ref={wsMenu.anchor} className="bx-crumb" aria-haspopup="menu" aria-expanded={wsMenu.open} onClick={() => wsMenu.toggle()}>
            <Store size={14} className="bx-muted" />
            <span className="bx-name">{workspaceName}</span>
            {isAdminCustomerMode ? <span className="bx-tag">Customer base</span> : null}
            <ChevronsUpDown size={14} className="bx-muted" />
          </button>
          {canToggleViewMode ? (
            <>
              <span className="bx-slash bx-hideMd" aria-hidden="true" />
              <div className="bx-seg bx-hideMd" role="group" aria-label="View as">
                {[{ label: "Admin", customer: false, icon: Settings }, { label: "Customer", customer: true, icon: Eye }].map((o) => {
                  const OIcon = o.icon;
                  return (
                    <button key={o.label} type="button" aria-pressed={viewAsCustomer === o.customer} onClick={() => setViewAsCustomer(o.customer)}>
                      <OIcon size={12} />{o.label}
                    </button>
                  );
                })}
              </div>
            </>
          ) : null}
          {customerPortalMode ? (
            <Link href="/orders?new=linkedin" className="bx-primary"><Plus size={13} /> {classic ? "New order" : "New campaign"}</Link>
          ) : null}
        </div>

        <div className="bx-right">
          <a className="bx-text bx-hideMd" href="mailto:hello@bantico.com?subject=Bantico%20feedback">Feedback</a>
          <button type="button" className="bx-search" onClick={() => { setCmdQuery(""); setCmdIndex(0); setCmdOpen(true); }}>
            <Search size={14} /><span>Search…</span><kbd>⌘K</kbd>
          </button>
          <button type="button" className="bx-round" title="Help & support" aria-label="Help & support" onClick={() => setSupportOpen(true)}><CircleHelp size={15} /></button>
          <button type="button" ref={userMenu.anchor} className="bx-avatar" aria-label="Account" aria-haspopup="menu" aria-expanded={userMenu.open} onClick={() => userMenu.toggle(true)}>{initial}</button>
        </div>
      </header>

      {wsMenu.open ? (
        <div ref={wsMenu.panel} className="bx-pop" role="menu" style={wsMenu.style}>
          <div className="bx-label">Workspace</div>
          <button type="button" className="bx-item" onClick={() => wsMenu.setOpen(false)}><Store size={15} />{workspaceName}</button>
          {isInternalAdmin ? (
            <>
              <div className="bx-sep" />
              <Link href="/admin/customer-bases" role="menuitem" onClick={() => wsMenu.setOpen(false)}><Store size={15} />All customer bases</Link>
              {isAdminCustomerMode ? (
                <button type="button" className="bx-item" onClick={() => { wsMenu.setOpen(false); exitCustomerBase(); router.push("/admin/customer-bases"); }}><X size={15} />Exit customer base</button>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}

      {userMenu.open ? (
        <div ref={userMenu.panel} className="bx-pop" role="menu" style={userMenu.style}>
          <div className="bx-who"><b>{safeString(memberProfile?.name) || workspaceName}</b><span>{profileEmail}</span></div>
          <Link href={isInternalAdmin ? "/admin/settings/account" : "/settings/account"} role="menuitem" onClick={() => userMenu.setOpen(false)}><Settings size={15} />Account settings</Link>
          <button type="button" className="bx-item" onClick={() => { userMenu.setOpen(false); setSupportOpen(true); }}><CircleHelp size={15} />Help &amp; support</button>
          <a href="mailto:hello@bantico.com?subject=Bantico%20feedback" role="menuitem" onClick={() => userMenu.setOpen(false)}><MessageSquare size={15} />Send feedback</a>
          <div className="bx-sep" />
          <button type="button" className="bx-item" onClick={() => void handleLogout()}><LogOut size={15} />Log out</button>
        </div>
      ) : null}

      {/* ---------------- Icon rail ---------------- */}
      <aside
        className={`bx-rail hidden md:flex${railOpen ? " is-open" : ""}`}
        style={{ top: shellTopPx + HEADER_HEIGHT }}
        onMouseEnter={() => setRailOpen(true)}
        onMouseLeave={() => { setRailOpen(false); setTip(null); }}
        aria-label="Main navigation"
      >
        <div className="bx-railScroll">
          {railSections.map((section, i) => (
            <React.Fragment key={section.label}>
              {i > 0 ? <div className="bx-divider" /> : null}
              <nav className="bx-group" aria-label={section.label}>
                {section.items.map((item) => {
                  const Icon = item.icon;
                  const active = isItemActive(pathname, currentView, item, claimed);
                  return (
                    <Link
                      key={`${section.label}-${item.href}`}
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      aria-label={item.label}
                      className="bx-row"
                      onMouseEnter={(e: React.MouseEvent<HTMLAnchorElement>) => showTip(item, e.currentTarget)}
                      onMouseLeave={() => setTip(null)}
                      onClick={() => { setRailOpen(false); setTip(null); }}
                    >
                      <span className="bx-ico"><Icon className="h-[18px] w-[18px]" /></span>
                      {item.count ? <span className="bx-dot" aria-hidden="true" /> : null}
                      <span className="bx-lbl">{item.label}</span>
                      {item.count ? <span className="bx-count">{item.count}</span> : null}
                    </Link>
                  );
                })}
              </nav>
            </React.Fragment>
          ))}
        </div>
        <div className="bx-railFoot">
          {viewAsCustomer && canToggleViewMode ? (
            <button type="button" className="bx-row" style={{ width: "100%", border: 0, background: "transparent", cursor: "pointer" }} onClick={() => setViewAsCustomer(false)}>
              <span className="bx-ico"><Eye size={18} /></span><span className="bx-lbl">Back to admin view</span>
            </button>
          ) : null}
          <button type="button" className="bx-row" style={{ width: "100%", border: 0, background: "transparent", cursor: "pointer" }} onClick={() => setSupportOpen(true)}>
            <span className="bx-ico"><BookOpen size={18} /></span><span className="bx-lbl">Help &amp; support</span>
          </button>
        </div>
      </aside>

      {tip && railOpen ? (
        <div className="bx-tip" role="tooltip" style={{ top: tip.top, left: RAIL_EXPANDED + 8 }}>
          <span>Go to {tip.label}</span>
          {tip.key ? <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><kbd>G</kbd><em>then</em><kbd>{tip.key}</kbd></span> : null}
        </div>
      ) : null}

      {/* ---------------- ⌘K search ---------------- */}
      {cmdOpen ? (
        <>
          <div className="bx-cmdBack" onMouseDown={() => setCmdOpen(false)} />
          <div className="bx-cmd" role="dialog" aria-modal="true" aria-label="Search">
            <div className="bx-cmdInput">
              <Search size={16} />
              <input
                autoFocus
                placeholder="Search pages…"
                value={cmdQuery}
                onChange={(e) => { setCmdQuery(e.target.value); setCmdIndex(0); }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") { e.preventDefault(); setCmdIndex((i) => Math.min(cmdItems.length - 1, i + 1)); }
                  if (e.key === "ArrowUp") { e.preventDefault(); setCmdIndex((i) => Math.max(0, i - 1)); }
                  if (e.key === "Enter" && cmdItems[cmdIndex]) { e.preventDefault(); setCmdOpen(false); router.push(cmdItems[cmdIndex].href); }
                }}
              />
            </div>
            <div className="bx-cmdList">
              {cmdPageItems.length > 0 ? <div className="bx-cmdGroupLabel">Pages</div> : null}
              {cmdPageItems.map((item, i) => {
                const Icon = item.icon;
                return (
                  <Link key={item.href} href={item.href} data-active={i === cmdIndex} onClick={() => setCmdOpen(false)} onMouseEnter={() => setCmdIndex(i)}>
                    <Icon className="h-4 w-4" />{item.label}{item.key ? <kbd>G {item.key}</kbd> : <ArrowRight size={13} />}
                  </Link>
                );
              })}
              {!cmdItems.length ? <div style={{ padding: 14, fontSize: 13, color: "#8f8f8f" }}>No results</div> : null}
            </div>
            <div className="bx-cmdFoot">↑ ↓ to move · Enter to open · Esc to close</div>
          </div>
        </>
      ) : null}

      {supportOpen ? <HelpModal onClose={() => setSupportOpen(false)} /> : null}
    </>
  );
}

/* ------------------------------ Trial banner ------------------------------ */

const TRIAL_MS = 7 * 24 * 60 * 60 * 1000;
// Same plan the trial-ended screen (SubscriptionAccessGate) checks out by default.
const TRIAL_CHECKOUT_PLAN = "team";

/** Paid = same rule as SubscriptionAccessGate (Stripe "trialing" is not paid). */
function isPaid(ws: DocumentData | null): boolean {
  const billing = ws?.billing && typeof ws.billing === "object" ? ws.billing : {};
  const status = safeString(billing.status).toLowerCase();
  return billing.internalAccess === true ||
    (status === "active" && billing.accessAllowed !== false) ||
    (status === "past_due" && billing.accessAllowed === true);
}

function createdMs(value: unknown): number {
  const t = value as { toMillis?: () => number; seconds?: number } | null;
  if (!t) return 0;
  if (typeof t.toMillis === "function") return t.toMillis();
  return typeof t.seconds === "number" ? t.seconds * 1000 : 0;
}

/**
 * Bar above the header for customers who haven't paid yet. Always renders the
 * .top-level-banners wrapper (height 0 when hidden) so the header, rail and
 * page measure it and move down by its height.
 */
function TrialBanner() {
  const { organisationId: org, workspaceId: ws, isInternalAdmin, user } = useWorkspace();
  const organisationId = cleanId(org);
  const workspaceId = cleanId(ws);
  const [data, setData] = useState<DocumentData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // X hides the banner for a day (per browser), then it comes back.
  const [hiddenUntil, setHiddenUntil] = useState(0);
  useEffect(() => {
    try { setHiddenUntil(Number(window.localStorage.getItem("bantico.trialBanner.hiddenUntil")) || 0); } catch { /* storage blocked */ }
  }, []);
  const hide = () => {
    const until = Date.now() + 24 * 60 * 60 * 1000;
    setHiddenUntil(until);
    try { window.localStorage.setItem("bantico.trialBanner.hiddenUntil", String(until)); } catch { /* storage blocked */ }
  };

  useEffect(() => {
    if (!organisationId || !workspaceId || isInternalAdmin) { setData(null); return; }
    return onSnapshot(doc(db, "Organisation", organisationId, "WorkSpace", workspaceId),
      (snap) => setData(snap.exists() ? snap.data() : null), () => setData(null));
  }, [organisationId, workspaceId, isInternalAdmin]);

  const started = createdMs(data?.createdAt);
  const show = Boolean(data) && !isInternalAdmin && data?.customerPortal !== "classic" && !CLASSIC_USER_IDS.has(user?.uid || "") && !CLASSIC_USER_IDS.has(String(data?.ownerUid || "")) && !isPaid(data) && started > 0 && Date.now() > hiddenUntil;
  const daysLeft = Math.max(0, Math.ceil((started + TRIAL_MS - Date.now()) / 86_400_000));
  // Connection requests sent during the trial (the server stops at 100).
  const TRIAL_REQUESTS = 100;
  const requestsUsed = Math.min(TRIAL_REQUESTS, Number(data?.linkedinOutreach?.successfulInvitesSentCount || 0));
  const requestsLeft = TRIAL_REQUESTS - requestsUsed;

  // Header, rail and page re-measure after the banner appears or disappears.
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => window.dispatchEvent(new Event("bantico:banners")));
    return () => window.cancelAnimationFrame(frame);
  }, [show]);

  const subscribe = async () => {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const user = auth.currentUser;
      if (!user) throw new Error("Please sign in again.");
      const token = await user.getIdToken();
      // Price is resolved server-side from Stripe, never by the browser.
      const response = await fetch("/api/stripe/create-checkout-session", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ organisationId, workspaceId, plan: TRIAL_CHECKOUT_PLAN, interval: "month" }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || typeof result?.url !== "string") throw new Error(result?.error || "Checkout could not be opened.");
      const url = new URL(result.url);
      if (url.protocol !== "https:" || !(url.hostname === "stripe.com" || url.hostname.endsWith(".stripe.com"))) throw new Error("Invalid checkout link.");
      window.location.assign(url.toString());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Checkout could not be opened.");
      setBusy(false);
    }
  };

  return (
    <div className="top-level-banners" style={{ position: "fixed", top: 0, left: 0, right: 0, zIndex: 90 }}>
      {show ? (
        <div className="bx-trial">
          <span>
            {daysLeft <= 0
              ? <>Your free trial has ended. Subscribe for $49/month to keep your outreach running.</>
              : requestsLeft <= 0
                ? <>Your 100 free connection requests are used. Subscribe for $49/month to keep reaching new people.</>
                : <>Free trial: <b>{requestsUsed} of {TRIAL_REQUESTS} requests used</b> · {daysLeft} {daysLeft === 1 ? "day" : "days"} left. Subscribe for $49/month to keep going.</>}
          </span>
          {error ? <span className="bx-trialErr">{error}</span> : null}
          <button type="button" className="bx-trialBtn" disabled={busy} onClick={() => void subscribe()}>{busy ? "Opening…" : "Subscribe"}</button>
          <button type="button" className="bx-trialX" aria-label="Hide" onClick={hide}><X size={15} /></button>
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------- Mobile bar ------------------------------- */

function MobileTopShell() {
  const { isInternalAdmin } = useWorkspace();
  const { viewAsCustomer } = useViewMode();
  const customerPortalMode = !isInternalAdmin || viewAsCustomer;
  const pathname = usePathname() || "";
  const topPx = useShellTopPx();
  const classic = useClassicPortal();
  const items = classic
    ? [
        { href: "/dashboard", label: "Home" },
        { href: "/orders", label: "Orders" },
        { href: "/conversations", label: "Conversations" },
        { href: "/billing", label: "Billing" },
        { href: "/admin/settings/account", label: "Settings" },
      ]
    : customerPortalMode
    ? [
        { href: "/dashboard", label: "Home" },
        { href: "/agents?view=engine", label: "Agents" },
        { href: "/conversations", label: "Conversations" },
        { href: "/playbook?view=review", label: "Review" },
        { href: "/playbook", label: "Playbook" },
      ]
    : [
        { href: "/dashboard", label: "Home" },
        { href: "/orders", label: "Orders" },
        { href: "/conversations", label: "Conversations" },
        { href: "/playbook?view=review", label: "Review" },
        { href: "/playbook", label: "Playbook" },
      ];

  return (
    <div className="fixed left-0 right-0 top-0 z-[70] flex h-[48px] items-center justify-between border-b border-[#ececee] bg-[#fdfdfd] px-3 md:hidden" style={{ top: topPx }}>
      <div className="flex items-center gap-2">
        <BanticoLogoMark />
        <span className="text-[13px] font-semibold text-[#303030]">Bantico</span>
      </div>
      <nav className="flex items-center gap-1 overflow-x-auto" aria-label={customerPortalMode ? "Customer pages" : "Team pages"}>
        {items.map((item) => {
          const active = normalizePath(pathname) === normalizePath(item.href);
          return (
            <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined}
              className={`whitespace-nowrap rounded-md px-2 py-1.5 text-[11px] font-medium ${active ? "bg-[#ededed] text-[#171717]" : "text-[#666]"}`}>
              {item.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

export default function MainSidebar() {
  return (
    <>
      <TrialBanner />
      <div className="hidden md:contents"><DesktopShell /></div>
      <MobileTopShell />
    </>
  );
}