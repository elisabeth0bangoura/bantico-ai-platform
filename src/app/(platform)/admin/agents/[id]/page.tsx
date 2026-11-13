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
  Search,
  Table2,
  Brain,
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

// Keep these entries aligned with the eight cards on /admin/integrations.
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
    id: "sales-navigator", name: "Sales Navigator", builtBy: "LinkedIn", category: "Prospecting", type: "Sales tool",
    description: "Use Sales Navigator searches and lead lists to build a more targeted outreach audience.",
    overview: "Sales Navigator gives you more control over who you are searching for, including job roles, industries, company size, geography, and saved lead lists. Bring that research into Bantico so your outreach starts with prospects you already consider relevant.",
    workflow: "When lead data is made available through a supported connection or import, Bantico can use those details to help review target fit, prepare a campaign and organize the people you approve for outreach.",
    dataSources: "Saved lead lists, prospect profiles and search criteria.",
    logo: "data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2064%2064%22%3E%3Crect%20width%3D%2264%22%20height%3D%2264%22%20rx%3D%229%22%20fill%3D%22%230A66C2%22%2F%3E%3Cpath%20d%3D%22m15.8%2047.8%209.9-18.3%209.7%205.8Z%22%20fill%3D%22%238ED7F4%22%2F%3E%3Cpath%20d%3D%22m21.5%2036.8%205-10.2a9.8%209.8%200%200%201%204.1-4.1l17.1-9.4a2.3%202.3%200%200%201%203.1%203.1l-9.4%2017.1a9.8%209.8%200%200%201-4.1%204.1l-10.2%205a5.8%205.8%200%200%201-5.6-5.6Z%22%20fill%3D%22%23fff%22%2F%3E%3Ccircle%20cx%3D%2232%22%20cy%3D%2232%22%20r%3D%226%22%20fill%3D%22%230A66C2%22%2F%3E%3C%2Fsvg%3E",
    website: "https://www.linkedin.com/sales/", capabilities: ["Prospect research", "Lead lists"],
  },
  {
    id: "clay", name: "Clay", builtBy: "Clay", category: "Prospecting", type: "Sales tool",
    description: "Bring enriched Clay tables into Bantico to improve prospect research and targeting.",
    overview: "Clay can bring together prospect details, company information, and enrichment from different sources. Use data from your Clay workspace as the starting point for outreach instead of relying only on a broad LinkedIn search.",
    workflow: "With Clay data connected or imported, Bantico can use company context, role details, and other available signals to review fit and create more relevant outreach for the people you approve.",
    dataSources: "Clay tables, company research, role information and enriched lead records.",
    logo: logo("clay.com"), website: "https://www.clay.com/",
    capabilities: ["Prospect enrichment", "Company data"],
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

// Sidebar filters describe what each integration is used for, not provider brands.
// An integration can appear in more than one category.
type FilterKey = "all" | "lead-discovery" | "enrichment" | "ai-research" | "imports" | "outreach";
type IntegrationFilter = {
  id: Exclude<FilterKey, "all">;
  name: string;
  description: string;
  icon: LucideIcon;
  integrationIds: string[];
};
const INTEGRATION_FILTERS: IntegrationFilter[] = [
  {
    id: "lead-discovery", name: "Lead discovery", icon: Search,
    description: "Find and research potential customers using prospecting tools and saved searches.",
    integrationIds: ["sales-navigator", "apollo", "clay", "lusha"],
  },
  {
    id: "enrichment", name: "Data enrichment", icon: Table2,
    description: "Add company details and contact context to your prospect lists.",
    integrationIds: ["clay", "apollo", "lusha"],
  },
  {
    id: "ai-research", name: "AI research", icon: Brain,
    description: "Work with AI research and lead insights to improve targeting and messaging.",
    integrationIds: ["claude", "chatgpt"],
  },
  {
    id: "imports", name: "Lists & imports", icon: FileSpreadsheet,
    description: "Bring lead lists and research into Bantico from other tools.",
    integrationIds: ["google-sheets", "sales-navigator", "clay", "apollo", "lusha"],
  },
  {
    id: "outreach", name: "Outreach", icon: Globe,
    description: "Connect a channel for reaching prospects and managing conversations.",
    integrationIds: ["linkedin"],
  },
];
const integrationsForFilter = (filter: FilterKey) => filter === "all"
  ? INTEGRATIONS
  : INTEGRATIONS.filter((integration) =>
      INTEGRATION_FILTERS.some((category) => category.id === filter && category.integrationIds.includes(integration.id)));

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

// The authenticated LinkedIn account is also the basis for Sales Navigator.
// This page does not claim to authorize or sync Sales Navigator separately.
const usesLinkedInAccount = (id: string) => id === "linkedin" || id === "sales-navigator";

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

/* Text-based category filters with Supabase-style neutral selection and counts. */
.bint-page .bint-nav-item { width:100%; }
.bint-page .bint-nav-item > span:nth-child(2) { min-width:0; flex:1; }
.bint-filter-count { margin-left:auto; flex:0 0 auto; color:#919191; font-size:11px; font-variant-numeric:tabular-nums; }
.bint-page .bint-nav-item.is-selected .bint-filter-count { color:#616161; }
.bint-browse-header { padding-top:30px; padding-bottom:28px; }
.bint-browse-header p { margin:7px 0 0; color:var(--bint-muted); font-size:13px; line-height:20px; }
.bint-browse-content { max-width:1152px; margin:0 auto; padding:28px 40px 80px; }
.bint-browse-count { margin-bottom:14px; font-size:11px; color:var(--bint-light); }
.bint-browse-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }
.bint-browse-card {
  min-width:0; min-height:132px; display:flex; align-items:flex-start; gap:13px;
  padding:18px; background:#fff; border:1px solid #e9e9e9; border-radius:9px;
  box-shadow:0 1px 2px rgba(0,0,0,.025);
}
.bint-browse-card:hover { background:#fcfcfc; border-color:#dedede; }
.bint-browse-logo { flex:0 0 38px; width:38px; height:38px; border:1px solid #e9e9e9; border-radius:7px; background:#fff; display:grid; place-items:center; overflow:hidden; }
.bint-browse-logo img { display:block; width:100%; height:100%; object-fit:contain; }
.bint-browse-copy { min-width:0; flex:1; }
.bint-browse-copy strong { display:block; margin:0; font-size:14px; line-height:21px; font-weight:500; color:var(--bint-text); }
.bint-browse-copy p { margin:6px 0 0; font-size:12px; line-height:18px; color:var(--bint-muted); }
.bint-browse-arrow { flex:0 0 auto; color:#777; margin-top:4px; }
@media(max-width:880px){ .bint-browse-grid { grid-template-columns:1fr; } }
@media(max-width:650px){ .bint-browse-content { padding:22px 16px 60px; } }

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

function Sidebar({ activeFilter, onFilter, setTab }: {
  activeFilter: FilterKey | null;
  onFilter: (filter: FilterKey | null) => void;
  setTab: (tab: Tab) => void;
}) {
  const chooseFilter = (filter: FilterKey) => {
    setTab("overview");
    onFilter(filter);
  };
  return (
    <aside className="bint-sidebar">
      <div className="bint-sidebar-title">Integrations</div>
      <nav className="bint-nav" aria-label="Integration filters">
        <button type="button" onClick={() => chooseFilter("all")}
          className={`bint-nav-item${activeFilter === "all" ? " is-selected" : ""}`}
          aria-pressed={activeFilter === "all"}>
          <LayoutGrid size={13} strokeWidth={1.7} />
          <span>Explore all</span>
          <span className="bint-filter-count">{INTEGRATIONS.length}</span>
        </button>
        <div className="bint-nav-label">CATEGORIES</div>
        {INTEGRATION_FILTERS.map(({ id, name, icon: Icon }) => (
          <button key={id} type="button" onClick={() => chooseFilter(id)}
            className={`bint-nav-item${activeFilter === id ? " is-selected" : ""}`}
            aria-pressed={activeFilter === id}>
            <Icon size={13} strokeWidth={1.7} aria-hidden="true" />
            <span>{name}</span>
            <span className="bint-filter-count">{integrationsForFilter(id).length}</span>
          </button>
        ))}
        <div className="bint-nav-label">RESOURCES</div>
        <button type="button" className="bint-nav-item" onClick={() => { onFilter(null); setTab("docs"); }}>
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
          <h2>{linkedInBased && integration.id === "sales-navigator" ? "Connect your LinkedIn account" : `Connect your ${integration.name} account`}</h2>
          <p>{linkedInBased
            ? integration.id === "sales-navigator"
              ? "Sales Navigator uses your LinkedIn account. Linking LinkedIn does not separately authorize Sales Navigator data access."
              : "Manage the LinkedIn account Bantico uses for outreach."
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

export default function IntegrationDetailPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const integration = INTEGRATIONS.find((item) => item.id === id);
  const [tab, setTab] = useState<Tab>("overview");
  const [sidebarFilter, setSidebarFilter] = useState<FilterKey | null>(null);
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
  useEffect(() => { setTab("overview"); setSidebarFilter(null); setCopied(false); setActionError(""); }, [id]);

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
    if (!window.confirm("Disconnect LinkedIn from Bantico? This also affects LinkedIn outreach and Sales Navigator access.")) return;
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

  // Category navigation filters the integration catalog; it never changes
  // the connected account, approval settings or LinkedIn automation switches.
  if (sidebarFilter !== null) {
    const category = INTEGRATION_FILTERS.find((option) => option.id === sidebarFilter);
    const visible = integrationsForFilter(sidebarFilter);
    const title = category?.name || "All integrations";
    return (
      <div className="bint-page">
        <style>{STYLE}</style>
        <Sidebar activeFilter={sidebarFilter} onFilter={setSidebarFilter} setTab={setTab} />
        <main className="bint-main">
          <div className="bint-breadcrumb-bar">
            <div className="bint-crumbs"><Link href="/admin/integrations">Integrations</Link><ChevronRight size={14} /><strong>{title}</strong></div>
          </div>
          <header className="bint-header bint-browse-header">
            <h1>{title}</h1>
            <p>{category?.description || "Browse your integration options by what you want to do with Bantico."}</p>
          </header>
          <div className="bint-browse-content">
            <div className="bint-browse-count">{visible.length} {visible.length === 1 ? "integration" : "integrations"}</div>
            <div className="bint-browse-grid">
              {visible.map((item) => (
                <Link key={item.id} href={`/admin/integrations/${item.id}`} prefetch
                  onClick={() => { setSidebarFilter(null); setTab("overview"); }} className="bint-browse-card">
                  <span className="bint-browse-logo"><img src={item.logo} alt="" width={38} height={38} /></span>
                  <div className="bint-browse-copy"><strong>{item.name}</strong><p>{item.description}</p></div>
                  <ChevronRight className="bint-browse-arrow" size={15} aria-hidden="true" />
                </Link>
              ))}
            </div>
          </div>
        </main>
      </div>
    );
  }

  if (!integration) {
    return (
      <div className="bint-page">
        <style>{STYLE}</style>
        <Sidebar activeFilter={sidebarFilter} onFilter={setSidebarFilter} setTab={setTab} />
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
      <Sidebar activeFilter={sidebarFilter} onFilter={setSidebarFilter} setTab={setTab} />
      <main className="bint-main">
        <div className="bint-breadcrumb-bar">
          <div className="bint-crumbs"><Link href="/admin/integrations">Integrations</Link><ChevronRight size={14} /><strong>{integration.name}</strong></div>
          <div className="bint-header-actions">
            <button className="bint-tiny-btn" type="button" onClick={() => setTab("docs")}><BookOpen size={13} />Docs<ArrowUpRight size={12} /></button>
            {linkedInBased && connection.kind !== "loading" && connection.kind !== "unavailable"
              ? integration.id === "sales-navigator" && connection.kind === "connected"
                ? <span className="bint-badge-ok">LinkedIn connected</span>
                : <StatusText state={connection} /> : null}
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
                  {actionError ? <div className="bint-controls-error" role="alert">{actionError}</div> : null}
                  <ConnectionPanel integration={integration} state={connection} busy={busy}
                    refresh={() => void refreshConnection()} connect={() => void connectAccount()}
                    disconnect={() => void disconnectAccount()} linkedInBased={linkedInBased}
                    copyId={() => void copyAccountId()} copied={copied} />
                  <AutomationSettings integration={integration} linkedInBased={linkedInBased}
                    connected={connection.kind === "connected"} masterEnabled={masterEnabled}
                    permissions={permissions} saving={saving} loaded={settingsLoaded}
                    hasSettingsDoc={hasSettingsDoc} onMaster={toggleMaster} onPermission={togglePermission} />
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
