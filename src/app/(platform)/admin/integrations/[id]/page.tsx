"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { httpsCallable } from "firebase/functions";
import { doc, getDoc, serverTimestamp, setDoc, type DocumentReference } from "firebase/firestore";
import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronRight,
  Copy,
  LayoutGrid,
  SquarePlus,
  RefreshCw,
  Globe,
  Table2,
  Users,
  UserRound,
  Brain,
  MessageSquare,
  FileSpreadsheet,
  type LucideIcon,
} from "lucide-react";

import { auth, db, functions } from "@/lib/firebaseClient";
import { useWorkspace } from "../../../WorkspaceContext";

type Tab = "overview" | "settings" | "docs";
type Integration = {
  id: string;
  name: string;
  description: string;
  overview: string;
  workflow: string;
  dataSources: string;
  builtBy: string;
  type: string;
  category: string;
  logo: string;
  website: string;
  capabilities: string[];
};

const BRANDFETCH = "1bfwsmEH20zzEfSNTed";
const logo = (domain: string, theme: "light" | "dark" = "light") =>
  `https://cdn.brandfetch.io/domain/${domain}/fallback/lettermark/theme/${theme}/h/128/w/128/icon?c=${BRANDFETCH}`;

// Keep these entries aligned with the cards on /admin/integrations.
const INTEGRATIONS: Integration[] = [
  {
    id: "linkedin", name: "LinkedIn", builtBy: "LinkedIn", category: "Channels", type: "Channel",
    description: "Connect your LinkedIn account and let Bantico manage targeted outreach to prospects you approve.",
    overview: "LinkedIn is where your campaigns reach the people you want to talk to. Connect your account to use it as your outreach channel, while Bantico helps organize prospects, prepare personal messages, send connection requests, and manage follow-ups.",
    workflow: "Bantico uses your approved lead list, campaign targeting and messaging to run outreach from the connected LinkedIn account. You stay in control of which people are contacted.",
    dataSources: "Your LinkedIn account, approved prospects and campaign preferences.",
    logo: logo("linkedin.com", "dark"), website: "https://www.linkedin.com/",
    capabilities: ["Lead discovery", "Connection requests", "First messages", "Follow-ups"],
  },
  {
    id: "clay", name: "Clay", builtBy: "Clay", category: "Prospecting", type: "Sales tool",
    description: "Bring enriched Clay tables into Bantico to improve prospect research and targeting.",
    overview: "Clay can bring together prospect details, company information, and enrichment from different sources. Use data from your Clay workspace as the starting point for outreach instead of relying only on a broad LinkedIn search.",
    workflow: "With Clay data connected or imported, Bantico can use company context, role details, and other available signals to review fit and create more relevant outreach for the people you approve.",
    dataSources: "Clay tables, company research, role information and enriched lead records.",
    logo: logo("clay.com"), website: "https://www.clay.com/",
    capabilities: ["Prospect enrichment", "Company data", "Import to Bantico", "Send found people to Clay"],
  },
  {
    id: "apollo", name: "Apollo", builtBy: "Apollo", category: "Prospecting", type: "Sales tool",
    description: "Connect your Apollo account to bring prospect lists, contact details, and company research into Bantico.",
    overview: "Connect your Apollo account first. After it is linked, Bantico can use your saved prospects, company information, and research to identify better-fit leads and prepare more relevant LinkedIn outreach.",
    workflow: "After connecting Apollo, import the prospect lists you want to use. Bantico can review their fit, organize leads for approval, and prepare LinkedIn outreach using that research.",
    dataSources: "Saved prospects, company profiles, job titles and list information.",
    logo: logo("apollo.io"), website: "https://www.apollo.io/",
    capabilities: ["Prospect lists", "Contact data"],
  },
  {
    id: "lusha", name: "Lusha", builtBy: "Lusha", category: "Prospecting", type: "Sales tool",
    description: "Bring Lusha contact and company research into Bantico for more relevant prospecting.",
    overview: "Lusha helps teams research business contacts and companies. Bring in the prospect information you have already collected so Bantico has more context about your target audience and the companies they work for.",
    workflow: "When Lusha data is available through a supported connection or import, Bantico can use those records to support qualification and prepare outreach to the people you select.",
    dataSources: "Contact records, company details and existing prospect lists.",
    logo: logo("lusha.com"), website: "https://www.lusha.com/",
    capabilities: ["Contact data", "Company information"],
  },
  {
    id: "claude", name: "Claude", builtBy: "Anthropic", category: "AI", type: "AI assistant",
    description: "Use Claude-assisted research to understand prospects and improve outreach relevance.",
    overview: "Claude can help analyze company websites, describe a prospect\u2019s business, and organize research about your ideal customer. Bring the useful findings into Bantico so campaigns are informed by more than a name and job title.",
    workflow: "With a configured integration or imported research, Bantico can use the findings to support prospect fit checks, understand business context, and help draft more relevant messages for your review.",
    dataSources: "Company summaries, ICP research, prospect notes and messaging context.",
    logo: logo("claude.ai"), website: "https://claude.ai/",
    capabilities: ["Lead research", "Message drafting"],
  },
  {
    id: "chatgpt", name: "ChatGPT", builtBy: "OpenAI", category: "AI", type: "AI assistant",
    description: "Bring ChatGPT research and prospect insights into your Bantico outreach workflow.",
    overview: "ChatGPT can help research businesses, compare leads against your ideal customer profile, and identify useful context for personalized outreach. Bring that research into Bantico to help make more informed prospecting decisions.",
    workflow: "With a configured integration or imported research, Bantico can use your findings to support lead reviews, campaign preparation and messages that speak more directly to each prospect.",
    dataSources: "Prospect research, company summaries, ICP criteria and outreach ideas.",
    logo: "https://cdn.simpleicons.org/openai/111111", website: "https://chatgpt.com/",
    capabilities: ["Lead research", "Message drafting"],
  },
  {
    id: "google-sheets", name: "Google Sheets", builtBy: "Google", category: "Spreadsheets", type: "Spreadsheet",
    description: "Bring leads from Google Sheets into Bantico and turn them into an outreach campaign.",
    overview: "Keep working with the spreadsheets you already use. Connect a Google Sheet or import your lead data so Bantico can read prospect names, companies, roles and LinkedIn profile links in one place.",
    workflow: "Bantico can use the imported rows to organize prospects for review and prepare LinkedIn outreach using the people and details you provide. You can work from your own list instead of starting with a new search.",
    dataSources: "Google Sheets lead lists, company fields, job titles and LinkedIn URLs.",
    logo: "https://cdn.simpleicons.org/googlesheets/34A853", website: "https://sheets.google.com/",
    capabilities: ["Prospect lists", "Spreadsheet data"],
  },
];

// Monochrome, generic sidebar symbols like Supabase; no provider brand logos.
const SIDEBAR_ICONS: Record<string, LucideIcon> = {
  linkedin: Globe,
  clay: Table2,
  apollo: Users,
  lusha: UserRound,
  claude: Brain,
  chatgpt: MessageSquare,
  "google-sheets": FileSpreadsheet,
};

type LinkedInConnection = {
  connected?: boolean;
  accountId?: string | null;
  username?: string | null;
  name?: string | null;
  status?: string | null;
};

type ConnectionState =
  | { kind: "loading" }
  | { kind: "connected"; data: LinkedInConnection }
  | { kind: "disconnected" }
  | { kind: "unavailable" };

type ConnectionStartResponse = { authUrl?: string | null };
type ConnectionDisconnectResponse = { success?: boolean; connected?: boolean };

type AutomationPermission = { id: string; title: string; description: string };

// These IDs match the existing LinkedIn integration automation settings read by
// the Bantico backend. Do not rename them when changing the UI labels.
const LINKEDIN_PERMISSIONS: AutomationPermission[] = [
  { id: "leadDiscovery", title: "Discover leads", description: "Find prospects matching the campaign's targeting criteria." },
  { id: "connectionOutreach", title: "Connection requests", description: "Send LinkedIn connection requests to approved prospects." },
  { id: "dmOutreach", title: "First messages", description: "Send first messages to connected prospects." },
  { id: "followUps", title: "Follow-ups", description: "Follow up with prospects according to the campaign settings." },
  { id: "replyMonitoring", title: "Monitor replies", description: "Keep track of replies and active conversations." },
];

const usesLinkedInAccount = (id: string) => id === "linkedin";

async function findLinkedInSettingsDoc(organisationId: string, workspaceId: string) {
  const path = ["Organisation", organisationId, "WorkSpace", workspaceId] as const;
  const lower = doc(db, ...path, "integrations", "linkedin");
  const lowerSnap = await getDoc(lower);
  if (lowerSnap.exists()) return { ref: lower, data: lowerSnap.data() };
  const upper = doc(db, ...path, "Integrations", "linkedin");
  const upperSnap = await getDoc(upper);
  if (upperSnap.exists()) return { ref: upper, data: upperSnap.data() };
  // Never create a half-configured integration document just to store switches.
  return null;
}

const STYLE = `
.bint-page {
  --bint-border: #e6e6e6;
  --bint-text: #171717;
  --bint-muted: #666;
  --bint-light: #878787;
  --bint-hover: #f5f5f5;
  font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
  font-size: 13px;
  font-weight: 400;
  line-height: 1.45;
  color: var(--bint-text);
  background: #fff;
  display: grid;
  grid-template-columns: 256px minmax(0,1fr);
  min-height: calc(100vh - 44px);
  width: 100%;
}
.bint-page *, .bint-page *::before, .bint-page *::after { box-sizing: border-box; }
.bint-page button, .bint-page input { font: inherit; }
.bint-page a { color: inherit; text-decoration: none; }
.bint-page button { cursor: pointer; }
/* Detail-page sidebar navigation, scoped to this route. */
.bint-sidebar {
  position: sticky;
  top: 0;
  align-self: start;
  height: 100vh;
  min-height: 100vh;
  min-width: 0;
  border-right: 1px solid #e7e7e7;
  background: #fff;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  padding-top: 0;
}
.bint-sidebar-title {
  height: 42px;
  min-height: 42px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  padding: 0 20px;
  border-bottom: 1px solid #e7e7e7;
  background: #fff;
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
  color: #222;
}
.bint-nav {
  padding: 14px 12px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  overflow-y: auto;
  scrollbar-gutter: stable;
}
.bint-nav-item {
  min-height: 28px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 12px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  font-size: 13px;
  line-height: 20px;
  font-weight: 400;
  color: #5f5f5f;
  text-align: left;
  cursor: pointer;
  flex-shrink: 0;
  transition: none;
}
.bint-nav-item:hover { background: #f6f6f6; color: #222; }
.bint-nav-item.is-selected,
.bint-nav-item.is-selected:hover {
  background: #f6f6f6;
  color: #222;
  font-weight: 500;
}
.bint-nav-item > span:nth-child(2) { flex: 1; }
.bint-nav-label {
  padding: 16px 12px 5px;
  color: #888;
  font-family: "Source Code Pro", "SFMono-Regular", Consolas, Menlo, monospace;
  font-size: 10px;
  font-weight: 450;
  line-height: 16px;
  letter-spacing: .07em;
  text-transform: uppercase;
  flex: 0 0 auto;
  white-space: nowrap;
}
.bint-nav-item > svg { flex: 0 0 auto; }
.bint-nav-item > svg:last-child:not(:first-child) { margin-left: auto; color: #888; }
.bint-main { min-width:0; background:#fff; }
/* Dashboard light-theme values from the supplied Supabase stylesheet, scoped to this page. */
.bint-page {
  --bint-surface-lightness: .995;
  --bint-foreground-lightness: .1;
  --bint-chroma: 0;
  --bint-surface-hue: 337.5;
  --bint-elevation-step: .024;
  --bint-tone-span: calc(var(--bint-foreground-lightness) - var(--bint-surface-lightness));
  --bint-contrast-up: max(0, calc((.53 - .5) / .5));
  --bint-contrast-down: max(0, calc((.53 - .5) / .5 * -1));
  --bint-contrast-text: calc(1 - (1 - .9) * var(--bint-contrast-down));
  --bint-contrast-border: calc((.05 + (1 - .05) * .53) * (.05 + (1 - .05) * .53));
  --bint-bg: oklch(var(--bint-surface-lightness) 0 var(--bint-surface-hue));
  --bint-foreground: oklch(calc(var(--bint-surface-lightness) + var(--bint-tone-span) * var(--bint-contrast-text)) 0 var(--bint-surface-hue));
  --bint-text: var(--bint-foreground);
  --bint-muted: oklch(calc(var(--bint-surface-lightness) + var(--bint-tone-span) * (.65 + .35 * var(--bint-contrast-up))) 0 var(--bint-surface-hue));
  --bint-light: oklch(calc(var(--bint-surface-lightness) + var(--bint-tone-span) * (.5 + .5 * var(--bint-contrast-up))) 0 var(--bint-surface-hue));
  --bint-surface: oklch(from var(--bint-bg) calc(l + var(--bint-elevation-step)) c h);
  --bint-border: oklch(from var(--bint-foreground) l calc(c * .54) h / calc(2% + 20% * var(--bint-contrast-border)));
  --bint-border-strong: oklch(from var(--bint-foreground) l calc(c * .5) h / calc(3% + 38% * var(--bint-contrast-border)));
  --bint-border-hover: oklch(from var(--bint-foreground) l calc(c * .5) h / calc(12% + 58% * var(--bint-contrast-border)));
  --bint-hover: oklch(from var(--bint-foreground) l c h / calc(var(--bint-elevation-step) / .895));
  --bint-accent: oklch(from var(--bint-foreground) l c h / calc(var(--bint-elevation-step) / .895 * 1.5));
  --bint-field: oklch(0 0 0 / .015);
  --bint-raised: oklch(1 0 0 / calc(var(--bint-elevation-step) / .895 * .65));
  --bint-shadow: 0 1px 2px 0 #0000000d;
  color: var(--bint-text);
  background: var(--bint-bg);
}
.bint-main {
  min-width: 0;
  min-height: 100%;
  background: var(--bint-bg);
  overflow-x: clip;
}
.bint-breadcrumb-bar {
  position: sticky;
  top: 0;
  z-index: 15;
  min-height: 42px;
  padding: 0 40px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  border-bottom: 1px solid var(--bint-border);
  background: var(--bint-bg);
}
.bint-crumbs {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  color: var(--bint-text);
  font-size: 12px;
  line-height: 20px;
}
.bint-crumbs a { color: var(--bint-light); }
.bint-crumbs a:hover { color: var(--bint-text); }
.bint-crumbs svg { flex-shrink: 0; color: var(--bint-light); }
.bint-crumbs strong { font-weight: 500; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.bint-header-actions { display:flex; align-items:center; gap:8px; flex-shrink:0; }
.bint-tiny-btn {
  display:inline-flex;
  justify-content:center;
  align-items:center;
  gap:7px;
  min-height:26px;
  padding:3px 10px;
  background:var(--bint-raised);
  border:1px solid transparent;
  border-radius:6px;
  box-shadow:0 1px 3px 0 hsl(0 0% 0% / .04);
  color:var(--bint-text);
  font-size:12px;
  font-weight:500;
  white-space:nowrap;
  transition:background-color .15s ease, border-color .15s ease;
}
.bint-tiny-btn:hover { background:var(--bint-hover); border-color:var(--bint-border-hover); }
.bint-tiny-btn:focus-visible, .bint-tab:focus-visible { outline:2px solid rgba(38,155,111,.4); outline-offset:2px; }
.bint-tiny-btn:disabled { opacity:.5; cursor:not-allowed; }
.bint-header-actions .bint-tiny-btn { border-color:transparent; box-shadow:none; }
.bint-header-actions .bint-tiny-btn:hover { background:var(--bint-hover); border-color:transparent; }
.bint-header {
  display:flex;
  flex-direction:column;
  padding:24px 40px 0;
  border-bottom:1px solid var(--bint-border);
  background:var(--bint-bg);
}
.bint-header-title-row { display:flex; align-items:center; gap:16px; min-height:54px; }
.bint-main-icon {
  display:grid;
  place-items:center;
  flex:0 0 50px;
  width:50px;
  height:50px;
  overflow:hidden;
  border:1px solid var(--bint-border);
  border-radius:6px;
  background:var(--bint-surface);
}
.bint-main-icon img { width:100%; height:100%; display:block; object-fit:contain; }
.bint-header-title { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.bint-header h1 {
  margin:0;
  font-size:22px;
  line-height:28px;
  font-weight:500;
  letter-spacing:-.025em;
  color:var(--bint-text);
}
.bint-header-description { margin:2px 0 0; color:var(--bint-muted); font-size:15px; line-height:23px; }
.bint-official {
  display:inline-flex;
  align-items:center;
  min-height:17px;
  padding:2px 6px;
  border:1px solid var(--bint-border-strong);
  border-radius:999px;
  background:var(--bint-surface);
  color:var(--bint-muted);
  text-transform:uppercase;
  font-size:9px;
  font-weight:500;
  line-height:1;
  letter-spacing:.07em;
}
.bint-tabs { display:flex; align-items:center; gap:20px; margin-top:20px; }
.bint-tab {
  display:inline-flex;
  align-items:center;
  justify-content:center;
  padding:0 0 8px;
  border:0;
  border-bottom:2px solid transparent;
  border-radius:0;
  background:transparent;
  color:var(--bint-light);
  font-size:13px;
  line-height:20px;
  font-weight:400;
  transition:color .15s ease;
}
.bint-tab:hover { color:var(--bint-text); }
.bint-tab.is-active { color:var(--bint-text); border-bottom-color:var(--bint-text); font-weight:500; }
.bint-content { width:100%; max-width:1152px; margin:0 auto; padding:40px 40px 80px; }
.bint-columns {
  display:grid;
  grid-template-columns:minmax(0,760px) minmax(200px,240px);
  gap:40px;
  justify-content:start;
  align-items:start;
  width:100%;
}
.bint-body { min-width:0; }
.bint-intro { max-width:760px; margin:0 0 30px; color:var(--bint-muted); font-size:13px; line-height:20px; }
.bint-section { margin-top:36px; }
.bint-section:first-child { margin-top:0; }
.bint-section-header { display:flex; align-items:end; justify-content:space-between; gap:12px; margin-bottom:18px; }
.bint-section h2 { margin:0; color:var(--bint-text); font-size:18px; line-height:25px; font-weight:500; letter-spacing:0; }
.bint-section p { margin:4px 0 0; color:var(--bint-muted); font-size:13px; line-height:20px; }
.bint-input-group {
  display:flex;
  align-items:center;
  min-height:34px;
  overflow:hidden;
  background:var(--bint-field);
  border:1px solid #e9e9e9;
  border-radius:6px;
  transition:border-color .15s ease;
}
.bint-input-group:hover { border-color:#e0e0e0; }
.bint-input-group input { min-width:0; flex:1; border:0; outline:0; padding:7px 11px; background:transparent; color:var(--bint-text); font-size:12px; }
.bint-input-group .bint-tiny-btn { flex-shrink:0; margin:3px; min-height:24px; padding:2px 8px; border-color:transparent; }
.bint-card {
  overflow:hidden;
  background:var(--bint-surface);
  border:1px solid var(--bint-border);
  border-radius:10.6667px;
  box-shadow:var(--bint-shadow);
}
.bint-card-content { padding:16px; }
.bint-card-row { display:flex; align-items:start; justify-content:space-between; gap:24px; }
.bint-card-label { color:var(--bint-text); font-size:13px; line-height:20px; font-weight:500; }
.bint-card-desc { max-width:510px; margin-top:3px; color:var(--bint-muted); font-size:13px; line-height:20px; }
.bint-card-footer {
  display:flex;
  justify-content:flex-end;
  gap:8px;
  align-items:center;
  padding:12px 16px;
  border-top:1px solid var(--bint-border);
}
.bint-badge-ok { display:inline-flex; align-items:center; color:#087f4f; border:1px solid #8cd6af; background:#ecf9f1; padding:2px 8px; border-radius:999px; font-size:11px; line-height:16px; }
.bint-badge-neutral { display:inline-flex; align-items:center; color:#777; border:1px solid var(--bint-border); background:var(--bint-surface); padding:2px 8px; border-radius:999px; font-size:11px; line-height:16px; }
.bint-aside { position:sticky; top:70px; display:flex; flex-direction:column; gap:14px; font-size:13px; }
.bint-aside-section { display:flex; flex-direction:column; gap:4px; }
.bint-aside-label { font-family:"Source Code Pro","SFMono-Regular",Consolas,Menlo,monospace; color:var(--bint-light); font-size:12px; line-height:16px; letter-spacing:0; text-transform:uppercase; }
.bint-aside-value { color:var(--bint-text); font-size:13px; line-height:20px; }
.bint-aside-divider { height:1px; background:var(--bint-border); margin:1px 0 2px; }
.bint-aside-link { display:inline-flex; align-items:center; gap:6px; color:var(--bint-muted)!important; font-size:13px; line-height:20px; }
.bint-aside-link:hover { color:var(--bint-text)!important; }
.bint-tags { display:flex; flex-wrap:wrap; gap:6px; margin-top:4px; }
.bint-tag { display:inline-flex; align-items:center; padding:4px 8px; border:1px solid var(--bint-border); border-radius:5px; background:var(--bint-surface); color:var(--bint-muted); font-size:12px; line-height:18px; }
.bint-subtle { color:var(--bint-light); font-size:12px; }
.bint-mono { font-family:"Source Code Pro","SFMono-Regular",Menlo,Consolas,monospace; font-size:11px!important; }
.bint-empty { padding:52px 32px; display:flex; flex-direction:column; align-items:center; gap:10px; text-align:center; }
.bint-empty h2 { margin:0; font-size:18px; font-weight:500; }
.bint-empty p { color:var(--bint-muted); margin:0; }
.bint-workflow { display: flex; flex-direction: column; gap: 16px; }
.bint-workflow-rule { height: 1px; background: var(--bint-border); }
.bint-workflow .bint-card-desc { max-width: 100%; margin: 5px 0 0; }
.bint-card-notice { margin-top:8px; color:var(--bint-muted); font-size:12px; }
.bint-info-grid { display:grid; grid-template-columns:160px 1fr; gap:10px 16px; align-items:baseline; font-size:13px; }
.bint-info-grid dt { color:var(--bint-light); }
.bint-info-grid dd { margin:0; min-width:0; overflow-wrap:anywhere; }
@media (max-width:1100px) {
  .bint-columns { grid-template-columns:minmax(0,1fr) 210px; gap:24px; }
}
@media (max-width:860px) {
  .bint-columns { grid-template-columns:1fr; }
  .bint-aside { position:static; display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); }
}
@media (max-width:650px) {
  .bint-page { grid-template-columns:1fr; }
  .bint-sidebar { display:none; }
  .bint-breadcrumb-bar { padding:0 16px; }
  .bint-header { padding-left:16px; padding-right:16px; }
  .bint-content { padding:24px 16px 60px; }
  .bint-header h1 { font-size:20px; }
  .bint-aside { grid-template-columns:1fr; }
  .bint-header-actions .bint-tiny-btn:first-child { display:none; }
}
/* Supabase reference: extremely subtle light surfaces and borders. */
.bint-page {
  --bint-bg: #fdfdfd;
  --bint-surface: #ffffff;
  --bint-border: #ebebeb;
  --bint-border-strong: #e7e7e7;
  --bint-border-hover: #e9e9e9;
  --bint-field: #f9f9f9;
  --bint-shadow: 0 1px 2px rgba(0,0,0,.025);
}
.bint-header { padding-top: 28px; }
.bint-header-description { font-size:13px; line-height:20px; }
.bint-tabs { margin-top: 24px; }
.bint-card {
  background: #ffffff;
  border: 1px solid #ebebeb;
  border-radius: 9px;
  box-shadow: 0 1px 2px rgba(0,0,0,.025);
}
.bint-card-footer { border-top-color: #ededed; }
.bint-input-group {
  background: #f9f9f9;
  border: 1px solid #ededed;
  box-shadow: inset 0 1px 0 rgba(255,255,255,.6), 0 1px 1px rgba(0,0,0,.012);
  border-radius: 7px;
}
.bint-input-group:hover { border-color: #e9e9e9; }
.bint-tiny-btn {
  background:#fff;
  border-color:#ebebeb;
  box-shadow:0 1px 1px rgba(0,0,0,.02);
}
.bint-tiny-btn:hover { background:#fafafa; border-color:#e9e9e9; }
.bint-header-actions .bint-tiny-btn { border-color:transparent; box-shadow:none; background:transparent; }
.bint-aside-divider { background:#ebebeb; }
/* First LinkedIn detail section: same hierarchy as Supabase API URL → form card. */
.bint-linked-account .bint-section-header { margin-bottom:18px; }
.bint-connection-box { margin-top:42px; }
.bint-connection-box .bint-card-content { min-height:96px; }
.bint-connection-box .bint-card-footer { min-height:52px; }
/* Bantico Integrations — Supabase light surfaces. Purple brand elements are unchanged. */
/* Reference light-theme tokens: background oklch(.995 0 ...) ≈ #fdfdfd,
   card + elevation ≈ #fff, default border ≈ 8.1% black = #e9e9e9. */

.bint-page.bint-page {
  --bint-bg: #fdfdfd;
  --bint-surface: #ffffff;
  --bint-border: #e9e9e9;
  --bint-border-strong: #dedede;
  --bint-border-hover: #e4e4e4;
  --bint-field: #f9f9f9;
  --bint-hover: #f6f6f6;
  --bint-accent: #f3f3f3;
  --bint-text: #171717;
  --bint-muted: #464646;
  --bint-light: #707070;
  --bint-shadow: 0 1px 2px rgb(0 0 0 / .04);
  color: var(--bint-text);
  background: var(--bint-bg);
}

/* Same near-white canvas across both columns, not white sidebar on gray body. */
.bint-page .bint-main,
.bint-page .bint-breadcrumb-bar,
.bint-page .bint-header,
.bint-page .bint-sidebar,
.bint-page .bint-sidebar-title {
  background: #fdfdfd;
}

/* Barely-there 1px dividers; no thick or dark outlines. */
.bint-page .bint-sidebar { border-right: 1px solid #e9e9e9; }
.bint-page .bint-sidebar-title,
.bint-page .bint-breadcrumb-bar,
.bint-page .bint-header { border-bottom: 1px solid #e9e9e9; }
.bint-page .bint-aside-divider { background: #e9e9e9; }

/* Supabase selected/hover state: a single very pale gray, never stacked focus fills. */
.bint-page .bint-nav-item:hover,
.bint-page .bint-nav-item.is-selected,
.bint-page .bint-nav-item.is-selected:hover {
  background: #f6f6f6;
}
.bint-page .bint-nav-item { color: #464646; }
.bint-page .bint-nav-item:hover,
.bint-page .bint-nav-item.is-selected { color: #171717; }

/* Raised white cards and soft inset input surface. */
.bint-page .bint-card {
  background: #fff;
  border: 1px solid #e9e9e9;
  border-radius: 10px;
  box-shadow: 0 1px 2px rgb(0 0 0 / .04);
}
.bint-page .bint-card-footer { border-top: 1px solid #e9e9e9; }
.bint-page .bint-input-group {
  background: #f9f9f9;
  border: 1px solid #e9e9e9;
  border-radius: 7px;
  box-shadow: none;
}
.bint-page .bint-input-group:hover { border-color: #e4e4e4; }
.bint-page .bint-main-icon,
.bint-page .bint-tag { border-color: #e9e9e9; background: #fff; }
.bint-page .bint-official { border-color: #e9e9e9; background: #fff; }

.bint-page .bint-tiny-btn {
  background: #fff;
  border: 1px solid #e9e9e9;
  box-shadow: 0 1px 1px rgb(0 0 0 / .02);
}
.bint-page .bint-tiny-btn:hover {
  background: #f6f6f6;
  border-color: #e4e4e4;
}
.bint-page .bint-header-actions .bint-tiny-btn {
  background: transparent;
  border-color: transparent;
  box-shadow: none;
}
.bint-page .bint-header-actions .bint-tiny-btn:hover {
  background: #f6f6f6;
  border-color: transparent;
}

/* Keep Bantico's purple for keyboard focus; never replace it with Supabase green. */
.bint-page .bint-tiny-btn:focus-visible,
.bint-page .bint-tab:focus-visible,
.bint-page .bint-nav-item:focus-visible {
  outline: 2px solid rgb(181 165 242 / .55);
  outline-offset: 2px;
}

/* One flat section, like Supabase's INSTALLED list. Neutral icons, no logos. */
.bint-page .bint-nav-item--integration { gap: 9px; }
.bint-page .bint-sidebar-symbol {
  width: 17px;
  height: 17px;
  flex: 0 0 17px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid #e9e9e9;
  border-radius: 3px;
  background: #fff;
  color: #4d4d4d;
}
.bint-page .bint-sidebar-symbol svg { width: 12px; height: 12px; }
.bint-page .bint-nav-item--integration > span:last-child { flex: 1; }

/* Restored connection buttons and actual automation permission controls. */
.bint-control-card .bint-card-content { padding: 16px; }
.bint-control-row { display:flex; align-items:center; justify-content:space-between; gap:18px; padding:14px 16px; }
.bint-control-row + .bint-control-row { border-top:1px solid var(--bint-border); }
.bint-control-row--compact { padding:12px 16px; }
.bint-control-copy { min-width:0; flex:1; }
.bint-control-copy strong { display:block; font-size:13px; font-weight:500; line-height:20px; }
.bint-control-copy small { display:block; font-size:12px; line-height:19px; color:var(--bint-muted); margin-top:2px; }
.bint-control-actions { display:flex; flex-wrap:wrap; align-items:center; justify-content:flex-end; gap:8px; flex-shrink:0; }
.bint-page .bint-connect-btn { background:#ac95ed; color:#181222; border:1px solid #ac95ed; font-weight:500; }
.bint-page .bint-connect-btn:hover { background:#a287e8; border-color:#a287e8; }
.bint-page .bint-disconnect-btn { color:#b42318; background:#fff; border:1px solid var(--bint-border); }
.bint-page .bint-disconnect-btn:hover { background:#fff7f6; border-color:#f4cccc; }
.bint-page .bint-connect-btn:disabled, .bint-page .bint-disconnect-btn:disabled { opacity:.45; cursor:not-allowed; }
.bint-toggle { position:relative; width:36px; height:20px; flex:0 0 36px; padding:0; border:1px solid #d8d8d8; border-radius:999px; background:#e9e9e9; display:inline-flex; align-items:center; transition:background .12s ease; cursor:pointer; }
.bint-toggle span { display:block; width:14px; height:14px; border-radius:50%; margin-left:2px; background:#fff; box-shadow:0 1px 2px rgba(0,0,0,.16); transition:transform .12s ease; }
.bint-toggle[aria-checked="true"] { background:#aa94ec; border-color:#aa94ec; }
.bint-toggle[aria-checked="true"] span { transform:translateX(16px); }
.bint-toggle:disabled { opacity:.45; cursor:not-allowed; }
.bint-toggle:focus-visible { outline:2px solid rgb(181 165 242 / .55); outline-offset:2px; }
.bint-controls-notice { padding:12px 16px; color:var(--bint-muted); font-size:12px; line-height:19px; border-top:1px solid var(--bint-border); }
.bint-controls-error { margin:0 0 18px; padding:10px 12px; border:1px solid #f1c0c0; color:#a12020; background:#fff6f6; border-radius:7px; font-size:12px; line-height:19px; }
.bint-inline-connect { display:flex; justify-content:space-between; align-items:center; gap:12px; }
.bint-settings-subtle { color:var(--bint-muted); font-size:12px; line-height:19px; }
.bint-status-line { display:flex; align-items:center; gap:8px; margin-top:6px; }
@media (max-width:650px) {
  .bint-control-row { align-items:flex-start; }
  .bint-control-actions { max-width:144px; }
}
`;

function BrandImage({ integration, side = false }: { integration: Integration; side?: boolean }) {
  return (
    <span className={side ? "bint-side-icon" : "bint-main-icon"}>
      <img src={integration.logo} alt="" width={128} height={128} />
    </span>
  );
}

function Sidebar({ selected, setTab }: { selected: string; setTab: (tab: Tab) => void }) {
  return (
    <aside className="bint-sidebar">
      <div className="bint-sidebar-title">Integrations</div>
      <nav className="bint-nav" aria-label="Integrations">
        <Link href="/admin/integrations" className="bint-nav-item">
          <LayoutGrid size={13} strokeWidth={1.7} />
          <span>Explore all</span>
        </Link>
        <div className="bint-nav-label">INTEGRATIONS · {INTEGRATIONS.length}</div>
        {INTEGRATIONS.map((integration) => {
          const Icon = SIDEBAR_ICONS[integration.id];
          return (
            <Link key={integration.id} href={`/admin/integrations/${integration.id}`} prefetch
              className={`bint-nav-item bint-nav-item--integration${integration.id === selected ? " is-selected" : ""}`}
              aria-current={integration.id === selected ? "page" : undefined}>
              <span className="bint-sidebar-symbol" aria-hidden="true"><Icon strokeWidth={1.8} /></span>
              <span>{integration.name}</span>
            </Link>
          );
        })}
        <div className="bint-nav-label">RESOURCES</div>
        <button type="button" className="bint-nav-item" onClick={() => setTab("docs")}>
          <BookOpen size={13} strokeWidth={1.7} /><span>Integration docs</span><ArrowUpRight size={10} strokeWidth={1.7} />
        </button>
        <a className="bint-nav-item">
          <SquarePlus size={13} strokeWidth={1.7} /><span>Request a platform</span><ArrowUpRight size={10} strokeWidth={1.7} />
        </a>
      </nav>
    </aside>
  );
}

function StatusText({ state }: { state: ConnectionState }) {
  if (state.kind === "connected") return <span className="bint-badge-ok">Connected</span>;
  if (state.kind === "disconnected") return <span className="bint-badge-neutral">Not connected</span>;
  if (state.kind === "loading") return <span className="bint-subtle">Checking...</span>;
  return <span className="bint-subtle">Unavailable</span>;
}

function PermissionSwitch({ checked, disabled, onClick, label }: {
  checked: boolean;
  disabled?: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button type="button" className="bint-toggle" role="switch" aria-label={label}
      aria-checked={checked} disabled={disabled} onClick={onClick}><span /></button>
  );
}

function ConnectionPanel({ integration, state, busy, refresh, connect, disconnect, linkedInBased, copyId, copied }: {
  integration: Integration;
  state: ConnectionState;
  busy: boolean;
  refresh: () => void;
  connect: () => void;
  disconnect: () => void;
  linkedInBased: boolean;
  copyId: () => void;
  copied: boolean;
}) {
  const linked = linkedInBased && state.kind === "connected";
  const connected = linked && state.kind === "connected" ? state.data : null;
  const checking = state.kind === "loading";
  const display = connected?.name || connected?.username || connected?.accountId || "LinkedIn account";
  const accountName = linkedInBased ? "LinkedIn" : integration.name;
  return (
    <section className="bint-section bint-connection-section">
      <div className="bint-section-header">
        <div>
          <h2>Connect your {integration.name} account</h2>
          <p>{linkedInBased
            ? "Manage the LinkedIn account Bantico uses for outreach."
            : `Account connection and access to ${integration.name} research.`}</p>
        </div>
        {linkedInBased ? <button type="button" className="bint-tiny-btn" onClick={refresh} disabled={busy || checking}>
          <RefreshCw size={13} />Refresh
        </button> : null}
      </div>
      <div className="bint-card bint-control-card">
        <div className="bint-control-row">
          <div className="bint-control-copy">
            <strong>{linked ? display : `${accountName} account`}</strong>
            <small>{linkedInBased
              ? linked ? "Connected to this customer base" : checking ? "Checking account..." : state.kind === "unavailable" ? "Could not check the account connection" : "No account connected"
              : "Account connection is not configured in the current backend"}</small>
            {linked ? <div className="bint-status-line"><StatusText state={state} /></div> : null}
          </div>
          <div className="bint-control-actions">
            {linked ? (
              <button type="button" className="bint-tiny-btn bint-disconnect-btn" onClick={disconnect} disabled={busy || checking}>
                {busy ? "Working..." : "Disconnect"}
              </button>
            ) : (
              <button type="button" className="bint-tiny-btn bint-connect-btn" onClick={connect}
                disabled={!linkedInBased || busy || checking} title={!linkedInBased ? "A provider connection endpoint is required" : undefined}>
                {busy ? "Connecting..." : `Connect ${accountName}`}
              </button>
            )}
          </div>
        </div>
        {linkedInBased && connected?.accountId ? (
          <div className="bint-control-row bint-control-row--compact">
            <div className="bint-control-copy">
              <strong>Account ID</strong><small className="bint-mono">{connected.accountId}</small>
            </div>
            <button type="button" className="bint-tiny-btn" onClick={copyId}>
              {copied ? <Check size={13} /> : <Copy size={13} />}{copied ? "Copied" : "Copy"}
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function AutomationSettings({ integration, linkedInBased, connected, masterEnabled, permissions, saving, loaded, hasSettingsDoc, onMaster, onPermission }: {
  integration: Integration;
  linkedInBased: boolean;
  connected: boolean;
  masterEnabled: boolean;
  permissions: Record<string, boolean>;
  saving: boolean;
  loaded: boolean;
  hasSettingsDoc: boolean;
  onMaster: () => void;
  onPermission: (id: string) => void;
}) {
  const canToggle = linkedInBased && connected && hasSettingsDoc && loaded && !saving;
  return (
    <section className="bint-section">
      <div className="bint-section-header"><div>
        <h2>{linkedInBased ? "LinkedIn automation" : `${integration.name} permissions`}</h2>
        <p>{linkedInBased ? "Choose what Bantico can do with your connected LinkedIn account." : `Manage access to ${integration.name} when an account connection is available.`}</p>
      </div></div>
      <div className="bint-card bint-control-card">
        <div className="bint-control-row">
          <div className="bint-control-copy">
            <strong>Enable {linkedInBased ? "LinkedIn" : integration.name}</strong>
            <small>{linkedInBased ? "Master switch for LinkedIn outreach automation." : "Available after this provider's account connection is configured."}</small>
          </div>
          <PermissionSwitch checked={canToggle ? masterEnabled : linkedInBased && connected && masterEnabled}
            disabled={!canToggle} onClick={onMaster} label={`Enable ${linkedInBased ? "LinkedIn" : integration.name}`} />
        </div>
        {linkedInBased ? LINKEDIN_PERMISSIONS.map((permission) => (
          <div key={permission.id} className="bint-control-row">
            <div className="bint-control-copy"><strong>{permission.title}</strong><small>{permission.description}</small></div>
            <PermissionSwitch checked={connected && permissions[permission.id] === true}
              disabled={!canToggle} onClick={() => onPermission(permission.id)} label={permission.title}/>
          </div>
        )) : null}
        {linkedInBased && connected && loaded && !hasSettingsDoc ? (
          <div className="bint-controls-notice">The existing LinkedIn settings document could not be found. Switches are disabled to avoid saving changes that Bantico cannot use.</div>
        ) : null}
      </div>
    </section>
  );
}

// ── Clay connection (both directions). Backend: getClayConnection,
// saveClayConnection, clayInboundWebhook, pushFoundLeadToClay.
// Layout follows the Supabase integration settings page (Data API). ─────────
type ClayConnection = {
  inboundUrl: string; key: string; agentId: string; clayWebhookUrl: string;
  stats: { received?: number; created?: number; updated?: number; skipped?: number };
  lastReceivedAtMs: number | null; lastError: string; lastPushError: string;
  apiKeyLast4?: string; lastImportError?: string;
  apiTables?: Array<{ id: string; lastImportedAtMs: number; rows: number; created: number; updated: number; skipped: number }>;
};

const CLAY_BODY_TEMPLATE = `{
  "linkedin_url": "/LinkedIn Profile",
  "email": "/Work Email",
  "first_name": "/First Name",
  "last_name": "/Last Name",
  "company": "/Company Name",
  "title": "/Job Title",
  "bantico_lead_id": "/bantico_lead_id",
  "research": {
    "recent_news": "/Recent News",
    "funding": "/Funding"
  }
}`;

const CLAY_STYLE = `
.bclay { display:flex; flex-direction:column; }
.bclay-section { display:flex; flex-direction:column; gap:24px; padding-top:48px; }
.bclay-section:first-child { padding-top:0; }
.bclay-meta { display:flex; align-items:center; justify-content:space-between; gap:16px; }
.bclay-meta h2 { margin:0; font-size:18px; line-height:25px; font-weight:500; color:#171717; }
.bclay-meta p { margin:4px 0 0; font-size:14px; line-height:20px; color:#707070; }
.bclay-aside { display:flex; align-items:center; gap:8px; flex-shrink:0; }
.bclay-input { display:flex; align-items:center; height:34px; border:1px solid #dfdfdf; border-radius:6px; background:#fafafa; transition:border-color .2s; }
.bclay-input:hover { border-color:#cfcfcf; }
.bclay-input:focus-within { border-color:#cfcfcf; box-shadow:0 0 0 2px #fff, 0 0 0 4px rgb(181 165 242 / .45); }
.bclay-input input, .bclay-input select { flex:1; min-width:0; height:100%; padding:0 12px; border:0; outline:0; background:transparent; font-size:14px; color:#171717; }
.bclay-input input[readonly] { color:#525252; }
.bclay-mono { font-family:"Source Code Pro","SFMono-Regular",Menlo,Consolas,monospace; font-size:13px!important; }
.bclay-addon { display:flex; align-items:center; gap:4px; padding-right:4px; }
.bclay-btn { display:inline-flex; align-items:center; justify-content:center; gap:4px; height:26px; padding:0 10px; border:0; border-radius:6px;
  background:#fff; color:#171717; font-size:12px; font-weight:500; cursor:pointer; white-space:nowrap;
  box-shadow:0 1px 2px rgb(0 0 0 / .05), inset 0 0 0 1px rgb(0 0 0 / .1); transition:background-color .2s, transform .2s; }
.bclay-btn:hover { background:#f6f6f6; }
.bclay-btn:active { transform:scale(.97); }
.bclay-btn:disabled { opacity:.5; cursor:not-allowed; transform:none; }
.bclay-btn svg { width:14px; height:14px; color:#8f8f8f; }
.bclay-input .bclay-btn { height:24px; padding:0 8px; }
.bclay-btn-primary { background:#b5a5f2; color:#1c1c1f; box-shadow:0 1px 2px rgb(0 0 0 / .06), inset 0 0 0 1px rgb(0 0 0 / .06); }
.bclay-btn-primary:hover { background:#a998ee; }
.bclay-card { overflow:hidden; background:#fff; border:1px solid #e9e9e9; border-radius:8px; box-shadow:0 1px 2px rgb(0 0 0 / .04); }
.bclay-row { display:flex; justify-content:space-between; gap:24px; padding:16px 24px; border-bottom:1px solid #ededed; }
.bclay-row:last-child { border-bottom:0; }
.bclay-row--stack { display:block; }
.bclay-label { font-size:14px; line-height:20px; color:#171717; }
.bclay-help { margin-top:2px; font-size:14px; line-height:20px; color:#8f8f8f; }
.bclay-copy { min-width:0; flex:1; }
.bclay-control { width:40%; flex-shrink:0; display:flex; flex-direction:column; justify-content:center; }
.bclay-steps { margin:8px 0 0; padding-left:18px; font-size:14px; line-height:24px; color:#525252; }
.bclay-steps b { font-weight:500; color:#171717; }
.bclay-code { margin:12px 0 0; padding:12px 14px; background:#fafafa; border:1px solid #ededed; border-radius:6px; overflow-x:auto; line-height:19px; color:#404040; }
.bclay-footer { display:flex; align-items:center; justify-content:flex-end; gap:8px; padding:16px 24px; }
.bclay-footer small { margin-right:auto; font-size:13px; color:#8f8f8f; }
.bclay-pill { display:inline-flex; align-items:center; padding:3px 6px; border-radius:999px; font-size:9px; line-height:1; font-weight:500; letter-spacing:.07em; text-transform:uppercase; border:1px solid #e0e0e0; background:#fafafa; color:#707070; }
.bclay-pill--ok { border-color:#bfe6cf; background:#effaf3; color:#16794c; }
.bclay-error { padding:10px 14px; border:1px solid #f3c7c3; background:#fff7f6; color:#b42318; border-radius:6px; font-size:13px; margin-bottom:24px; }
.bclay-stat { font-size:24px; line-height:30px; font-weight:400; color:#171717; font-variant-numeric:tabular-nums; }
.bclay-stats { display:grid; grid-template-columns:repeat(4, minmax(0,1fr)); }
.bclay-stats > div { padding:16px 24px; border-right:1px solid #ededed; }
.bclay-stats > div:last-child { border-right:0; }
.bclay-statlabel { font-family:"Source Code Pro","SFMono-Regular",Menlo,monospace; font-size:11px; text-transform:uppercase; letter-spacing:.04em; color:#8f8f8f; }
._loading_kho0l_1 path { stroke-dasharray:30 220; animation:1.15s cubic-bezier(.39,.29,.5,.59) infinite both _dash_kho0l_1; }
@keyframes _dash_kho0l_1 { 0% { stroke-dashoffset:52px; } to { stroke-dashoffset:280px; } }
@media (max-width:700px) { .bclay-row { display:block; } .bclay-control { width:100%; margin-top:10px; } .bclay-stats { grid-template-columns:repeat(2, minmax(0,1fr)); } }
`;

function ClayLoading() {
  return (
    <svg className="_loading_kho0l_1" width="16" height="16" viewBox="0 0 100 100" fill="none" aria-label="Loading">
      <path d="M50 10 A40 40 0 1 1 49.9 10" stroke="#8f8f8f" strokeWidth="8" strokeLinecap="round" />
    </svg>
  );
}

function ClayInputCopy({ value, secret = false, label }: { value: string; secret?: boolean; label: string }) {
  const [shown, setShown] = useState(!secret);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { setCopied(false); }
  };
  return (
    <div className="bclay-input">
      <input readOnly className="bclay-mono" aria-label={label}
        value={shown ? value : "•".repeat(Math.min(40, value.length))} />
      <div className="bclay-addon">
        {secret ? <button type="button" className="bclay-btn" onClick={() => setShown((s) => !s)}>{shown ? "Hide" : "Reveal"}</button> : null}
        <button type="button" className="bclay-btn" onClick={() => void copy()} disabled={!value}>
          {copied ? <Check /> : <Copy />}{copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

function ClayPanel({ organisationId, workspaceId, ready }: { organisationId: string; workspaceId: string; ready: boolean }) {
  const [data, setData] = useState<ClayConnection | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [templateCopied, setTemplateCopied] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [importing, setImporting] = useState("");
  const [importError, setImportError] = useState("");

  const load = useCallback(async (rotateKey = false) => {
    if (!ready || !organisationId || !workspaceId) return;
    setLoading(true);
    setError("");
    try {
      const fn = httpsCallable<{ organisationId: string; workspaceId: string; rotateKey?: boolean }, ClayConnection>(functions, "getClayConnection");
      const res = await fn({ organisationId, workspaceId, rotateKey });
      setData(res.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load the Clay connection.");
    } finally {
      setLoading(false);
    }
  }, [ready, organisationId, workspaceId]);

  useEffect(() => { void load(); }, [load]);

  const rotate = async () => {
    if (!window.confirm("Create a new key? Clay columns using the old key stop working until you paste the new one.")) return;
    await load(true);
  };

  const saveApiKey = async () => {
    setImporting("key"); setImportError("");
    try {
      await httpsCallable<{ organisationId: string; workspaceId: string; apiKey: string }, { success: boolean }>(functions, "saveClayApiKey")({ organisationId, workspaceId, apiKey: apiKeyInput.trim() });
      setApiKeyInput("");
      await load();
    } catch (e) { setImportError(e instanceof Error ? e.message : "Couldn't save the key."); }
    finally { setImporting(""); }
  };
  const removeApiKey = async () => {
    if (!window.confirm("Remove the saved Clay API key?")) return;
    try {
      await httpsCallable<{ organisationId: string; workspaceId: string }, { success: boolean }>(functions, "removeClayApiKey")({ organisationId, workspaceId });
      await load();
    } catch (e) { setImportError(e instanceof Error ? e.message : "Couldn't remove the key."); }
  };
  const hasApiKey = Boolean(data?.apiKeyLast4);

  const stats = data?.stats || {};
  const receiving = Boolean(data?.lastReceivedAtMs);
  return (
    <div className="bclay">
      <style>{CLAY_STYLE}</style>
      {error ? <div className="bclay-error" role="alert">{error}</div> : null}

      <section className="bclay-section">
        <div className="bclay-meta">
          <div><h2>Clay API key</h2><p>Lets each order import its own Clay table (Edit → Clay) and check it for new rows every 6 hours. Clay offers table reads on its Enterprise plan.</p></div>
          <div className="bclay-aside">
            {hasApiKey ? <span className="bclay-pill bclay-pill--ok">Saved ••{data?.apiKeyLast4}</span> : <span className="bclay-pill">Not added</span>}
          </div>
        </div>
        <div className="bclay-card">
          <div className="bclay-row">
            <div className="bclay-copy">
              <div className="bclay-label">API key</div>
              <div className="bclay-help">In Clay: Settings → API keys → create one. Saved privately, only used to read your tables.</div>
            </div>
            <div className="bclay-control">
              <div className="bclay-input">
                <input type="password" className="bclay-mono" value={apiKeyInput} onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder={hasApiKey ? "Paste a new key to replace it" : "Paste your Clay API key"} aria-label="Clay API key" autoComplete="off" />
                {hasApiKey ? <div className="bclay-addon"><button type="button" className="bclay-btn" onClick={() => void removeApiKey()}>Remove</button></div> : null}
              </div>
            </div>
          </div>
          {importError || data?.lastImportError ? (
            <div className="bclay-row"><div className="bclay-help" style={{ color: "#b42318" }}>{importError || data?.lastImportError}</div></div>
          ) : null}
          <div className="bclay-footer">
            <button type="button" className="bclay-btn bclay-btn-primary" onClick={() => void saveApiKey()} disabled={importing === "key" || !apiKeyInput.trim()}>
              {importing === "key" ? <ClayLoading /> : null}Save key
            </button>
          </div>
        </div>
      </section>

      <section className="bclay-section">
        <div className="bclay-meta">
          <div><h2>Send from Clay</h2><p>Works on every Clay plan. Each order has its own endpoint under Edit → Clay; they all use this key.</p></div>
        </div>
      </section>

      <section className="bclay-section">
        <div className="bclay-meta">
          <div><h2>Key</h2><p>Send it as <span className="bclay-mono">Authorization: Bearer</span> + key. Keep it private.</p></div>
          <div className="bclay-aside">
            <button type="button" className="bclay-btn" onClick={() => void rotate()} disabled={loading}><RefreshCw />New key</button>
          </div>
        </div>
        <ClayInputCopy label="Key" value={data?.key || ""} secret />
      </section>

      <section className="bclay-section">
        <div className="bclay-meta">
          <div><h2>Set it up in Clay</h2><p>One HTTP API column per table. Nobody is contacted before you review them.</p></div>
        </div>
        <div className="bclay-card">
          <div className="bclay-row bclay-row--stack">
            <ol className="bclay-steps">
              <li>In your Clay table, click <b>Add column</b> → <b>HTTP API</b>.</li>
              <li>Method <b>POST</b>, endpoint: copy it from the order (Edit → Clay). Each order has its own.</li>
              <li>Header <span className="bclay-mono">Authorization</span> = <span className="bclay-mono">Bearer</span> + your key.</li>
              <li>Paste the body and type <b>/</b> in each value to pick a Clay column. Remove lines you don&rsquo;t have.</li>
              <li><b>Save and run.</b> Each row needs a LinkedIn URL or an email.</li>
            </ol>
          </div>
          <div className="bclay-row bclay-row--stack">
            <div className="bclay-meta">
              <div className="bclay-label">Body</div>
              <button type="button" className="bclay-btn" onClick={() => {
                void navigator.clipboard.writeText(CLAY_BODY_TEMPLATE).then(() => { setTemplateCopied(true); setTimeout(() => setTemplateCopied(false), 1500); }).catch(() => {});
              }}>{templateCopied ? <Check /> : <Copy />}{templateCopied ? "Copied" : "Copy"}</button>
            </div>
            <pre className="bclay-code bclay-mono">{CLAY_BODY_TEMPLATE}</pre>
            <div className="bclay-help">Anything under <span className="bclay-mono">research</span> (news, funding, tech stack…) is used when we check if someone fits.</div>
          </div>
        </div>
      </section>

      <section className="bclay-section">
        <div className="bclay-meta">
          <div><h2>Activity</h2><p>{receiving ? `Last row ${new Date(data!.lastReceivedAtMs!).toLocaleString()}` : "Nothing received yet."}</p></div>
          <div className="bclay-aside">
            <button type="button" className="bclay-btn" onClick={() => void load()} disabled={loading}>{loading ? <ClayLoading /> : <RefreshCw />}Refresh</button>
          </div>
        </div>
        <div className="bclay-card">
          <div className="bclay-stats">
            <div><div className="bclay-statlabel">Received</div><div className="bclay-stat">{Number(stats.received || 0)}</div></div>
            <div><div className="bclay-statlabel">New people</div><div className="bclay-stat">{Number(stats.created || 0)}</div></div>
            <div><div className="bclay-statlabel">Updated</div><div className="bclay-stat">{Number(stats.updated || 0)}</div></div>
            <div><div className="bclay-statlabel">Skipped</div><div className="bclay-stat">{Number(stats.skipped || 0)}</div></div>
          </div>
          {data?.lastPushError ? (
            <div className="bclay-row"><div className="bclay-help">Sending to Clay failed: {data.lastPushError}. Check the Clay webhook URL.</div></div>
          ) : null}
        </div>
      </section>
    </div>
  );
}

// ── Lusha: API key + login email. Lists are imported from each order (Import leads → From Lusha). ──
type LushaConnection = { connected: boolean; keyLast4: string; ownerEmail: string; lastError: string;
  imports: Array<{ tableId: string; tableName?: string; atMs: number; rows: number; created: number; updated: number; creditsCharged: number }> };

function LushaPanel({ organisationId, workspaceId, ready }: { organisationId: string; workspaceId: string; ready: boolean }) {
  const [data, setData] = useState<LushaConnection | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const load = useCallback(async () => {
    if (!ready || !organisationId || !workspaceId) return;
    try {
      const r = await httpsCallable<{ organisationId: string; workspaceId: string }, LushaConnection>(functions, "getLushaConnection")({ organisationId, workspaceId });
      setData(r.data); setEmail((e) => e || r.data.ownerEmail || "");
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn't load Lusha."); }
  }, [ready, organisationId, workspaceId]);
  useEffect(() => { void load(); }, [load]);
  const save = async () => {
    setBusy("save"); setError(""); setNote("");
    try {
      const r = await httpsCallable<{ organisationId: string; workspaceId: string; apiKey: string; ownerEmail: string }, { tables: number }>(functions, "saveLushaConnection")(
        { organisationId, workspaceId, apiKey: apiKey.trim(), ownerEmail: email.trim() });
      setApiKey(""); setNote(`Connected. ${r.data.tables} list${r.data.tables === 1 ? "" : "s"} found in Lusha.`);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn't connect Lusha."); }
    finally { setBusy(""); }
  };
  const remove = async () => {
    if (!window.confirm("Disconnect Lusha? Imported people stay in Bantico.")) return;
    setBusy("remove");
    try { await httpsCallable(functions, "removeLushaConnection")({ organisationId, workspaceId }); setNote(""); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Couldn't disconnect."); }
    finally { setBusy(""); }
  };
  const connected = data?.connected === true;
  return (
    <div className="bclay">
      <style>{CLAY_STYLE}</style>
      {error ? <div className="bclay-error" role="alert">{error}</div> : null}
      <section className="bclay-section">
        <div className="bclay-meta">
          <div><h2>Connect Lusha</h2><p>Bring your saved Lusha lists into an order: Import leads → From Lusha. No CSV download.</p></div>
          <div className="bclay-aside"><span className={`bclay-pill${connected ? " bclay-pill--ok" : ""}`}>{connected ? `Connected ••${data?.keyLast4}` : "Not connected"}</span></div>
        </div>
        <div className="bclay-card">
          <div className="bclay-row">
            <div className="bclay-copy">
              <div className="bclay-label">Lusha API key</div>
              <div className="bclay-help">In Lusha: Settings → API. Saved privately, only used to read your lists.</div>
            </div>
            <div className="bclay-control">
              <div className="bclay-input">
                <input type="password" className="bclay-mono" value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="off"
                  placeholder={connected ? "Saved. Paste a new key to replace it" : "Paste your Lusha API key"} aria-label="Lusha API key" />
              </div>
            </div>
          </div>
          <div className="bclay-row">
            <div className="bclay-copy">
              <div className="bclay-label">Lusha login email</div>
              <div className="bclay-help">Lusha shows lists that belong to this user (plus lists shared with your team).</div>
            </div>
            <div className="bclay-control">
              <div className="bclay-input">
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" aria-label="Lusha login email" />
              </div>
            </div>
          </div>
          <div className="bclay-footer">
            {note ? <small>{note}</small> : null}
            {connected ? <button type="button" className="bclay-btn" onClick={() => void remove()} disabled={Boolean(busy)}>Disconnect</button> : null}
            <button type="button" className="bclay-btn bclay-btn-primary" onClick={() => void save()}
              disabled={Boolean(busy) || !email.trim() || (!connected && !apiKey.trim())}>
              {busy === "save" ? <ClayLoading /> : null}{connected ? "Save" : "Connect"}
            </button>
          </div>
        </div>
      </section>
      <section className="bclay-section">
        <div className="bclay-meta"><div><h2>Imports</h2><p>Lusha charges credits per person read from a list. Re-importing the same people costs credits again.</p></div></div>
        <div className="bclay-card">
          {data?.imports?.length ? data.imports.map((i) => (
            <div key={`${i.tableId}-${i.atMs}`} className="bclay-row">
              <div className="bclay-copy">
                <div className="bclay-label">{i.tableName || i.tableId}</div>
                <div className="bclay-help">{new Date(i.atMs).toLocaleString()} · {i.rows} read · {i.created} new · {i.updated} updated · {i.creditsCharged} credits</div>
              </div>
            </div>
          )) : <div className="bclay-row"><div className="bclay-help">No lists imported yet.</div></div>}
        </div>
      </section>
    </div>
  );
}

// ── Apollo: API key only. Lists are imported from each order (Import leads → From Apollo). ──
type ApolloConnection = { connected: boolean; keyLast4: string; lastError: string;
  imports: Array<{ listId: string; listName?: string; atMs: number; rows: number; created: number; updated: number }> };

function ApolloPanel({ organisationId, workspaceId, ready }: { organisationId: string; workspaceId: string; ready: boolean }) {
  const [data, setData] = useState<ApolloConnection | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const load = useCallback(async () => {
    if (!ready || !organisationId || !workspaceId) return;
    try {
      const r = await httpsCallable<{ organisationId: string; workspaceId: string }, ApolloConnection>(functions, "getApolloConnection")({ organisationId, workspaceId });
      setData(r.data);
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn't load Apollo."); }
  }, [ready, organisationId, workspaceId]);
  useEffect(() => { void load(); }, [load]);
  const save = async () => {
    setBusy("save"); setError(""); setNote("");
    try {
      const r = await httpsCallable<{ organisationId: string; workspaceId: string; apiKey: string }, { lists: number }>(functions, "saveApolloConnection")(
        { organisationId, workspaceId, apiKey: apiKey.trim() });
      setApiKey(""); setNote(`Connected. ${r.data.lists} list${r.data.lists === 1 ? "" : "s"} found in Apollo.`);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn't connect Apollo."); }
    finally { setBusy(""); }
  };
  const remove = async () => {
    if (!window.confirm("Disconnect Apollo? Imported people stay in Bantico.")) return;
    setBusy("remove");
    try { await httpsCallable(functions, "removeApolloConnection")({ organisationId, workspaceId }); setNote(""); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Couldn't disconnect."); }
    finally { setBusy(""); }
  };
  const connected = data?.connected === true;
  return (
    <div className="bclay">
      <style>{CLAY_STYLE}</style>
      {error ? <div className="bclay-error" role="alert">{error}</div> : null}
      <section className="bclay-section">
        <div className="bclay-meta">
          <div><h2>Connect Apollo</h2><p>Bring your saved Apollo lists into an order: Import leads → From Apollo. No CSV download, no Apollo credits.</p></div>
          <div className="bclay-aside"><span className={`bclay-pill${connected ? " bclay-pill--ok" : ""}`}>{connected ? `Connected ••${data?.keyLast4}` : "Not connected"}</span></div>
        </div>
        <div className="bclay-card">
          <div className="bclay-row">
            <div className="bclay-copy">
              <div className="bclay-label">Apollo API key</div>
              <div className="bclay-help">In Apollo: Settings → Integrations → API → create a key. A master key works; otherwise allow lists (labels) and contact search.</div>
            </div>
            <div className="bclay-control">
              <div className="bclay-input">
                <input type="password" className="bclay-mono" value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="off"
                  placeholder={connected ? "Saved. Paste a new key to replace it" : "Paste your Apollo API key"} aria-label="Apollo API key" />
              </div>
            </div>
          </div>
          <div className="bclay-footer">
            {note ? <small>{note}</small> : null}
            {connected ? <button type="button" className="bclay-btn" onClick={() => void remove()} disabled={Boolean(busy)}>Disconnect</button> : null}
            <button type="button" className="bclay-btn bclay-btn-primary" onClick={() => void save()} disabled={Boolean(busy) || !apiKey.trim()}>
              {busy === "save" ? <ClayLoading /> : null}{connected ? "Replace key" : "Connect"}
            </button>
          </div>
        </div>
      </section>
      <section className="bclay-section">
        <div className="bclay-meta"><div><h2>Imports</h2><p>Only contacts saved in your Apollo account are imported, not Apollo&rsquo;s whole database.</p></div></div>
        <div className="bclay-card">
          {data?.imports?.length ? data.imports.map((i) => (
            <div key={`${i.listId}-${i.atMs}`} className="bclay-row">
              <div className="bclay-copy">
                <div className="bclay-label">{i.listName || i.listId}</div>
                <div className="bclay-help">{new Date(i.atMs).toLocaleString()} · {i.rows} read · {i.created} new · {i.updated} updated</div>
              </div>
            </div>
          )) : <div className="bclay-row"><div className="bclay-help">No lists imported yet.</div></div>}
        </div>
      </section>
    </div>
  );
}

export default function IntegrationDetailPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const integration = INTEGRATIONS.find((item) => item.id === id);
  const [tab, setTab] = useState<Tab>("overview");
  const { user, organisationId, workspaceId, loading: workspaceLoading } = useWorkspace();
  const userId = user?.uid;
  const linkedInBased = usesLinkedInAccount(id);
  const [connection, setConnection] = useState<ConnectionState>({ kind: "loading" });
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState("");
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [masterEnabled, setMasterEnabled] = useState(false);
  const [permissions, setPermissions] = useState<Record<string, boolean>>({});
  const settingsDocRef = useRef<DocumentReference | null>(null);
  const [hasSettingsDoc, setHasSettingsDoc] = useState(false);

  const refreshConnection = useCallback(async () => {
    if (!userId || !organisationId || !workspaceId || workspaceLoading) {
      setConnection({ kind: "unavailable" });
      return;
    }
    setConnection({ kind: "loading" });
    try {
      const fn = httpsCallable<
        { organisationId: string; workspaceId: string }, LinkedInConnection
      >(functions, "getLinkedInAccountConnection");
      const response = await fn({ organisationId, workspaceId });
      setConnection(response.data.connected === true
        ? { kind: "connected", data: response.data }
        : { kind: "disconnected" });
    } catch {
      setConnection({ kind: "unavailable" });
    }
  }, [userId, organisationId, workspaceId, workspaceLoading]);

  useEffect(() => {
    if (!linkedInBased || workspaceLoading) return;
    void refreshConnection();
  }, [linkedInBased, workspaceLoading, refreshConnection]);
  useEffect(() => { setTab("overview"); setCopied(false); setActionError(""); }, [id]);

  // Read the same existing Firestore document that Bantico's automation backend
  // uses. Switches are never persisted on the component's initial render.
  useEffect(() => {
    let cancelled = false;
    settingsDocRef.current = null;
    setHasSettingsDoc(false);
    setSettingsLoaded(false);
    setMasterEnabled(false);
    setPermissions({});
    if (!linkedInBased || connection.kind !== "connected" || !organisationId || !workspaceId) {
      setSettingsLoaded(true);
      return () => { cancelled = true; };
    }
    const load = async () => {
      try {
        const result = await findLinkedInSettingsDoc(organisationId, workspaceId);
        if (cancelled) return;
        settingsDocRef.current = result?.ref || null;
        setHasSettingsDoc(!!result);
        const data = result?.data;
        setMasterEnabled(data?.automationEnabled === true);
        setPermissions(data?.automationCapabilities && typeof data.automationCapabilities === "object"
          ? data.automationCapabilities as Record<string, boolean> : {});
      } catch {
        if (!cancelled) setActionError("Couldn't load the LinkedIn automation settings.");
      } finally {
        if (!cancelled) setSettingsLoaded(true);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [linkedInBased, connection.kind, organisationId, workspaceId]);

  const connectAccount = async () => {
    if (!linkedInBased || busy || !organisationId || !workspaceId || !userId || !auth.currentUser) return;
    setBusy(true);
    setActionError("");
    try {
      const start = httpsCallable<
        { organisationId: string; workspaceId: string; returnUrl: string },
        ConnectionStartResponse
      >(functions, "connectLinkedInAccount");
      const returnUrl = new URL(window.location.href);
      returnUrl.search = "";
      returnUrl.hash = "";
      const response = await start({ organisationId, workspaceId, returnUrl: returnUrl.toString() });
      const authUrl = response.data.authUrl?.trim();
      if (!authUrl) throw new Error("LinkedIn didn't return an authorization URL.");
      window.location.assign(authUrl);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Couldn't connect LinkedIn.");
      setBusy(false);
    }
  };

  const disconnectAccount = async () => {
    if (!linkedInBased || busy || !organisationId || !workspaceId || connection.kind !== "connected") return;
    if (!window.confirm("Disconnect LinkedIn from Bantico? This also affects LinkedIn outreach.")) return;
    setBusy(true);
    setActionError("");
    try {
      const disconnect = httpsCallable<
        { organisationId: string; workspaceId: string }, ConnectionDisconnectResponse
      >(functions, "disconnectLinkedInAccount");
      const response = await disconnect({ organisationId, workspaceId });
      if (response.data.success === false || response.data.connected === true)
        throw new Error("LinkedIn didn't confirm the disconnect.");
      setConnection({ kind: "disconnected" });
      settingsDocRef.current = null;
      setHasSettingsDoc(false);
      setMasterEnabled(false);
      setPermissions({});
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Couldn't disconnect LinkedIn.");
    } finally {
      setBusy(false);
    }
  };

  const saveAutomation = async (enabled: boolean, nextPermissions: Record<string, boolean>) => {
    if (saving || busy || connection.kind !== "connected" || !settingsLoaded || !settingsDocRef.current) return;
    setSaving(true);
    setActionError("");
    try {
      await setDoc(settingsDocRef.current, {
        automationEnabled: enabled,
        automationCapabilities: nextPermissions,
        automationUpdatedAt: serverTimestamp(),
        automationUpdatedBy: auth.currentUser?.uid || null,
      }, { merge: true });
      setMasterEnabled(enabled);
      setPermissions(nextPermissions);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Couldn't save automation settings.");
    } finally {
      setSaving(false);
    }
  };

  const toggleMaster = () => { void saveAutomation(!masterEnabled, permissions); };
  const togglePermission = (permissionId: string) => {
    const updated = { ...permissions, [permissionId]: !permissions[permissionId] };
    void saveAutomation(updated[permissionId] ? true : masterEnabled, updated);
  };

  if (!integration) {
    return (
      <div className="bint-page">
        <style>{STYLE}</style>
        <Sidebar selected={id} setTab={setTab} />
        <main className="bint-main">
          <div className="bint-breadcrumb-bar"><div className="bint-crumbs"><Link href="/admin/integrations">Integrations</Link><ChevronRight size={14} /><strong>Integration</strong></div></div>
          <div className="bint-empty"><h2>Integration not found</h2><p>This integration isn't in the catalog.</p><Link className="bint-tiny-btn" href="/admin/integrations">Explore integrations</Link></div>
        </main>
      </div>
    );
  }

  const copyAccountId = async () => {
    if (connection.kind !== "connected" || !connection.data.accountId) return;
    try {
      await navigator.clipboard.writeText(connection.data.accountId);
      setCopied(true);
    } catch { setCopied(false); }
  };

  return (
    <div className="bint-page">
      <style>{STYLE}</style>
      <Sidebar selected={id} setTab={setTab} />
      <main className="bint-main">
        <div className="bint-breadcrumb-bar">
          <div className="bint-crumbs"><Link href="/admin/integrations">Integrations</Link><ChevronRight size={14} /><strong>{integration.name}</strong></div>
          <div className="bint-header-actions">
            <button className="bint-tiny-btn" type="button" onClick={() => setTab("docs")}><BookOpen size={13} />Docs<ArrowUpRight size={12} /></button>
            {linkedInBased && connection.kind !== "loading" && connection.kind !== "unavailable"
              ? <StatusText state={connection} /> : null}
            {linkedInBased ? (
              <button type="button" className={`bint-tiny-btn ${connection.kind === "connected" ? "bint-disconnect-btn" : "bint-connect-btn"}`}
                onClick={() => void (connection.kind === "connected" ? disconnectAccount() : connectAccount())}
                disabled={busy || connection.kind === "loading" || !userId || !organisationId || !workspaceId}>
                {connection.kind === "connected" ? "Disconnect" : "Connect LinkedIn"}
              </button>
            ) : null}
          </div>
        </div>

        <header className="bint-header">
          <div className="bint-header-title-row">
            <BrandImage integration={integration} />
            <div>
              <div className="bint-header-title"><h1>{integration.name}</h1><span className="bint-official">Official</span></div>
              <p className="bint-header-description">{integration.description}</p>
            </div>
          </div>
          <nav className="bint-tabs" aria-label="Integration details">
            {(["overview", "settings", "docs"] as Tab[]).map((option) => (
              <button key={option} type="button" className={`bint-tab${tab === option ? " is-active" : ""}`}
                aria-current={tab === option ? "page" : undefined} onClick={() => setTab(option)}>
                {option === "overview" ? "Overview" : option === "settings" ? "Settings" : "Docs"}
              </button>
            ))}
          </nav>
        </header>

        <div className="bint-content">
          <div className="bint-columns">
            <div className="bint-body">
              {tab === "overview" ? (
                <>
                  {id === "clay" ? (
                    <ClayPanel organisationId={organisationId || ""} workspaceId={workspaceId || ""}
                      ready={!workspaceLoading && Boolean(userId)} />
                  ) : id === "lusha" ? (
                    <LushaPanel organisationId={organisationId || ""} workspaceId={workspaceId || ""}
                      ready={!workspaceLoading && Boolean(userId)} />
                  ) : id === "apollo" ? (
                    <ApolloPanel organisationId={organisationId || ""} workspaceId={workspaceId || ""}
                      ready={!workspaceLoading && Boolean(userId)} />
                  ) : (
                    <>
                      {actionError ? <div className="bint-controls-error" role="alert">{actionError}</div> : null}
                      <ConnectionPanel integration={integration} state={connection} busy={busy}
                        refresh={() => void refreshConnection()} connect={() => void connectAccount()}
                        disconnect={() => void disconnectAccount()} linkedInBased={linkedInBased}
                        copyId={() => void copyAccountId()} copied={copied} />
                      <AutomationSettings integration={integration} linkedInBased={linkedInBased}
                        connected={connection.kind === "connected"} masterEnabled={masterEnabled}
                        permissions={permissions} saving={saving} loaded={settingsLoaded}
                        hasSettingsDoc={hasSettingsDoc} onMaster={toggleMaster} onPermission={togglePermission} />
                    </>
                  )}
                  <p className="bint-intro" style={{ marginTop: 28, marginBottom: 0 }}>{integration.overview}</p>
                  <section className="bint-section">
                    <div className="bint-section-header"><div><h2>Capabilities</h2><p>{integration.name} in the Bantico workflow</p></div></div>
                    <div className="bint-card"><div className="bint-card-content"><div className="bint-tags">
                      {integration.capabilities.map((capability) => <span key={capability} className="bint-tag">{capability}</span>)}
                    </div></div></div>
                  </section>
                  <section className="bint-section">
                    <div className="bint-section-header">
                      <div><h2>How it works with Bantico</h2><p>Make the research you already have more useful for outreach.</p></div>
                    </div>
                    <div className="bint-card">
                      <div className="bint-card-content bint-workflow">
                        <div>
                          <div className="bint-card-label">What you can bring</div>
                          <p className="bint-card-desc">{integration.dataSources}</p>
                        </div>
                        <div className="bint-workflow-rule" />
                        <div>
                          <div className="bint-card-label">How Bantico uses it</div>
                          <p className="bint-card-desc">{integration.workflow}</p>
                        </div>
                      </div>
                    </div>
                  </section>
                </>
              ) : null}

              {tab === "settings" ? (
                <>
                  {id === "clay" ? (
                    <ClayPanel organisationId={organisationId || ""} workspaceId={workspaceId || ""}
                      ready={!workspaceLoading && Boolean(userId)} />
                  ) : id === "lusha" ? (
                    <LushaPanel organisationId={organisationId || ""} workspaceId={workspaceId || ""}
                      ready={!workspaceLoading && Boolean(userId)} />
                  ) : id === "apollo" ? (
                    <ApolloPanel organisationId={organisationId || ""} workspaceId={workspaceId || ""}
                      ready={!workspaceLoading && Boolean(userId)} />
                  ) : (
                    <>
                      {actionError ? <div className="bint-controls-error" role="alert">{actionError}</div> : null}
                      <ConnectionPanel integration={integration} state={connection} busy={busy}
                        refresh={() => void refreshConnection()} connect={() => void connectAccount()}
                        disconnect={() => void disconnectAccount()} linkedInBased={linkedInBased}
                        copyId={() => void copyAccountId()} copied={copied} />
                      <AutomationSettings integration={integration} linkedInBased={linkedInBased}
                        connected={connection.kind === "connected"} masterEnabled={masterEnabled}
                        permissions={permissions} saving={saving} loaded={settingsLoaded}
                        hasSettingsDoc={hasSettingsDoc} onMaster={toggleMaster} onPermission={togglePermission} />
                    </>
                  )}
                </>
              ) : null}

              {tab === "docs" ? (
                <section className="bint-section">
                  <div className="bint-section-header"><div><h2>{integration.name} documentation</h2><p>{integration.description}</p></div></div>
                  <div className="bint-card"><div className="bint-card-content bint-card-row">
                    <div><div className="bint-card-label">{integration.name}</div><div className="bint-card-desc">Information from {integration.builtBy}</div></div>
                    <a className="bint-tiny-btn" href={integration.website} target="_blank" rel="noreferrer">Open website<ArrowUpRight size={13} /></a>
                  </div></div>
                </section>
              ) : null}
            </div>

            <aside className="bint-aside">
              <div className="bint-aside-section"><span className="bint-aside-label">Type</span><span className="bint-aside-value">{integration.type}</span></div>
              <div className="bint-aside-section"><span className="bint-aside-label">Built by</span><span className="bint-aside-value">{integration.builtBy}</span></div>
              {linkedInBased ? <div className="bint-aside-section"><span className="bint-aside-label">LinkedIn status</span><span className="bint-aside-value"><StatusText state={connection} /></span></div> : null}
              <div className="bint-aside-divider" />
              <div className="bint-aside-section"><span className="bint-aside-label">Links</span>
                <a className="bint-aside-link" href={integration.website} target="_blank" rel="noreferrer">{integration.name}<ArrowUpRight size={12} /></a>
              </div>
            </aside>
          </div>
        </div>
      </main>
    </div>
  );
}