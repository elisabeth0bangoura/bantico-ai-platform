"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { type User } from "firebase/auth";
import {
  collection,
  doc,
  onSnapshot,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";

import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";
import LeadDecisionPanel from "./panel";

type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

type CampaignOperationalMeta = {
  status: string;
  channel: string;
  flowName: string;
  messageName: string;
  updatedAtMs: number;
};

type LeadStage = "Not sent" | "Replied" | "Qualified" | "Meeting" | string;

type LeadInteractionEvent = {
  atMs: number;
  type:
    | "found"
    | "outreach"
    | "reply"
    | "interested"
    | "meeting";
  label: string;
};


type LeadEvidence = {
  sourceType?: string;
  subreddit?: string;
  text?: string;
  title?: string;
  url?: string;
  whyTheyMatch?: string;
  buyingSignal?: string;
  matchScore?: number;
};

type RedditLead = {
  id: string;
  username: string;
  platform: "reddit" | "linkedin";
  displayName?: string;
  avatarUrl?: string;
  profileUrl?: string;

  linkedinId?: string;
  linkedinProfileUrl?: string;
  linkedinPublicIdentifier?: string;
  firstName?: string;
  lastName?: string;
  headline?: string;
  location?: string;
  summary?: string;
  about?: string;
  jobTitle?: string;
  companyName?: string;
  currentRole?: Record<string, unknown>;
  workExperience?: Array<Record<string, unknown>>;
  education?: Array<Record<string, unknown>>;

  lastActivityAt: number;
  foundAtMs: number;
  messageCount: number;
  stage: LeadStage;
  outreachStatus: string;
  campaignId?: string;
  outreachSentAtMs: number;
  everContactedAtMs: number;
  linkedinInviteSentAtMs: number;
  automatedOpenerSentAtMs: number;
  lastOutgoingMessageAtMs: number;
  linkedinDoNotResend: boolean;
  linkedinPreviouslyInvited: boolean;
  outreachFailurePermanent: boolean;
  createdAtMs: number;
  interactionEvents?: LeadInteractionEvent[];
  matchScore: number;
  signal?: string;
  whyTheyMatch?: string;
  buyingSignal?: string;
  sourceText?: string;
  sourceTitle?: string;
  sourceUrl?: string;
  sourceSubreddit?: string;
  evidence?: LeadEvidence[];
  outreachMessage?: string;
  sourceLeadId?: string;
};

type CampaignOutreachAudit = {
  leadId: string;
  status: string;
  failureCode: string;
  permanent: boolean;
  sentAtMs: number;
  updatedAtMs: number;
};

type LeadChatMessage = {
  id: string;
  text: string;
  atMs: number;
  direction: "incoming" | "outgoing";
  source: string;
  campaignId: string;
  leadId: string;
};

type LeadChatActivity = {
  chatId: string;
  username: string;
  avatarUrl?: string;
  campaignId: string;
  leadId: string;
  intent: string;
  messages: LeadChatMessage[];
};

type SyncRedditChatsResult = {
  success?: boolean;
  conversationsFound?: number;
  conversationsSynced?: number;
  messagesSynced?: number;
};

type CallableResponse<T> = {
  result?: T;
  error?: {
    message?: string;
  };
};

const SYNC_REDDIT_CHATS_URL =
  "https://syncredditchatsfromzernio-d75swaux4a-ew.a.run.app";

const LEADS_SYNC_INTERVAL_MS = 2 * 60_000;

const LINKEDIN_BRANDFETCH_LOGO_URL =
  "https://cdn.brandfetch.io/linkedin.com/w/32/h/32";

type LeadView = "all" | "sent" | "replied" | "interested" | "meeting";

const css = `
:root {
  --font-mono: SF Mono,Menlo,"OpenRunde","Open Runde",sans-serif;
  --spacing:.25rem;
  --container-3xl:48rem;
  --default-font-family:"OpenRunde","Open Runde","Inter",sans-serif;

  --background:#fff;
  --background-subtle:#fafafa;
  --bg-1:#fff;
  --bg-2:#f5f5f5;
  --bg-3:#f0f0f0;
  --bg-4:#e8e8e8;
  --fg-1:#b3b3b3;
  --fg-2:#999;
  --fg-3:#666;
  --fg-4:#181925;
  --bg-a1:#00000008;
  --bg-a2:#0000000d;
  --bg-a3:#00000014;
  --bg-a4:#0000001f;

  --green-1:#effbf2;
  --green-2:#c2efcd;
  --green-4:#33c758;
  --amber-1:#fff8eb;
  --amber-4:#ffa600;
  --purple-1:#f1f1fe;
  --purple-2:#dad9fc;
  --purple-4:#918df6;

  --shadow-1:0px 1px 1px #00000014,0px 0px 0px 1px #0000000d;
  --shadow-3:0px 1px 3px #0000000f,0px 8px 16px #0000000f,0px 0px 0px 1px #00000005;
}

*,
*::before,
*::after {
  box-sizing:border-box;
}

html,
body {
  margin:0;
  min-height:100%;
  background:var(--background);
  color:var(--fg-3);
  font-family:var(--default-font-family,ui-sans-serif,system-ui,sans-serif);
  -webkit-font-smoothing:antialiased;
  -moz-osx-font-smoothing:grayscale;
}

button,
input {
  font:inherit;
}

button {
  border:0;
}

a {
  color:inherit;
  text-decoration:none;
}

svg,
img {
  display:block;
}

.leads-page {
  min-height:100dvh;
  width:100%;
  background:var(--background);
  color:var(--fg-3);
  font-family:var(--default-font-family,ui-sans-serif,system-ui,sans-serif);
  letter-spacing:-.02em;
}

.leads-root {
  position:relative;
  display:flex;
  min-height:100dvh;
  flex-direction:column;
}

.visitors-container {
  width:100%;
  max-width:none;
  margin:0;
  padding-inline:28px;
}

/* Header copied from the Visitors People layout */
.visitors-header {
  position:fixed;
  z-index:50;
  top:0;
  left:0;
  right:0;
  display:flex;
  flex-direction:column;
}

.visitors-header-blur {
  position:absolute;
  left:0;
  right:0;
  top:0;
  bottom:-16px;
  pointer-events:none;
  background:color-mix(in srgb,var(--background) 1%,transparent);
  backdrop-filter:blur(16px);
  -webkit-backdrop-filter:blur(16px);
  mask:linear-gradient(to top,rgba(0,0,0,0) 0%,rgba(0,0,0,1) 50%);
  -webkit-mask:linear-gradient(to top,rgba(0,0,0,0) 0%,rgba(0,0,0,1) 50%);
}

.visitors-header-inner {
  position:relative;
  display:flex;
  align-items:center;
  justify-content:space-between;
  padding-top:4px;
  padding-bottom:4px;
}

.visitors-header-left,
.visitors-header-right {
  display:flex;
  align-items:center;
  gap:12px;
}

.visitors-logo {
  width:32px;
  height:32px;
  color:var(--fg-4);
  flex-shrink:0;
  transition:opacity .15s;
}

.visitors-logo:hover {
  opacity:.8;
}

.workspace-button {
  display:flex;
  height:32px;
  align-items:center;
  justify-content:center;
  gap:8px;
  padding:0 10px 0 4px;
  border-radius:999px;
  background:transparent;
  color:var(--fg-4);
  font-size:14px;
  font-weight:500;
  cursor:pointer;
  transition:all .15s;
}

.workspace-button:hover {
  background:color-mix(in srgb,var(--bg-a2) 70%,transparent);
}

.workspace-favicon {
  width:24px;
  height:24px;
  border-radius:999px;
  background:var(--bg-2);
  box-shadow:0 0 0 1px rgba(0,0,0,.10);
  display:flex;
  align-items:center;
  justify-content:center;
}

.workspace-favicon-inner {
  width:16px;
  height:16px;
  border-radius:999px;
  background:#181925;
  color:#fff;
  display:flex;
  align-items:center;
  justify-content:center;
  font-size:8px;
  font-weight:600;
}

.account-avatar {
  width:30px;
  height:30px;
  border-radius:999px;
  display:flex;
  align-items:center;
  justify-content:center;
  background:var(--bg-4);
  color:var(--fg-2);
  font-size:14px;
  font-weight:500;
  cursor:pointer;
  transition:opacity .15s;
}

.account-avatar:hover {
  opacity:.8;
}

/* Exact People-page page rhythm */
.leads-heading {
  width:100%;
  max-width:none;
  margin:0;
  padding:58px 28px 0;
  display:flex;
  align-items:flex-start;
  justify-content:space-between;
  gap:20px;
}

.leads-heading-copy {
  min-width:0;
}

.leads-heading h1 {
  margin:0;
  color:var(--fg-4);
  font-size:30px;
  line-height:38px;
  font-weight:500;
  letter-spacing:-.04em;
}

.leads-heading p {
  margin:4px 0 0;
  color:var(--fg-2);
  font-size:14px;
  line-height:20px;
}

.campaign-base-line {
  margin-top:7px;
  display:flex;
  align-items:center;
  flex-wrap:wrap;
  gap:7px;
  color:var(--fg-2);
  font-size:12px;
  line-height:18px;
}

.campaign-base-name {
  color:var(--fg-4);
  font-weight:500;
}

.campaign-meta-row {
  margin-top:10px;
  display:flex;
  align-items:center;
  flex-wrap:wrap;
  gap:7px;
}

.campaign-meta-pill {
  min-height:24px;
  padding:0 9px;
  border:1px solid rgba(24,25,37,.10);
  border-radius:999px;
  background:#fff;
  color:var(--fg-2);
  display:inline-flex;
  align-items:center;
  gap:5px;
  font-size:11px;
  line-height:16px;
  white-space:nowrap;
}

.campaign-meta-pill.status-running {
  border-color:rgba(51,199,88,.20);
  background:var(--green-1);
  color:#2f9e62;
}

.campaign-meta-dot {
  width:6px;
  height:6px;
  border-radius:999px;
  background:currentColor;
  opacity:.8;
}

.campaign-heading-actions {
  display:flex;
  align-items:center;
  gap:8px;
  flex-shrink:0;
}

.open-base-button {
  height:30px;
  padding:0 11px;
  border:1px solid rgba(24,25,37,.10);
  border-radius:7px;
  background:#fff;
  color:var(--fg-4);
  display:inline-flex;
  align-items:center;
  justify-content:center;
  font-size:12px;
  font-weight:500;
  cursor:pointer;
  box-shadow:0 1px 1px rgba(0,0,0,.02);
  transition:background-color .12s ease,border-color .12s ease;
}

.open-base-button:hover {
  background:#fafafa;
  border-color:rgba(24,25,37,.18);
}

.leads-count-badge {
  height:24px;
  padding:0 9px;
  border:1px solid rgba(24,25,37,.10);
  border-radius:999px;
  background:#fff;
  color:var(--fg-2);
  display:inline-flex;
  align-items:center;
  justify-content:center;
  font-size:11px;
  line-height:16px;
  white-space:nowrap;
}

.leads-body {
  display:flex;
  flex:1;
  flex-direction:column;
  gap:16px;
  width:100%;
  max-width:none;
  margin:0;
  padding:28px 28px 48px;
}

.controls-shell {
  width:100%;
  margin:0;
  padding:0;
  display:flex;
  flex-direction:column;
  gap:12px;
}

.controls-row {
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:16px;
  width:100%;
}

.desktop-search {
  width:100%;
  display:block;
}

.search-wrap {
  position:relative;
  width:100%;
  max-width:360px;
}

.search-icon {
  position:absolute;
  left:10px;
  top:50%;
  transform:translateY(-50%);
  color:var(--fg-2);
  pointer-events:none;
  z-index:5;
}

.search-input {
  width:100%;
  height:32px;
  padding:0 12px 0 32px;
  border-radius:6px;
  background:#fff;
  color:var(--fg-4);
  outline:none;
  border:1px solid rgba(24,25,37,.12);
  box-shadow:0 1px 1px rgba(0,0,0,.02);
  font-size:13px;
  font-weight:400;
  transition:
    border-color .12s ease,
    box-shadow .12s ease;
}

.search-input::placeholder {
  color:var(--fg-1);
}

.search-input:focus {
  border-color:rgba(24,25,37,.28);
  box-shadow:0 0 0 2px rgba(24,25,37,.05);
}

.controls-right {
  width:100%;
  display:flex;
  align-items:center;
  justify-content:flex-end;
  gap:16px;
}

.segment {
  position:relative;
  display:inline-flex;
  height:32px;
  align-items:stretch;
  justify-content:center;
  gap:1px;
  padding:2px;
  border:1px solid rgba(24,25,37,.10);
  border-radius:7px;
  background:#fff;
  width:max-content;
}

.segment-button {
  position:relative;
  z-index:2;
  width:30px;
  height:26px;
  padding:0;
  border-radius:5px;
  display:flex;
  align-items:center;
  justify-content:center;
  background:transparent;
  color:var(--fg-2);
  cursor:pointer;
  transition:
    color .12s ease,
    background-color .12s ease;
}

.segment-button:hover {
  color:var(--fg-4);
}

.segment-button.active {
  color:var(--fg-4);
}

.segment-pill {
  position:absolute;
  z-index:1;
  top:2px;
  width:30px;
  height:26px;
  border-radius:5px;
  background:var(--bg-a2);
  box-shadow:none;
  transition:left .16s ease;
}

.segment-three .segment-pill.pos-0 { left:2px; }
.segment-three .segment-pill.pos-1 { left:33px; }
.segment-three .segment-pill.pos-2 { left:64px; }

.segment-two .segment-pill.pos-0 { left:2px; }
.segment-two .segment-pill.pos-1 { left:33px; }

.filter-wrap {
  position:relative;
}

.round-button {
  width:32px;
  height:32px;
  border-radius:6px;
  display:flex;
  align-items:center;
  justify-content:center;
  background:#fff;
  color:var(--fg-2);
  border:1px solid rgba(24,25,37,.12);
  box-shadow:0 1px 1px rgba(0,0,0,.02);
  cursor:pointer;
  transition:
    background-color .12s ease,
    color .12s ease,
    border-color .12s ease;
}

.round-button:hover {
  background:var(--bg-a1);
  color:var(--fg-4);
  border-color:rgba(24,25,37,.18);
}

.filter-menu {
  position:absolute;
  z-index:80;
  top:calc(100% + 8px);
  right:0;
  width:180px;
  overflow:hidden;
  border-radius:12px;
  background:var(--background);
  color:var(--fg-2);
  box-shadow:var(--shadow-3);
  animation:menuIn .15s ease both;
}

.filter-menu-group {
  padding:5px;
}

.filter-menu-label {
  padding:6px 8px 4px;
  color:var(--fg-2);
  font-size:14px;
  font-weight:500;
}

.filter-menu-item {
  width:100%;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:8px;
  padding:6px 8px;
  border-radius:6px;
  background:transparent;
  color:var(--fg-4);
  font-size:14px;
  font-weight:500;
  text-align:left;
  cursor:pointer;
}

.filter-menu-item:hover {
  background:var(--bg-a1);
}

.filter-dot {
  width:8px;
  height:8px;
  border-radius:999px;
  background:var(--purple-4);
}

.mobile-search {
  display:none;
}

@keyframes menuIn {
  from {
    opacity:0;
    transform:translateY(-8px) scale(.95);
  }
  to {
    opacity:1;
    transform:translateY(0) scale(1);
  }
}

/* Supabase-style campaign lead table */
.list-root {
  width:100%;
  display:flex;
  flex-direction:column;
  overflow:hidden;
  border:1px solid rgba(24,25,37,.11);
  border-radius:8px;
  background:#fff;
  box-shadow:0 1px 2px rgba(0,0,0,.02);
}

.leads-table-head {
  min-height:38px;
  padding:0 14px;
  display:grid;
  grid-template-columns:minmax(220px,1.5fr) minmax(150px,1fr) 110px 64px;
  align-items:center;
  gap:16px;
  border-bottom:1px solid rgba(24,25,37,.08);
  background:#fafafa;
  color:var(--fg-2);
  font-family:var(--font-mono);
  font-size:9px;
  line-height:14px;
  font-weight:600;
  letter-spacing:.07em;
  text-transform:uppercase;
}

.leads-table-head > :last-child {
  text-align:right;
}

.list-section {
  display:flex;
  flex-direction:column;
}

.list-section + .list-section {
  border-top:1px solid rgba(24,25,37,.08);
}

.section-header {
  display:block;
  margin:0;
}

.section-header-inner {
  width:100%;
  max-width:none;
  margin:0;
  padding:8px 14px;
  border:0;
  border-bottom:1px solid rgba(24,25,37,.06);
  background:#fff;
  color:var(--fg-2);
  font-size:11px;
  line-height:16px;
  font-weight:500;
}

.lead-row {
  position:relative;
  width:100%;
  min-height:46px;
  height:auto;
  padding:0;
  border:0;
  border-bottom:1px solid rgba(24,25,37,.06);
  background:#fff;
  text-align:left;
  display:flex;
  align-items:center;
  cursor:pointer;
  outline:none;
  transition:background-color .12s ease;
}

.list-section .lead-row:last-child {
  border-bottom:0;
}

.lead-row:hover,
.lead-row:focus-visible,
.lead-row:focus-within {
  background:#fafafa;
  outline:none;
}

.lead-row:hover .lead-row-inner,
.lead-row:focus-visible .lead-row-inner,
.lead-row:focus-within .lead-row-inner {
  background:transparent;
}

.lead-row-inner {
  position:relative;
  z-index:1;
  width:100%;
  min-height:46px;
  max-width:none;
  margin:0;
  padding:0 14px;
  display:grid;
  grid-template-columns:minmax(220px,1.5fr) minmax(150px,1fr) 110px 64px;
  align-items:center;
  gap:16px;
  overflow:hidden;
  border-radius:0;
  transition:none;
}

.lead-primary {
  min-width:0;
  display:flex;
  align-items:center;
  gap:9px;
  overflow:hidden;
}

.lead-avatar-wrap {
  width:22px;
  height:22px;
  display:flex;
  align-items:center;
  justify-content:center;
  flex-shrink:0;
  overflow:hidden;
  border-radius:999px;
  background:var(--bg-3);
  box-shadow:0 0 0 1px rgba(24,25,37,.07);
}

.lead-avatar {
  width:22px;
  height:22px;
  border-radius:999px;
  object-fit:cover;
}

.lead-name-wrap {
  flex:1;
  min-width:0;
  display:flex;
  align-items:center;
  gap:4px;
  overflow:hidden;
}

.lead-name {
  margin:0;
  color:var(--fg-4);
  font-size:13px;
  line-height:18px;
  font-weight:500;
  white-space:nowrap;
  overflow:hidden;
  text-overflow:ellipsis;
}

.lead-row:hover .lead-name,
.lead-row:focus-visible .lead-name,
.lead-row:focus-within .lead-name {
  text-decoration:none;
}

.source-column {
  min-width:0;
  display:flex;
  align-items:center;
  position:relative;
}

.reddit-pill {
  max-width:100%;
  height:24px;
  display:inline-flex;
  align-items:center;
  gap:5px;
  padding:0 8px 0 5px;
  border-radius:6px;
  background:#fff;
  border:1px solid rgba(24,25,37,.10);
  color:var(--fg-3);
  font-size:11px;
  line-height:16px;
  white-space:nowrap;
}

.reddit-mark,
.linkedin-mark {
  width:15px;
  height:15px;
  display:flex;
  align-items:center;
  justify-content:center;
  flex-shrink:0;
  overflow:hidden;
}

.reddit-mark {
  border-radius:999px;
  background:#ff4500;
  color:#fff;
}

.linkedin-mark {
  border-radius:3px;
  background:transparent;
}

.linkedin-mark img {
  width:15px;
  height:15px;
  display:block;
  object-fit:contain;
}

.stage-column {
  width:auto;
  min-width:0;
  flex-shrink:1;
  color:var(--fg-2);
  font-size:12px;
  line-height:18px;
  font-weight:500;
  white-space:nowrap;
  overflow:hidden;
  text-overflow:ellipsis;
}

.stage-column.interested,
.stage-column.meeting {
  color:#2f9e62;
}

.time-column {
  width:auto;
  min-width:0;
  flex-shrink:1;
  text-align:right;
  color:var(--fg-2);
  font-family:var(--font-mono);
  font-size:10px;
  line-height:16px;
}

.empty-state {
  width:100%;
  max-width:none;
  margin:0;
  padding:44px 20px;
  color:var(--fg-2);
  font-size:13px;
  line-height:20px;
  text-align:center;
}

@media (max-width:767px) {
  .leads-heading {
    padding-inline:16px;
    flex-direction:column;
  }

  .campaign-heading-actions {
    width:100%;
    justify-content:flex-start;
  }

  .leads-body {
    padding-inline:16px;
  }

  .visitors-container {
    padding-inline:16px;
  }

  .desktop-search {
    display:none;
  }

  .mobile-search {
    display:block;
  }

  .controls-row {
    align-items:center;
  }

  .controls-right {
    gap:8px;
  }

  .leads-table-head {
    grid-template-columns:minmax(180px,1fr) 90px 52px;
  }

  .leads-table-head .source-head {
    display:none;
  }

  .lead-row-inner {
    grid-template-columns:minmax(180px,1fr) 90px 52px;
  }

  .source-column {
    display:none;
  }
}


/* Bottom nav copied from Visitors */
.bottom-wrap {
  position:fixed;
  z-index:50;
  bottom:0;
  left:50%;
  transform:translateX(-50%);
  padding:0 20px 16px;
  max-width:100%;
}

.bottom-shell {
  width:256px;
  height:42px;
  min-height:42px;
  overflow:hidden;
  border-radius:20px;
  background:#14141f;
  box-shadow:var(--shadow-3);
  backdrop-filter:blur(12px);
  -webkit-backdrop-filter:blur(12px);
}

.bottom-nav {
  height:42px;
  padding:4px;
  display:flex;
  justify-content:center;
  align-items:center;
  gap:4px;
}

.nav-item {
  position:relative;
  min-width:36px;
  min-height:36px;
  padding:0 8px;
  display:flex;
  align-items:center;
  justify-content:center;
  color:#9192a1;
}

.nav-item.active {
  color:#eaeaeb;
}

.nav-item.live {
  color:#9580ff;
}

.nav-pill {
  position:absolute;
  inset:0;
  border-radius:999px;
  background:#333447;
}

.nav-content {
  position:relative;
  z-index:1;
  display:flex;
  align-items:center;
  gap:4px;
}

`;

function readString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function readNumber(value: unknown) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }

  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  return 0;
}

function cleanWorkspaceId(value: unknown) {
  const raw = String(value ?? "").trim();

  if (
    !raw ||
    raw === "." ||
    raw === ".." ||
    raw === "/" ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "false" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function getWorkspaceRef(context: BanticoWorkspaceContext) {
  return doc(
    db,
    "Organisation",
    context.organisationId,
    "WorkSpace",
    context.workspaceId,
  );
}

function getCampaignRef(
  context: BanticoWorkspaceContext,
  campaignId: string,
) {
  return doc(
    db,
    "Organisation",
    context.organisationId,
    "WorkSpace",
    context.workspaceId,
    "Campaigns",
    campaignId,
  );
}

function getCampaignLeadsRef(
  context: BanticoWorkspaceContext,
  campaignId: string,
) {
  return collection(
    db,
    "Organisation",
    context.organisationId,
    "WorkSpace",
    context.workspaceId,
    "Campaigns",
    campaignId,
    "Leads",
  );
}

function getCampaignOutreachRef(
  context: BanticoWorkspaceContext,
  campaignId: string,
) {
  return collection(
    db,
    "Organisation",
    context.organisationId,
    "WorkSpace",
    context.workspaceId,
    "Campaigns",
    campaignId,
    "Outreach",
  );
}

function normalizeRedditUsername(value: string) {
  return value.replace(/^\/?u\//i, "").trim();
}

function normalizeAvatarUrl(value: string) {
  const cleaned = value
    .replaceAll("&amp;", "&")
    .replaceAll("\\u0026", "&")
    .trim();

  if (!cleaned) return "";

  if (cleaned.startsWith("//")) {
    return `https:${cleaned}`;
  }

  if (/^http:\/\//i.test(cleaned)) {
    return cleaned.replace(/^http:\/\//i, "https://");
  }

  return cleaned;
}

function readNestedString(
  value: unknown,
  paths: ReadonlyArray<ReadonlyArray<string>>,
) {
  if (!value || typeof value !== "object") {
    return "";
  }

  for (const path of paths) {
    let current: unknown = value;

    for (const key of path) {
      if (!current || typeof current !== "object") {
        current = undefined;
        break;
      }

      current = (current as Record<string, unknown>)[key];
    }

    const result = readString(current);

    if (result) {
      return result;
    }
  }

  return "";
}

function extractStoredAvatarUrl(data: DocumentData) {
  const avatar = readNestedString(data, [
    ["participantPicture"],
    ["participantAvatar"],
    ["participantAvatarUrl"],
    ["participantImage"],
    ["participantImageUrl"],
    ["participantPhoto"],
    ["participantPhotoUrl"],
    ["participantProfilePicture"],
    ["participant_picture"],
    ["participant_avatar"],
    ["participant_avatar_url"],
    ["avatar"],
    ["avatarUrl"],
    ["avatar_url"],
    ["profilePicture"],
    ["profilePictureUrl"],
    ["iconImg"],
    ["icon_img"],
    ["snoovatarImg"],
    ["snoovatar_img"],
    ["participant", "picture"],
    ["participant", "avatar"],
    ["participant", "avatarUrl"],
    ["participant", "imageUrl"],
    ["participant", "profilePicture"],
    ["user", "avatar"],
    ["user", "avatarUrl"],
    ["profile", "avatar"],
    ["profile", "avatarUrl"],
  ]);

  return normalizeAvatarUrl(avatar) || undefined;
}

function toMillis(value: unknown): number {
  if (!value) return 0;

  if (typeof value === "number") {
    return value < 10_000_000_000 ? value * 1000 : value;
  }

  if (typeof value === "string") {
    const numeric = Number(value);

    if (Number.isFinite(numeric) && value.trim()) {
      return numeric < 10_000_000_000 ? numeric * 1000 : numeric;
    }

    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  if (value instanceof Date) {
    return value.getTime();
  }

  if (typeof value === "object") {
    const timestamp = value as {
      seconds?: number;
      _seconds?: number;
      toMillis?: () => number;
      toDate?: () => Date;
    };

    if (typeof timestamp.toMillis === "function") {
      return timestamp.toMillis();
    }

    if (typeof timestamp.toDate === "function") {
      return timestamp.toDate().getTime();
    }

    const seconds = timestamp.seconds ?? timestamp._seconds;

    if (typeof seconds === "number") {
      return seconds * 1000;
    }
  }

  return 0;
}

function getRedditFallbackAvatar(username: string) {
  let hash = 0;

  for (const character of username) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  return `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${hash % 8}.png`;
}

function normalizeOutreachStatus(
  value: unknown,
) {
  return readString(value)
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function isSuccessfulFirstTouchStatus(
  value: unknown,
) {
  const status =
    normalizeOutreachStatus(
      value,
    );

  if (!status) return false;

  return [
    "sent",
    "message_sent",
    "dm_sent",
    "request_sent",
    "requested",
    "connection_requested",
    "connection_request_sent",
    "invitation_sent",
    "invite_sent",
    "connection_pending",
    "awaiting_reply",
    "replied",
    "interested",
    "qualified",
    "meeting",
    "booked",
  ].includes(status);
}

function leadHasDurableContactHistory(
  lead:
    | Partial<RedditLead>
    | null
    | undefined,
) {
  if (!lead) return false;

  return (
    Number(
      lead.outreachSentAtMs || 0,
    ) > 0 ||
    Number(
      lead.everContactedAtMs || 0,
    ) > 0 ||
    Number(
      lead.linkedinInviteSentAtMs || 0,
    ) > 0 ||
    Number(
      lead.automatedOpenerSentAtMs || 0,
    ) > 0 ||
    Number(
      lead.lastOutgoingMessageAtMs || 0,
    ) > 0 ||
    lead.linkedinPreviouslyInvited ===
      true ||
    isSuccessfulFirstTouchStatus(
      lead.outreachStatus,
    )
  );
}

function deriveLeadStage(data: DocumentData): LeadStage {
  const outreachStatus =
    normalizeOutreachStatus(
      data.outreachStatus,
    );

  if (
    outreachStatus.includes("meeting") ||
    outreachStatus.includes("booked")
  ) {
    return "Meeting";
  }

  if (
    outreachStatus.includes("interested") ||
    outreachStatus.includes("qualified") ||
    outreachStatus.includes("positive")
  ) {
    return "Qualified";
  }

  if (
    outreachStatus.includes("replied") ||
    outreachStatus.includes("reply")
  ) {
    return "Replied";
  }

  if (
    [
      "sent",
      "message_sent",
      "dm_sent",
    ].includes(outreachStatus)
  ) {
    return "Sent";
  }

  if (outreachStatus === "sending") {
    return "Sending";
  }

  if (
    [
      "request_sent",
      "requested",
      "connection_requested",
      "connection_request_sent",
      "invitation_sent",
      "invite_sent",
      "connection_pending",
    ].includes(outreachStatus)
  ) {
    return "Connection request sent";
  }

  if (
    outreachStatus ===
      "already_contacted" ||
    outreachStatus ===
      "skipped_already_contacted" ||
    data.linkedinPreviouslyInvited ===
      true ||
    data.linkedinDoNotResend ===
      true
  ) {
    return "Already contacted";
  }

  if (
    outreachStatus === "skipped" ||
    outreachStatus === "could_not_send" ||
    (
      outreachStatus ===
        "connection_request_failed" &&
      data.outreachFailurePermanent ===
        true
    )
  ) {
    return "Could not send";
  }

  /*
   * Provider/transport failures are technical states, not customer-facing
   * lifecycle stages. Keep the real outreachStatus for backend debugging but
   * do not mislabel them as a successful send.
   */
  if (
    outreachStatus === "failed" ||
    outreachStatus ===
      "connection_required" ||
    outreachStatus ===
      "connection_request_failed" ||
    outreachStatus ===
      "send_blocked" ||
    outreachStatus ===
      "send_unknown" ||
    outreachStatus ===
      "rate_limited"
  ) {
    return "Not sent";
  }

  return "Not sent";
}

function mapLeadEvidence(value: unknown): LeadEvidence[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((item) => {
    if (!item || typeof item !== "object") {
      return [];
    }

    const data = item as Record<string, unknown>;

    return [{
      sourceType: readString(data.sourceType) || undefined,
      subreddit: readString(data.subreddit) || undefined,
      text: readString(data.text) || undefined,
      title: readString(data.title) || undefined,
      url: readString(data.url) || undefined,
      whyTheyMatch: readString(data.whyTheyMatch) || undefined,
      buyingSignal:
        readString(data.buyingSignal) ||
        readString(data.signal) ||
        undefined,
      matchScore: readNumber(data.matchScore) || undefined,
    }];
  });
}

function mapRedditLeadDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): RedditLead {
  const data = snapshot.data();

  const rawPlatform =
    readString(
      data.platform ||
        data.sourcePlatform ||
        data.source,
    ).toLowerCase();

  const linkedinHints = [
    readString(data.linkedinId),
    readString(data.linkedin_id),
    readString(data.linkedinProfileUrl),
    readString(data.linkedin_profile_url),
    readString(data.publicProfileUrl),
    readString(data.public_profile_url),
    readString(data.profileUrl),
    readString(data.sourceLeadId),
    snapshot.id,
  ]
    .filter(Boolean)
    .map((value) => value.toLowerCase());

  const looksLikeLinkedIn =
    rawPlatform === "linkedin" ||
    linkedinHints.some(
      (value) =>
        value.startsWith("linkedin_") ||
        value.includes("linkedin.com/in/") ||
        value.includes("www.linkedin.com/in/"),
    );

  const platform: "reddit" | "linkedin" =
    looksLikeLinkedIn ? "linkedin" : "reddit";

  const redditUsername = normalizeRedditUsername(
    readString(data.redditUsername) ||
      readString(data.username),
  );

  const displayName =
    readString(data.displayName) ||
    [
      readString(data.firstName || data.first_name),
      readString(data.lastName || data.last_name),
    ]
      .filter(Boolean)
      .join(" ") ||
    redditUsername ||
    (platform === "linkedin"
      ? "LinkedIn prospect"
      : "Unknown Reddit user");

  const username =
    platform === "linkedin"
      ? displayName
      : redditUsername || displayName;

  const evidence = mapLeadEvidence(data.evidence);
  const bestEvidence = [...evidence].sort(
    (first, second) =>
      (second.matchScore || 0) -
      (first.matchScore || 0),
  )[0];

  const linkedinProfileUrl =
    readString(data.linkedinProfileUrl) ||
    readString(data.linkedin_profile_url) ||
    readString(data.publicProfileUrl) ||
    readString(data.public_profile_url) ||
    (platform === "linkedin"
      ? readString(data.profileUrl)
      : "");

  return {
    id: snapshot.id,
    username,
    platform,
    linkedinId:
      readString(
        data.linkedinId ||
        data.linkedin_id ||
        data.providerId ||
        data.provider_id,
      ) ||
      undefined,
    linkedinProfileUrl:
      linkedinProfileUrl || undefined,
    linkedinPublicIdentifier:
      readString(
        data.linkedinPublicIdentifier ||
        data.publicIdentifier ||
        data.public_identifier,
      ) || undefined,
    firstName:
      readString(
        data.firstName ||
        data.first_name,
      ) || undefined,
    lastName:
      readString(
        data.lastName ||
        data.last_name,
      ) || undefined,
    headline:
      readString(
        data.headline ||
        data.occupation,
      ) || undefined,
    location:
      readString(data.location) || undefined,
    summary:
      readString(
        data.summary ||
        data.about,
      ) || undefined,
    about:
      readString(
        data.about ||
        data.summary,
      ) || undefined,
    jobTitle:
      readString(
        data.jobTitle ||
        data.job_title,
      ) || undefined,
    companyName:
      readString(
        data.companyName ||
        data.company_name,
      ) || undefined,
    currentRole:
      data.currentRole &&
      typeof data.currentRole === "object" &&
      !Array.isArray(data.currentRole)
        ? data.currentRole as Record<string, unknown>
        : undefined,
    workExperience:
      Array.isArray(data.workExperience)
        ? data.workExperience as Array<Record<string, unknown>>
        : undefined,
    education:
      Array.isArray(data.education)
        ? data.education as Array<Record<string, unknown>>
        : undefined,
    avatarUrl:
      normalizeAvatarUrl(readString(data.avatarUrl)) ||
      extractStoredAvatarUrl(data),
    profileUrl:
      platform === "linkedin"
        ? linkedinProfileUrl || undefined
        : readString(data.profileUrl) ||
          (username
            ? `https://www.reddit.com/user/${encodeURIComponent(username)}`
            : undefined),
    lastActivityAt:
      toMillis(data.lastFoundAt) ||
      toMillis(data.updatedAt) ||
      toMillis(data.createdAt),
    foundAtMs:
      toMillis(data.lastFoundAt) ||
      toMillis(data.createdAt) ||
      toMillis(data.updatedAt),
    messageCount:
      readNumber(data.evidenceCount) ||
      readNumber(data.messageCount) ||
      readNumber(data.messagesCount),
    stage: deriveLeadStage(data),
    outreachStatus:
      readString(data.outreachStatus).toLowerCase() ||
      "not_started",
    campaignId:
      readString(data.campaignId) || undefined,
    outreachSentAtMs:
      toMillis(
        data.outreachSentAt ||
          data.sentAt ||
          data.lastOutreachAt,
      ),
    everContactedAtMs:
      toMillis(
        data.everContactedAt,
      ),
    linkedinInviteSentAtMs:
      toMillis(
        data.linkedinInviteSentAt,
      ),
    automatedOpenerSentAtMs:
      toMillis(
        data.automatedOpenerSentAt,
      ),
    lastOutgoingMessageAtMs:
      toMillis(
        data.lastOutgoingMessageAt,
      ),
    linkedinDoNotResend:
      data.linkedinDoNotResend === true,
    linkedinPreviouslyInvited:
      data.linkedinPreviouslyInvited ===
      true,
    outreachFailurePermanent:
      data.outreachFailurePermanent ===
      true,
    createdAtMs:
      toMillis(data.createdAt),
    matchScore:
      readNumber(data.matchScore),
    displayName,
    signal:
      readString(data.signal) ||
      undefined,
    whyTheyMatch:
      bestEvidence?.whyTheyMatch ||
      readString(data.whyTheyMatch) ||
      undefined,
    buyingSignal:
      bestEvidence?.buyingSignal ||
      readString(data.buyingSignal) ||
      undefined,
    sourceText:
      bestEvidence?.text ||
      readString(data.sourceText) ||
      undefined,
    sourceTitle:
      bestEvidence?.title ||
      readString(data.sourceTitle) ||
      undefined,
    sourceUrl:
      bestEvidence?.url ||
      readString(data.sourceUrl) ||
      undefined,
    sourceSubreddit:
      platform === "reddit"
        ? bestEvidence?.subreddit ||
          readString(data.sourceSubreddit) ||
          readString(data.subreddit) ||
          undefined
        : undefined,
    evidence,
    outreachMessage:
      readString(
        data.outreachMessage ||
        data.openerDraft ||
        data.connectionNote,
      ) || undefined,
    sourceLeadId:
      readString(data.sourceLeadId) ||
      snapshot.id,
  };
}

function mapLeadChatMessage(
  id: string,
  data: DocumentData,
): LeadChatMessage | null {
  const text =
    readString(
      data.message ||
        data.text ||
        data.body ||
        data.content,
    );

  const atMs =
    toMillis(
      data.sentAt ||
        data.createdAt ||
        data.timestamp ||
        data.createdTime ||
        data.updatedAt,
    );

  if (!text || !atMs) {
    return null;
  }

  const direction =
    readString(
      data.direction,
    ).toLowerCase();

  const outgoing =
    direction === "outgoing" ||
    direction === "sent" ||
    data.isIncoming === false ||
    data.incoming === false ||
    data.isMine === true ||
    data.fromMe === true;

  return {
    id,
    text,
    atMs,
    direction:
      outgoing
        ? "outgoing"
        : "incoming",
    source:
      readString(data.source),
    campaignId:
      readString(data.campaignId),
    leadId:
      readString(data.leadId),
  };
}

async function syncLeadsRedditChats(
  user: User,
  context: BanticoWorkspaceContext,
): Promise<SyncRedditChatsResult> {
  const idToken =
    await user.getIdToken();

  const response =
    await fetch(
      SYNC_REDDIT_CHATS_URL,
      {
        method: "POST",
        headers: {
          Authorization:
            `Bearer ${idToken}`,
          "Content-Type":
            "application/json",
        },
        body: JSON.stringify({
          data: {
            organisationId:
              context.organisationId,
            workspaceId:
              context.workspaceId,
          },
        }),
      },
    );

  const payload =
    (await response
      .json()
      .catch(
        () => ({}),
      )) as CallableResponse<
        SyncRedditChatsResult
      >;

  if (
    !response.ok ||
    payload.error
  ) {
    throw new Error(
      payload.error?.message ||
        `Reddit sync failed with status ${response.status}.`,
    );
  }

  return payload.result ?? {};
}

function realLeadStageFromChat(
  lead: RedditLead,
  relationshipStage: string | undefined,
  chat: LeadChatActivity | undefined,
): {
  stage: LeadStage;
  outreachStatus: string;
  avatarUrl?: string;
  lastActivityAt: number;
} {
  const relationship =
    readString(
      relationshipStage,
    );

  const combined =
    [
      lead.outreachStatus,
      lead.stage,
      relationship,
      chat?.intent,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

  let stage =
    mergeOutreachStage(
      lead.stage,
      relationship,
    );

  let effectiveOutreachStatus =
    lead.outreachStatus;

  if (
    combined.includes("meeting") ||
    combined.includes("booked")
  ) {
    stage = "Meeting";
    effectiveOutreachStatus =
      "meeting";
  } else if (
    combined.includes("interested") ||
    combined.includes("positive") ||
    combined.includes("qualified") ||
    combined.includes("pricing") ||
    combined.includes("demo")
  ) {
    stage = "Qualified";
    effectiveOutreachStatus =
      "interested";
  }

  let latestMessageAt = 0;

  if (chat) {
    latestMessageAt =
      chat.messages.reduce(
        (latest, message) =>
          Math.max(
            latest,
            message.atMs,
          ),
        0,
      );

    const campaignSendAtMs =
      chat.messages
        .filter(
          (message) =>
            message.direction ===
              "outgoing" &&
            (
              message.source ===
                "campaign_outreach" ||
              message.campaignId ===
                lead.campaignId ||
              message.leadId ===
                lead.id
            ),
        )
        .map(
          (message) =>
            message.atMs,
        )
        .sort(
          (
            first,
            second,
          ) =>
            first - second,
        )[0] ||
      lead.outreachSentAtMs ||
      0;

    const hasRealReply =
      chat.messages.some(
        (message) =>
          message.direction ===
            "incoming" &&
          (
            !campaignSendAtMs ||
            message.atMs >=
              campaignSendAtMs
          ),
      );

    /*
     * A real incoming Zernio message promotes Sent -> Replied.
     * It must NOT downgrade Interested / Meeting.
     */
    if (
      hasRealReply &&
      outreachLifecycleRank(stage) <
        outreachLifecycleRank(
          "Replied",
        )
    ) {
      stage = "Replied";
      effectiveOutreachStatus =
        "replied";
    } else if (
      hasRealReply &&
      ![
        "interested",
        "qualified",
        "positive",
        "meeting",
        "booked",
      ].some(
        (status) =>
          effectiveOutreachStatus.includes(
            status,
          ),
      )
    ) {
      effectiveOutreachStatus =
        "replied";
    }
  }

  return {
    stage,
    outreachStatus:
      effectiveOutreachStatus,
    avatarUrl:
      chat?.avatarUrl ||
      lead.avatarUrl,
    lastActivityAt:
      Math.max(
        lead.lastActivityAt,
        latestMessageAt,
      ),
  };
}

function isRedditSystemLead(lead: RedditLead) {
  if (lead.platform === "linkedin") {
    return false;
  }

  const username = lead.username.toLowerCase();

  return (
    username.startsWith("#") ||
    username === "reddit" ||
    username === "redditadmin" ||
    username === "automoderator" ||
    username === "[deleted]"
  );
}

function stageFromRelationship(data: DocumentData) {
  return readString(data.stage);
}

function relationshipUsername(data: DocumentData) {
  const direct =
    readString(data.redditUsername) ||
    readString(data.username);

  if (direct) {
    return normalizeRedditUsername(direct).toLowerCase();
  }

  const personKey = readString(data.personKey);

  if (personKey.toLowerCase().startsWith("reddit:")) {
    return personKey.slice("reddit:".length).trim().toLowerCase();
  }

  return "";
}

function formatAge(timestamp: number) {
  if (!timestamp) return "—";

  const diff = Math.max(0, Date.now() - timestamp);
  const minutes = Math.floor(diff / 60_000);

  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;

  const hours = Math.floor(minutes / 60);

  if (hours < 24) return `${hours}h`;

  const days = Math.floor(hours / 24);

  if (days < 30) return `${days}d`;

  return `${Math.floor(days / 30)}mo`;
}

function normalizeStage(stage: LeadStage) {
  return stage.trim().toLowerCase();
}

function displayStage(stage: LeadStage) {
  const normalized =
    normalizeStage(stage);

  if (normalized === "qualified") {
    return "Interested";
  }

  if (normalized === "meeting") {
    return "Meeting";
  }

  if (normalized === "replied") {
    return "Replied";
  }

  if (normalized === "sent") {
    return "Sent";
  }

  if (normalized === "sending") {
    return "Sending";
  }

  if (
    normalized ===
      "connection requested" ||
    normalized ===
      "connection request sent"
  ) {
    return "Connection request sent";
  }

  if (
    normalized ===
      "already contacted"
  ) {
    return "Already contacted";
  }

  if (
    normalized === "skipped" ||
    normalized === "could not send"
  ) {
    return "Could not send";
  }

  if (
    normalized === "failed" ||
    normalized ===
      "send_blocked" ||
    normalized ===
      "send_unknown" ||
    normalized ===
      "rate_limited"
  ) {
    return "Not sent";
  }

  if (
    normalized === "new lead" ||
    normalized === "new" ||
    normalized === "found" ||
    normalized ===
      "not_started" ||
    normalized === "not started" ||
    normalized === "not sent"
  ) {
    return "Not sent";
  }

  return stage || "Not sent";
}

function outreachLifecycleRank(stage: LeadStage) {
  const normalized = normalizeStage(stage);

  if (normalized === "meeting") return 6;
  if (normalized === "qualified" || normalized === "interested") return 5;
  if (normalized === "replied") return 4;
  if (
    normalized === "sent" ||
    normalized ===
      "connection requested" ||
    normalized ===
      "connection request sent" ||
    normalized ===
      "already contacted"
  ) {
    return 3;
  }
  if (normalized === "sending") return 2;
  /* Technical failure states never promote the visible sales lifecycle. */
  return 0;
}

function mergeOutreachStage(
  outreachStage: LeadStage,
  relationshipStage?: string,
): LeadStage {
  const relationship = readString(relationshipStage);

  if (!relationship) {
    return outreachStage;
  }

  /*
   * Relationship stages may know that a prospect replied / became interested /
   * booked a meeting. They may promote the lifecycle, but generic values such
   * as "Not sent" must never downgrade a real Sent status.
   */
  return outreachLifecycleRank(relationship) > outreachLifecycleRank(outreachStage)
    ? relationship
    : outreachStage;
}

function stageClass(stage: LeadStage) {
  const normalized = normalizeStage(stage);

  if (normalized === "qualified") return "interested";
  if (normalized === "meeting") return "meeting";

  return "";
}



const SearchIcon = () => (
  <svg width="14" height="14" fill="none" viewBox="0 0 16 16">
    <path
      d="M15 15L11.5013 11.5013M11.5013 11.5013C12.6145 10.3881 13.303 8.85018 13.303 7.15152C13.303 3.75413 10.5489 1 7.15152 1C3.75413 1 1 3.75413 1 7.15152C1 10.5489 3.75413 13.303 7.15152 13.303C8.85018 13.303 10.3881 12.6145 11.5013 11.5013Z"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const FilterIcon = () => (
  <svg width="16" height="16" fill="none" viewBox="0 0 16 16">
    <path
      d="M1 3H15M3 8H13M5 13H11"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const PeopleIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none">
    <path
      d="M8 15c3.866 0 7-3.134 7-7S11.866 1 8 1 1 4.134 1 8s3.134 7 7 7Z"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M5.29 9.4c.31 1.21 1.41 2.1 2.71 2.1s2.4-.89 2.71-2.1"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
    <circle cx="5.55" cy="6.25" r="1.05" fill="currentColor" />
    <circle cx="10.45" cy="6.25" r="1.05" fill="currentColor" />
  </svg>
);

const SendIcon = () => (
  <svg width="16" height="16" fill="none" viewBox="0 0 16 16">
    <path
      d="M14.5 1.75L7.2 14.25L5.85 9.1L1.5 6.4L14.5 1.75Z"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M5.9 9.05L14.5 1.75"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
    />
  </svg>
);

const ReplyIcon = () => (
  <svg width="16" height="16" fill="none" viewBox="0 0 16 16">
    <path
      d="M2 3.5C2 2.672 2.672 2 3.5 2H12.5C13.328 2 14 2.672 14 3.5V9.5C14 10.328 13.328 11 12.5 11H7L3.5 14V11H3.5C2.672 11 2 10.328 2 9.5V3.5Z"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);
const InterestedIcon = () => (
  <svg width="16" height="16" fill="none" viewBox="0 0 16 16">
    <path
      d="M6.70312 1.42297C7.41906.707 8.57997.707 9.2959 1.42297L10.1133 2.23938C10.2696 2.39548 10.4813 2.48352 10.7021 2.48352H11.6836C12.6959 2.48376 13.5165 3.30421 13.5166 4.31653V5.29797C13.5167 5.51888 13.6045 5.73063 13.7607 5.88684L14.5771 6.70325C15.2931 7.41914 15.293 8.58001 14.5771 9.29602L13.7607 10.1134C13.6045 10.2697 13.5166 10.4813 13.5166 10.7023V11.6837C13.5164 12.6959 12.6958 13.5165 11.6836 13.5167H10.7021C10.4812 13.5167 10.2696 13.6046 10.1133 13.7609L9.2959 14.5773C8.57996 15.2931 7.41904 15.2932 6.70312 14.5773L5.88672 13.7609C5.73051 13.6046 5.51875 13.5168 5.29785 13.5167H4.31641C3.30406 13.5167 2.48363 12.696 2.4834 11.6837V10.7023C2.4834 10.4813 2.39536 10.2696 2.23926 10.1134L1.42285 9.29602C.706892 8.58002.706892 7.41918 1.42285 6.70325L2.23926 5.88684C2.39538 5.73064 2.48332 5.51882 2.4834 5.29797V4.31653C2.48346 3.30409 3.30396 2.48356 4.31641 2.48352H5.29785C5.5187 2.48344 5.73052 2.39552 5.88672 2.23938L6.70312 1.42297Z"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
    <path
      d="M5.5 8L7.1875 9.75L10.5 5.75"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);


const MeetingIcon = () => (
  <svg width="16" height="16" fill="none" viewBox="0 0 16 16">
    <rect x="2" y="3.5" width="12" height="10.5" rx="2" stroke="currentColor" strokeWidth="1.5" />
    <path d="M5 1.5V5M11 1.5V5M2 7H14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

const RedditIcon = () => (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
    <path
      d="M12.72 7.22c.79 0 1.43.64 1.43 1.43 0 .5-.26.94-.65 1.2.03.17.05.34.05.51 0 2.15-2.48 3.89-5.54 3.89s-5.54-1.74-5.54-3.89c0-.18.02-.35.05-.52a1.43 1.43 0 1 1 1.63-2.3c.98-.67 2.32-1.08 3.8-1.09l.72-3.34 2.35.5a1.2 1.2 0 1 1-.16.74l-1.52-.32-.52 2.43c1.42.1 2.69.52 3.63 1.16.08-.2.2-.4.37-.56.26-.22.58-.34.92-.34Z"
      fill="currentColor"
    />
    <circle cx="5.58" cy="9.72" r=".82" fill="#ff4500" />
    <circle cx="10.42" cy="9.72" r=".82" fill="#ff4500" />
    <path
      d="M5.62 11.54c.7.53 1.48.78 2.38.78.91 0 1.71-.27 2.4-.8"
      stroke="#ff4500"
      strokeWidth=".85"
      strokeLinecap="round"
    />
  </svg>
);




const LinkedInIcon = () => (
  <img
    src={LINKEDIN_BRANDFETCH_LOGO_URL}
    alt=""
    aria-hidden="true"
  />
);


function isLinkedInLead(
  lead: Pick<
    RedditLead,
    "platform" | "profileUrl" | "linkedinId" | "sourceLeadId" | "id"
  >,
) {
  if (lead.platform === "linkedin") {
    return true;
  }

  const values = [
    lead.profileUrl,
    lead.linkedinId,
    lead.sourceLeadId,
    lead.id,
  ]
    .filter(Boolean)
    .map((value) => String(value).toLowerCase());

  return values.some(
    (value) =>
      value.startsWith("linkedin_") ||
      value.includes("linkedin.com/in/") ||
      value.includes("www.linkedin.com/in/"),
  );
}







function LeadAvatar({ lead }: { lead: RedditLead }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [lead.avatarUrl]);

  if (
    isLinkedInLead(lead) &&
    (!lead.avatarUrl || failed)
  ) {
    const initials = (lead.displayName || lead.username || "L")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join("");

    return (
      <span
        className="lead-avatar flex items-center justify-center bg-zinc-200 text-[9px] font-medium text-zinc-600"
        title={lead.displayName || lead.username}
      >
        {initials || "L"}
      </span>
    );
  }

  const src =
    lead.avatarUrl && !failed
      ? lead.avatarUrl
      : getRedditFallbackAvatar(lead.username || "reddit");

  const label =
    isLinkedInLead(lead)
      ? lead.displayName || lead.username
      : `u/${lead.username}`;

  return (
    <img
      className="lead-avatar"
      src={src}
      alt={`${label} avatar`}
      title={label}
      referrerPolicy="no-referrer"
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
    />
  );
}

function LeadRow({
  lead,
  onOpen,
}: {
  lead: RedditLead;
  onOpen: (lead: RedditLead) => void;
}) {
  const linkedInLead = isLinkedInLead(lead);

  const label =
    linkedInLead
      ? lead.displayName || lead.username
      : `u/${lead.username}`;

  return (
    <button
      type="button"
      className="lead-row"
      onClick={() => onOpen(lead)}
      aria-label={`Open lead details for ${label}`}
    >
      <div className="lead-row-inner">
        <div className="lead-primary">
          <div className="lead-avatar-wrap">
            <LeadAvatar lead={lead} />
          </div>

          <div className="lead-name-wrap">
            <h2 className="lead-name">{label}</h2>
          </div>
        </div>

        <div className="source-column">
          {linkedInLead ? (
            <span className="reddit-pill">
              <span className="linkedin-mark">
                <LinkedInIcon />
              </span>
              <span>LinkedIn</span>
            </span>
          ) : (
            <span className="reddit-pill">
              <span className="reddit-mark">
                <RedditIcon />
              </span>
              <span>Reddit</span>
            </span>
          )}
        </div>

        <span className={`stage-column ${stageClass(lead.stage)}`}>
          {displayStage(lead.stage)}
        </span>

        <span className="time-column">
          {formatAge(lead.lastActivityAt)}
        </span>
      </div>
    </button>
  );
}

function LeadSection({
  title,
  leads,
  onOpen,
}: {
  title: string;
  leads: RedditLead[];
  onOpen: (lead: RedditLead) => void;
}) {
  if (!leads.length) return null;

  return (
    <section className="list-section">
      <div className="section-header">
        <div className="section-header-inner">{title}</div>
      </div>

      {leads.map((lead) => (
        <LeadRow
          key={lead.id}
          lead={lead}
          onOpen={onOpen}
        />
      ))}
    </section>
  );
}

export default function CampaignLeadsPage() {
  const params = useParams<{ id: string | string[] }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname() || "/campaigns";

  const {
    user: currentUser,
    loading: workspaceLoading,
    organisationId,
    workspaceId,
  } = useWorkspace();

  const workspaceContext = useMemo<BanticoWorkspaceContext | null>(() => {
    const cleanOrganisationId = cleanWorkspaceId(organisationId);
    const cleanWorkspaceIdValue = cleanWorkspaceId(workspaceId);

    if (!cleanOrganisationId || !cleanWorkspaceIdValue) {
      return null;
    }

    return {
      organisationId: cleanOrganisationId,
      workspaceId: cleanWorkspaceIdValue,
    };
  }, [organisationId, workspaceId]);

  const currentUserId = currentUser?.uid ?? null;

  const campaignId = useMemo(() => {
    const raw = params?.id;
    return cleanWorkspaceId(Array.isArray(raw) ? raw[0] : raw);
  }, [params]);

  const requestedFilter = searchParams.get("filter");

  const initialView: LeadView =
    requestedFilter === "interested"
      ? "interested"
      : requestedFilter === "replied"
        ? "replied"
        : requestedFilter === "sent"
          ? "sent"
          : requestedFilter === "meeting"
            ? "meeting"
            : "all";

  const [query, setQuery] = useState("");
  const [view, setView] = useState<LeadView>(initialView);
  const [stageMenuOpen, setStageMenuOpen] = useState(false);
  const [stageFilter, setStageFilter] = useState("All stages");
  const [campaignName, setCampaignName] = useState("Campaign");
  const [baseName, setBaseName] = useState("Customer base");
  const [campaignMeta, setCampaignMeta] = useState<CampaignOperationalMeta>({
    status: "",
    channel: "",
    flowName: "",
    messageName: "",
    updatedAtMs: 0,
  });
  const [campaignExists, setCampaignExists] = useState<boolean | null>(null);
  const [isContentCampaign, setIsContentCampaign] = useState(false);
  const [redditLeads, setRedditLeads] = useState<RedditLead[]>([]);
  const [canonicalLeadDetails, setCanonicalLeadDetails] = useState<
    Record<string, RedditLead>
  >({});
  const [selectedLead, setSelectedLead] =
    useState<RedditLead | null>(null);
  const [relationshipStages, setRelationshipStages] = useState<
    Record<string, string>
  >({});

  const [
    campaignOutreachByLeadId,
    setCampaignOutreachByLeadId,
  ] = useState<
    Record<string, CampaignOutreachAudit>
  >({});

  const [
    leadChatActivity,
    setLeadChatActivity,
  ] = useState<
    Record<string, LeadChatActivity>
  >({});

  const stageMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const nextView: LeadView =
      requestedFilter === "interested"
        ? "interested"
        : requestedFilter === "replied"
          ? "replied"
          : requestedFilter === "sent"
            ? "sent"
            : requestedFilter === "meeting"
              ? "meeting"
              : "all";

    setView(nextView);
  }, [requestedFilter]);


  useEffect(() => {
    /*
     * WorkspaceContext is the only source of truth.
     * When an internal admin opens Kevin/Omar/etc., organisationId/workspaceId
     * already point at that customer base. Never search other workspaces from
     * the authenticated user's ownership or People membership.
     */
    setCampaignName("Campaign");
    setBaseName("Customer base");
    setCampaignMeta({
      status: "",
      channel: "",
      flowName: "",
      messageName: "",
      updatedAtMs: 0,
    });
    setCampaignExists(null);
    setIsContentCampaign(false);
    setRedditLeads([]);
    setCanonicalLeadDetails({});
    setSelectedLead(null);
    setRelationshipStages({});
    setCampaignOutreachByLeadId({});
    setLeadChatActivity({});

    if (
      workspaceLoading ||
      !currentUser ||
      !workspaceContext ||
      !campaignId
    ) {
      return;
    }
  }, [
    currentUserId,
    workspaceLoading,
    campaignId,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!currentUserId || !workspaceContext) {
      setBaseName("Customer base");
      return;
    }

    return onSnapshot(
      getWorkspaceRef(workspaceContext),
      (snapshot) => {
        if (!snapshot.exists()) {
          setBaseName("Customer base");
          return;
        }

        const data = snapshot.data() as Record<string, unknown>;

        setBaseName(
          readString(data.companyName) ||
            readString(data.businessName) ||
            readString(data.name) ||
            readString(data.website) ||
            "Customer base",
        );
      },
      (error) => {
        console.error(
          "[Bantico Campaign Leads] Could not load customer base:",
          error,
        );
        setBaseName("Customer base");
      },
    );
  }, [
    currentUserId,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!currentUserId || !workspaceContext || !campaignId) {
      setCampaignName("Campaign");
      setCampaignMeta({
        status: "",
        channel: "",
        flowName: "",
        messageName: "",
        updatedAtMs: 0,
      });
      setCampaignExists(null);
      setIsContentCampaign(false);
      return;
    }

    const campaignReference = getCampaignRef(
      workspaceContext,
      campaignId,
    );

    return onSnapshot(
      campaignReference,
      (snapshot) => {
        if (!snapshot.exists()) {
          setCampaignExists(false);
          setIsContentCampaign(false);
          setCampaignName("Campaign");
          return;
        }

        const data = snapshot.data() as Record<string, unknown>;

        const campaignType =
          readString(data.campaignType).toLowerCase();

        const contentCampaign =
          campaignType === "brand_text_preview" ||
          campaignType === "brand_content" ||
          campaignType === "brand_monthly_content" ||
          campaignType.startsWith("brand_content_") ||
          data.preview === true ||
          Boolean(readString(data.previewNarrative)) ||
          Boolean(
            data.brandProfile &&
              data.siteEvidence &&
              Array.isArray(data.platforms),
          );

        setCampaignExists(true);
        setIsContentCampaign(contentCampaign);
        setCampaignName(
          readString(data.name) ||
          readString(data.campaignName) ||
          readString(data.title) ||
          "Campaign",
        );

        setCampaignMeta({
          status:
            readString(data.status) ||
            readString(data.state) ||
            (data.completed === true ? "Completed" : ""),
          channel:
            readString(data.sourcePlatform) ||
            readString(data.platform) ||
            readString(data.source) ||
            "",
          flowName:
            readString(data.automationFlowName) ||
            readString(data.flowName),
          messageName:
            readString(data.openerMessageName) ||
            readString(data.messageName),
          updatedAtMs:
            toMillis(data.lastActiveAt) ||
            toMillis(data.updatedAt) ||
            toMillis(data.completedAt) ||
            toMillis(data.createdAt),
        });
      },
      (error) => {
        console.error(
          "[Bantico Campaign Leads] Could not load campaign:",
          error,
        );
        setCampaignExists(false);
        setIsContentCampaign(false);
      },
    );
  }, [
    currentUserId,
    campaignId,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!isContentCampaign || !campaignId) {
      return;
    }

    const contentBasePath =
      pathname.startsWith("/admin/")
        ? "/admin/content"
        : "/content";

    router.replace(
      `${contentBasePath}/${encodeURIComponent(campaignId)}`,
    );
  }, [
    isContentCampaign,
    campaignId,
    pathname,
    router,
  ]);

  useEffect(() => {
    if (!currentUserId || !workspaceContext || !campaignId) {
      setRedditLeads([]);
      return;
    }

    const leadsReference = getCampaignLeadsRef(
      workspaceContext,
      campaignId,
    );

    console.debug(
      "[Bantico Campaign Leads] Loading campaign Leads from:",
      `/Organisation/${workspaceContext.organisationId}/WorkSpace/${workspaceContext.workspaceId}/Campaigns/${campaignId}/Leads`,
    );

    return onSnapshot(
      leadsReference,
      (snapshot) => {
        const leads = snapshot.docs
          .map(mapRedditLeadDocument)
          .map((lead) => ({
            ...lead,
            campaignId: lead.campaignId || campaignId,
          }))
          .filter((lead) => !isRedditSystemLead(lead))
          .sort(
            (first, second) =>
              second.lastActivityAt - first.lastActivityAt ||
              second.matchScore - first.matchScore ||
              first.username.localeCompare(second.username),
          );

        setRedditLeads(leads);
      },
      (error) => {
        console.error(
          "[Bantico Campaign Leads] Could not load campaign Leads:",
          error,
        );
        setRedditLeads([]);
      },
    );
  }, [
    currentUserId,
    campaignId,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (
      !currentUserId ||
      !workspaceContext ||
      !campaignId
    ) {
      setCampaignOutreachByLeadId({});
      return;
    }

    const outreachReference =
      getCampaignOutreachRef(
        workspaceContext,
        campaignId,
      );

    return onSnapshot(
      outreachReference,
      (snapshot) => {
        const next:
          Record<
            string,
            CampaignOutreachAudit
          > = {};

        snapshot.docs.forEach(
          (document) => {
            const data =
              document.data() as
                DocumentData;

            const leadId =
              readString(data.leadId) ||
              document.id;

            if (!leadId) {
              return;
            }

            next[leadId] = {
              leadId,
              status:
                normalizeOutreachStatus(
                  data.status ||
                    data.outreachStatus,
                ),
              failureCode:
                readString(
                  data.failureCode,
                ),
              permanent:
                data.permanent ===
                  true ||
                data.outreachFailurePermanent ===
                  true,
              sentAtMs:
                toMillis(
                  data.requestedAt ||
                    data.sentAt ||
                    data.outreachSentAt,
                ),
              updatedAtMs:
                toMillis(
                  data.sentAt ||
                    data.requestedAt ||
                    data.failedAt ||
                    data.skippedAt ||
                    data.updatedAt ||
                    data.createdAt,
                ),
            };
          },
        );

        setCampaignOutreachByLeadId(
          next,
        );
      },
      (error) => {
        console.error(
          "[Bantico Campaign Leads] Could not load campaign Outreach:",
          error,
        );
        setCampaignOutreachByLeadId({});
      },
    );
  }, [
    currentUserId,
    campaignId,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!currentUserId || !workspaceContext) {
      setCanonicalLeadDetails({});
      return;
    }

    const workspaceLeadsReference = collection(
      getWorkspaceRef(workspaceContext),
      "Leads",
    );

    console.debug(
      "[Bantico Campaign Leads] Loading canonical workspace Leads from:",
      `/Organisation/${workspaceContext.organisationId}/WorkSpace/${workspaceContext.workspaceId}/Leads`,
    );

    return onSnapshot(
      workspaceLeadsReference,
      (snapshot) => {
        const details: Record<string, RedditLead> = {};

        snapshot.docs
          .map(mapRedditLeadDocument)
          .forEach((lead) => {
            details[`id:${lead.id}`] = lead;

            if (lead.sourceLeadId) {
              details[`id:${lead.sourceLeadId}`] = lead;
            }

            if (
              lead.platform === "reddit" &&
              lead.username
            ) {
              details[`user:${lead.username.toLowerCase()}`] = lead;
            }
          });

        setCanonicalLeadDetails(details);
      },
      (error) => {
        console.error(
          "[Bantico Campaign Leads] Could not load canonical workspace Leads:",
          error,
        );
        setCanonicalLeadDetails({});
      },
    );
  }, [
    currentUserId,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (
      campaignMeta.channel.trim().toLowerCase() === "linkedin"
    ) {
      return;
    }

    if (
      !currentUserId ||
      !workspaceContext
    ) {
      return;
    }

    let disposed = false;
    let syncInFlight = false;
    let lastSyncStartedAtMs = 0;

    const runSync = async () => {
      const nowMs = Date.now();

      if (
        disposed ||
        syncInFlight ||
        document.visibilityState ===
          "hidden" ||
        (
          lastSyncStartedAtMs > 0 &&
          nowMs - lastSyncStartedAtMs <
            LEADS_SYNC_INTERVAL_MS
        )
      ) {
        return;
      }

      if (!currentUser) {
        return;
      }

      lastSyncStartedAtMs = nowMs;
      syncInFlight = true;

      try {
        await syncLeadsRedditChats(
          currentUser,
          workspaceContext,
        );
      } catch (error) {
        /*
         * Existing Firebase data stays visible if a background sync fails.
         * The next interval / focus will retry.
         */
        console.error(
          "[Bantico Campaign Leads] Reddit chat sync failed:",
          error,
        );
      } finally {
        syncInFlight = false;
      }
    };

    const handleFocus = () => {
      void runSync();
    };

    const handleVisibilityChange =
      () => {
        if (
          document.visibilityState ===
          "visible"
        ) {
          void runSync();
        }
      };

    void runSync();

    const intervalId =
      window.setInterval(
        () => {
          void runSync();
        },
        LEADS_SYNC_INTERVAL_MS,
      );

    window.addEventListener(
      "focus",
      handleFocus,
    );

    document.addEventListener(
      "visibilitychange",
      handleVisibilityChange,
    );

    return () => {
      disposed = true;

      window.clearInterval(
        intervalId,
      );

      window.removeEventListener(
        "focus",
        handleFocus,
      );

      document.removeEventListener(
        "visibilitychange",
        handleVisibilityChange,
      );
    };
  }, [
    currentUserId,
    campaignMeta.channel,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (
      !currentUserId ||
      !workspaceContext
    ) {
      setLeadChatActivity({});
      return;
    }

    const chatsReference =
      collection(
        getWorkspaceRef(
          workspaceContext,
        ),
        campaignMeta.channel.trim().toLowerCase() === "linkedin"
          ? "linkedinChats"
          : "redditChats",
      );

    const messageUnsubscribes =
      new Map<
        string,
        () => void
      >();

    const clearMessageListeners =
      () => {
        messageUnsubscribes.forEach(
          (unsubscribe) =>
            unsubscribe(),
        );

        messageUnsubscribes.clear();
      };

    const unsubscribeChats =
      onSnapshot(
        chatsReference,
        (snapshot) => {
          clearMessageListeners();

          const liveChatIds =
            new Set(
              snapshot.docs.map(
                (document) =>
                  document.id,
              ),
            );

          snapshot.docs.forEach(
            (chatDocument) => {
              const data =
                chatDocument.data();

              const isLinkedInChat =
                campaignMeta.channel.trim().toLowerCase() ===
                "linkedin";

              const rawParticipantName =
                readString(data.participantName) ||
                readString(data.displayName) ||
                readString(data.participantUsername) ||
                readString(data.redditUsername) ||
                readString(data.username) ||
                readString(data.linkedinName);

              const username =
                isLinkedInChat
                  ? rawParticipantName
                  : normalizeRedditUsername(
                      rawParticipantName,
                    );

              if (!username) {
                return;
              }

              const chatCampaignId = readString(data.campaignId);

              if (chatCampaignId && chatCampaignId !== campaignId) {
                return;
              }

              const meta = {
                chatId:
                  chatDocument.id,
                username,
                /*
                 * Use the canonical real Zernio Reddit profile image.
                 */
                avatarUrl:
                  normalizeAvatarUrl(
                    readString(
                      data.participantPicture ||
                      data.participantAvatarUrl ||
                      data.avatarUrl ||
                      data.profilePictureUrl,
                    ),
                  ) ||
                  undefined,
                campaignId: chatCampaignId,
                leadId:
                  readString(
                    data.leadId,
                  ),
                intent:
                  readString(
                    data.intent ||
                    data.intentLabel ||
                    data.replyIntent ||
                    data.classification ||
                    data.status,
                  ),
              };

              setLeadChatActivity(
                (current) => ({
                  ...current,
                  [chatDocument.id]: {
                    ...meta,
                    messages:
                      current[
                        chatDocument.id
                      ]?.messages ||
                      [],
                  },
                }),
              );

              const unsubscribeMessages =
                onSnapshot(
                  collection(
                    chatDocument.ref,
                    "messages",
                  ),
                  (
                    messagesSnapshot,
                  ) => {
                    const messages =
                      messagesSnapshot.docs
                        .map(
                          (
                            messageDocument,
                          ) =>
                            mapLeadChatMessage(
                              messageDocument.id,
                              messageDocument.data(),
                            ),
                        )
                        .filter(
                          (
                            message,
                          ): message is LeadChatMessage =>
                            message !==
                            null,
                        )
                        .sort(
                          (
                            first,
                            second,
                          ) =>
                            first.atMs -
                            second.atMs,
                        );

                    setLeadChatActivity(
                      (current) => ({
                        ...current,
                        [chatDocument.id]: {
                          ...meta,
                          messages,
                        },
                      }),
                    );
                  },
                  (error) => {
                    console.error(
                      `[Bantico Campaign Leads] Could not load ${campaignMeta.channel || "campaign"} messages for ${username}:`,
                      error,
                    );
                  },
                );

              messageUnsubscribes.set(
                chatDocument.id,
                unsubscribeMessages,
              );
            },
          );

          setLeadChatActivity(
            (current) =>
              Object.fromEntries(
                Object.entries(
                  current,
                ).filter(
                  ([chatId]) =>
                    liveChatIds.has(
                      chatId,
                    ),
                ),
              ),
          );
        },
        (error) => {
          console.error(
            `[Bantico Campaign Leads] Could not load ${
              campaignMeta.channel.trim().toLowerCase() === "linkedin"
                ? "linkedinChats"
                : "redditChats"
            }:`,
            error,
          );

          setLeadChatActivity({});
        },
      );

    return () => {
      unsubscribeChats();
      clearMessageListeners();
    };
  }, [
    currentUserId,
    campaignId,
    campaignMeta.channel,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!currentUserId || !workspaceContext) return;

    const relationshipsReference = collection(
      getWorkspaceRef(workspaceContext),
      "relationships",
    );

    return onSnapshot(
      relationshipsReference,
      (snapshot) => {
        const stages: Record<string, string> = {};

        snapshot.docs.forEach((relationship) => {
          const data = relationship.data();
          const username = relationshipUsername(data);
          const stage = stageFromRelationship(data);

          if (username && stage) {
            stages[username] = stage;
          }
        });

        setRelationshipStages(stages);
      },
      (error) => {
        console.error("Could not load lead stages:", error);
      },
    );
  }, [
    currentUserId,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!stageMenuOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (
        stageMenuRef.current &&
        !stageMenuRef.current.contains(event.target as Node)
      ) {
        setStageMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setStageMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [stageMenuOpen]);

  const evidenceMergedLeads = useMemo(() => {
    return redditLeads.map((lead) => {
      const canonical =
        canonicalLeadDetails[`id:${lead.sourceLeadId || lead.id}`] ||
        canonicalLeadDetails[`id:${lead.id}`] ||
        (
          lead.platform === "reddit"
            ? canonicalLeadDetails[`user:${lead.username.toLowerCase()}`]
            : undefined
        );

      if (!canonical) {
        return lead;
      }

      const canonicalContacted =
        leadHasDurableContactHistory(
          canonical,
        );

      const mergedOutreachStatus =
        isSuccessfulFirstTouchStatus(
          lead.outreachStatus,
        )
          ? lead.outreachStatus
          : canonicalContacted
            ? (
                canonical.outreachStatus &&
                canonical.outreachStatus !==
                  "not_started"
                  ? canonical.outreachStatus
                  : "already_contacted"
              )
            : lead.outreachStatus;

      const mergedStage =
        canonicalContacted
          ? deriveLeadStage({
              outreachStatus:
                mergedOutreachStatus,
              linkedinPreviouslyInvited:
                canonical.linkedinPreviouslyInvited,
              linkedinDoNotResend:
                canonical.linkedinDoNotResend,
              outreachFailurePermanent:
                canonical.outreachFailurePermanent,
            })
          : lead.stage;

      return {
        ...lead,
        displayName: lead.displayName || canonical.displayName,
        avatarUrl: lead.avatarUrl || canonical.avatarUrl,
        profileUrl: lead.profileUrl || canonical.profileUrl,
        platform: lead.platform || canonical.platform,

        linkedinId:
          lead.linkedinId || canonical.linkedinId,
        linkedinProfileUrl:
          lead.linkedinProfileUrl || canonical.linkedinProfileUrl,
        linkedinPublicIdentifier:
          lead.linkedinPublicIdentifier ||
          canonical.linkedinPublicIdentifier,
        firstName:
          lead.firstName || canonical.firstName,
        lastName:
          lead.lastName || canonical.lastName,
        headline:
          lead.headline || canonical.headline,
        location:
          lead.location || canonical.location,
        summary:
          lead.summary || canonical.summary,
        about:
          lead.about || canonical.about,
        jobTitle:
          lead.jobTitle || canonical.jobTitle,
        companyName:
          lead.companyName || canonical.companyName,
        currentRole:
          lead.currentRole || canonical.currentRole,
        workExperience:
          lead.workExperience?.length
            ? lead.workExperience
            : canonical.workExperience,
        education:
          lead.education?.length
            ? lead.education
            : canonical.education,
        foundAtMs:
          lead.foundAtMs || canonical.foundAtMs,

        matchScore: lead.matchScore || canonical.matchScore,
        signal: canonical.signal || lead.signal,
        whyTheyMatch: canonical.whyTheyMatch || lead.whyTheyMatch,
        buyingSignal: canonical.buyingSignal || lead.buyingSignal,
        sourceText: canonical.sourceText || lead.sourceText,
        sourceTitle: canonical.sourceTitle || lead.sourceTitle,
        sourceUrl: canonical.sourceUrl || lead.sourceUrl,
        sourceSubreddit:
          canonical.sourceSubreddit || lead.sourceSubreddit,
        evidence:
          canonical.evidence?.length
            ? canonical.evidence
            : lead.evidence,
        outreachMessage:
          lead.outreachMessage || canonical.outreachMessage,

        stage:
          mergedStage,

        outreachStatus:
          mergedOutreachStatus,

        outreachSentAtMs:
          Math.max(
            lead.outreachSentAtMs || 0,
            canonical.outreachSentAtMs || 0,
          ),

        everContactedAtMs:
          Math.max(
            lead.everContactedAtMs || 0,
            canonical.everContactedAtMs || 0,
          ),

        linkedinInviteSentAtMs:
          Math.max(
            lead.linkedinInviteSentAtMs || 0,
            canonical.linkedinInviteSentAtMs || 0,
          ),

        automatedOpenerSentAtMs:
          Math.max(
            lead.automatedOpenerSentAtMs || 0,
            canonical.automatedOpenerSentAtMs || 0,
          ),

        lastOutgoingMessageAtMs:
          Math.max(
            lead.lastOutgoingMessageAtMs || 0,
            canonical.lastOutgoingMessageAtMs || 0,
          ),

        linkedinDoNotResend:
          lead.linkedinDoNotResend ||
          canonical.linkedinDoNotResend,

        linkedinPreviouslyInvited:
          lead.linkedinPreviouslyInvited ||
          canonical.linkedinPreviouslyInvited,

        outreachFailurePermanent:
          lead.outreachFailurePermanent ||
          canonical.outreachFailurePermanent,

        lastActivityAt:
          Math.max(
            lead.lastActivityAt || 0,
            canonical.lastActivityAt || 0,
            canonical.outreachSentAtMs || 0,
            canonical.everContactedAtMs || 0,
            canonical.linkedinInviteSentAtMs || 0,
          ),

        sourceLeadId:
          lead.sourceLeadId || canonical.sourceLeadId || canonical.id,
      };
    });
  }, [redditLeads, canonicalLeadDetails]);

  const enrichedLeads = useMemo(() => {
    const chats =
      Object.values(
        leadChatActivity,
      );

    return evidenceMergedLeads.map((lead) => {
      const campaignAudit =
        campaignOutreachByLeadId[
          lead.sourceLeadId ||
          lead.id
        ] ||
        campaignOutreachByLeadId[
          lead.id
        ];

      let auditMergedLead =
        lead;

      if (campaignAudit) {
        const auditStatus =
          campaignAudit.status;

        const auditSaysSent =
          isSuccessfulFirstTouchStatus(
            auditStatus,
          );

        const auditSaysAlreadyContacted =
          auditStatus ===
            "skipped_already_contacted" ||
          auditStatus ===
            "already_contacted" ||
          campaignAudit.failureCode ===
            "linkedin_cannot_resend_yet";

        const auditSaysSkipped =
          auditStatus === "skipped" ||
          (
            auditStatus ===
              "connection_request_failed" &&
            campaignAudit.permanent
          );

        const effectiveStatus =
          auditSaysSent
            ? auditStatus
            : auditSaysAlreadyContacted
              ? "already_contacted"
              : auditSaysSkipped
                ? "could_not_send"
                : lead.outreachStatus;

        if (
          auditSaysSent ||
          auditSaysAlreadyContacted ||
          auditSaysSkipped
        ) {
          auditMergedLead = {
            ...lead,
            outreachStatus:
              effectiveStatus,
            stage:
              deriveLeadStage({
                outreachStatus:
                  effectiveStatus,
                linkedinPreviouslyInvited:
                  auditSaysAlreadyContacted ||
                  lead.linkedinPreviouslyInvited,
                linkedinDoNotResend:
                  auditSaysAlreadyContacted ||
                  lead.linkedinDoNotResend,
                outreachFailurePermanent:
                  auditSaysSkipped ||
                  lead.outreachFailurePermanent,
              }),
            outreachSentAtMs:
              Math.max(
                auditMergedLead.outreachSentAtMs || 0,
                auditSaysSent
                  ? campaignAudit.sentAtMs
                  : 0,
              ),
            lastActivityAt:
              Math.max(
                lead.lastActivityAt || 0,
                campaignAudit.updatedAtMs || 0,
              ),
          };
        }
      }

      const matchingChat =
        chats
          .filter(
            (chat) => {
              if (
                chat.leadId &&
                chat.leadId !== lead.id
              ) {
                return false;
              }

              if (
                chat.campaignId &&
                lead.campaignId &&
                chat.campaignId !==
                  lead.campaignId
              ) {
                return false;
              }

              return (
                chat.leadId ===
                  lead.id ||
                chat.username.toLowerCase() ===
                  auditMergedLead.username.toLowerCase()
              );
            },
          )
          .sort(
            (first, second) => {
              const firstLatest =
                first.messages.reduce(
                  (latest, message) =>
                    Math.max(
                      latest,
                      message.atMs,
                    ),
                  0,
                );

              const secondLatest =
                second.messages.reduce(
                  (latest, message) =>
                    Math.max(
                      latest,
                      message.atMs,
                    ),
                  0,
                );

              return (
                secondLatest -
                firstLatest
              );
            },
          )[0];

      const realState =
        realLeadStageFromChat(
          auditMergedLead,
          auditMergedLead.platform === "reddit"
            ? relationshipStages[
                lead.username.toLowerCase()
              ]
            : undefined,
          matchingChat,
        );

      const interactionEvents: LeadInteractionEvent[] = [];

      if (auditMergedLead.createdAtMs) {
        interactionEvents.push({
          atMs: auditMergedLead.createdAtMs,
          type: "found",
          label: "Bantico found this lead",
        });
      }

      const chatMessages =
        matchingChat?.messages || [];

      const campaignOutgoingMessages =
        chatMessages
          .filter(
            (message) =>
              message.direction ===
                "outgoing" &&
              (
                message.source ===
                  "campaign_outreach" ||
                message.campaignId ===
                  auditMergedLead.campaignId ||
                message.leadId ===
                  auditMergedLead.id
              ),
          )
          .sort(
            (first, second) =>
              first.atMs -
              second.atMs,
          );

      campaignOutgoingMessages.forEach(
        (message) => {
          interactionEvents.push({
            atMs: message.atMs,
            type: "outreach",
            label: "Outreach sent",
          });
        },
      );

      if (
        !campaignOutgoingMessages.length &&
        auditMergedLead.outreachSentAtMs
      ) {
        interactionEvents.push({
          atMs: auditMergedLead.outreachSentAtMs,
          type: "outreach",
          label: "Outreach sent",
        });
      }

      const incomingMessages =
        chatMessages
          .filter(
            (message) =>
              message.direction ===
                "incoming",
          )
          .sort(
            (first, second) =>
              first.atMs -
              second.atMs,
          );

      incomingMessages.forEach(
        (message) => {
          interactionEvents.push({
            atMs: message.atMs,
            type: "reply",
            label: "Replied",
          });
        },
      );

      const normalizedRealStage =
        String(realState.stage)
          .trim()
          .toLowerCase();

      const latestIncomingAt =
        incomingMessages.length
          ? incomingMessages[
              incomingMessages.length - 1
            ].atMs
          : 0;

      if (
        normalizedRealStage.includes(
          "qualified",
        ) ||
        normalizedRealStage.includes(
          "interested",
        )
      ) {
        interactionEvents.push({
          atMs:
            latestIncomingAt ||
            realState.lastActivityAt,
          type: "interested",
          label: "Marked interested",
        });
      } else if (
        normalizedRealStage.includes(
          "meeting",
        ) ||
        normalizedRealStage.includes(
          "booked",
        )
      ) {
        interactionEvents.push({
          atMs:
            latestIncomingAt ||
            realState.lastActivityAt,
          type: "meeting",
          label: "Meeting booked",
        });
      } else if (
        normalizedRealStage.includes(
          "replied",
        ) &&
        !incomingMessages.length &&
        realState.lastActivityAt
      ) {
        interactionEvents.push({
          atMs: realState.lastActivityAt,
          type: "reply",
          label: "Replied",
        });
      }

      const dedupedInteractionEvents =
        Array.from(
          new Map(
            interactionEvents
              .filter(
                (event) =>
                  Number.isFinite(
                    event.atMs,
                  ) &&
                  event.atMs > 0,
              )
              .map(
                (event) => [
                  `${event.type}:${event.atMs}`,
                  event,
                ],
              ),
          ).values(),
        ).sort(
          (first, second) =>
            first.atMs -
            second.atMs,
        );

      return {
        ...auditMergedLead,
        stage:
          realState.stage,
        outreachStatus:
          realState.outreachStatus,
        avatarUrl:
          realState.avatarUrl,
        lastActivityAt:
          realState.lastActivityAt,
        interactionEvents:
          dedupedInteractionEvents,
      };
    });
  }, [
    evidenceMergedLeads,
    relationshipStages,
    leadChatActivity,
    campaignOutreachByLeadId,
  ]);

  const filteredLeads = useMemo(() => {
    const q = query.trim().toLowerCase();
    return enrichedLeads.filter((lead) => {
      if (q && !lead.username.toLowerCase().includes(q)) {
        return false;
      }

      const stage = normalizeStage(lead.stage);
      const outreachStatus = lead.outreachStatus.toLowerCase();

      if (
        view === "sent" &&
        ![
          "sent",
          "request",
          "requested",
          "connection",
          "invite",
          "already_contacted",
          "already contacted",
          "replied",
          "interested",
          "qualified",
          "meeting",
        ].some(
          (status) =>
            outreachStatus.includes(
              status,
            ) ||
            stage.includes(
              status,
            ),
        )
      ) {
        return false;
      }

      if (
        view === "replied" &&
        stage !== "replied" &&
        !outreachStatus.includes("replied")
      ) {
        return false;
      }

      if (
        view === "interested" &&
        stage !== "qualified" &&
        !outreachStatus.includes("interested") &&
        !outreachStatus.includes("qualified") &&
        !outreachStatus.includes("positive")
      ) {
        return false;
      }

      if (
        view === "meeting" &&
        stage !== "meeting" &&
        !outreachStatus.includes("meeting") &&
        !outreachStatus.includes("booked")
      ) {
        return false;
      }

      if (
        stageFilter !== "All stages" &&
        displayStage(lead.stage) !== stageFilter
      ) {
        return false;
      }

      return true;
    });
  }, [enrichedLeads, query, view, stageFilter]);

  const recentlyActive = useMemo(() => {
    const threshold = Date.now() - 60 * 60 * 1000;

    return filteredLeads.filter(
      (lead) => lead.lastActivityAt >= threshold,
    );
  }, [filteredLeads]);

  const earlier = useMemo(() => {
    const threshold = Date.now() - 60 * 60 * 1000;

    return filteredLeads.filter(
      (lead) => !lead.lastActivityAt || lead.lastActivityAt < threshold,
    );
  }, [filteredLeads]);

  const firstSegmentPosition =
    view === "sent"
      ? 1
      : view === "replied"
        ? 2
        : 0;

  const secondSegmentPosition =
    view === "meeting" ? 1 : 0;

  const latestCampaignActivityAt = useMemo(
    () =>
      Math.max(
        campaignMeta.updatedAtMs,
        ...enrichedLeads.map((lead) => lead.lastActivityAt || 0),
      ),
    [campaignMeta.updatedAtMs, enrichedLeads],
  );

  const normalizedCampaignStatus = campaignMeta.status.trim().toLowerCase();
  const campaignStatusLabel =
    normalizedCampaignStatus === "completed"
      ? "Completed"
      : normalizedCampaignStatus === "paused"
        ? "Paused"
        : normalizedCampaignStatus === "running" ||
            normalizedCampaignStatus === "active"
          ? "Running"
          : campaignMeta.status || "Configured";

  if (isContentCampaign) {
    return (
      <>
        <style dangerouslySetInnerHTML={{ __html: css }} />
        <div className="leads-page">
          <div className="leads-root">
            <div className="leads-heading">
              <div className="leads-heading-copy">
                <div
                  style={{
                    width: 360,
                    height: 30,
                    borderRadius: 7,
                    background: "#f0f0f0",
                  }}
                />
                <div
                  style={{
                    width: 520,
                    height: 14,
                    marginTop: 12,
                    borderRadius: 6,
                    background: "#f5f5f5",
                  }}
                />
              </div>
            </div>

            <main className="leads-body">
              <div
                style={{
                  height: 280,
                  border: "1px solid rgba(24,25,37,.10)",
                  borderRadius: 8,
                  background: "#fafafa",
                }}
              />
            </main>
          </div>
        </div>
      </>
    );
  }

  const campaignSentCount =
    enrichedLeads.filter(
      (lead) =>
        isSuccessfulFirstTouchStatus(
          lead.outreachStatus,
        ) ||
        normalizeStage(
          lead.stage,
        ) ===
          "connection request sent" ||
        normalizeStage(
          lead.stage,
        ) ===
          "already contacted",
    ).length;

  const campaignCouldNotSendCount =
    enrichedLeads.filter(
      (lead) => {
        const stage =
          normalizeStage(
            lead.stage,
          );

        return (
          stage === "skipped" ||
          stage === "could not send"
        );
      },
    ).length;

  const searchInput = (
    <div className="search-wrap">
      <span className="search-icon">
        <SearchIcon />
      </span>

      <input
        className="search-input"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search leads"
        aria-label="Search leads"
      />
    </div>
  );

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: css }} />

      <div className="leads-page">
        <div className="leads-root">
 
          <div className="leads-heading">
            <div className="leads-heading-copy">
              <h1>{campaignName}</h1>

              <div className="campaign-base-line">
                <span className="campaign-base-name">{baseName}</span>
                <span>·</span>
                <span>{campaignMeta.channel || "Campaign"} outreach</span>
              </div>

              <p>People found and contacted in this campaign.</p>

              <div className="campaign-meta-row">
                <span
                  className={`campaign-meta-pill ${
                    campaignStatusLabel === "Running"
                      ? "status-running"
                      : ""
                  }`}
                >
                  <span className="campaign-meta-dot" aria-hidden="true" />
                  {campaignStatusLabel}
                </span>

                {campaignMeta.flowName ? (
                  <span className="campaign-meta-pill">
                    Flow: {campaignMeta.flowName}
                  </span>
                ) : null}

                {campaignMeta.messageName ? (
                  <span className="campaign-meta-pill">
                    Message: {campaignMeta.messageName}
                  </span>
                ) : null}

                {latestCampaignActivityAt ? (
                  <span className="campaign-meta-pill">
                    Last active {formatAge(latestCampaignActivityAt)}
                  </span>
                ) : null}
              </div>
            </div>

            <div className="campaign-heading-actions">
              <div className="leads-count-badge">
                {enrichedLeads.length}{" "}
                {enrichedLeads.length === 1
                  ? "lead"
                  : "leads"}
                {" · "}
                {campaignSentCount} sent
                {campaignCouldNotSendCount > 0
                  ? ` · ${campaignCouldNotSendCount} could not send`
                  : ""}
              </div>
            </div>
          </div>

          <main className="leads-body">
            <div className="controls-shell">
              <div className="controls-row">
                <div className="desktop-search">
                  {searchInput}
                </div>

                <div className="controls-right">
                  <div className="segment segment-three">
                    <span
                      className={`segment-pill pos-${firstSegmentPosition}`}
                    />

                    <button
                      type="button"
                      title="All leads"
                      aria-label="All leads"
                      className={`segment-button ${
                        view === "all" || view === "interested" || view === "meeting"
                          ? "active"
                          : ""
                      }`}
                      onClick={() => setView("all")}
                    >
                      <PeopleIcon />
                    </button>

                    <button
                      type="button"
                      title="DMs sent"
                      aria-label="DMs sent"
                      className={`segment-button ${
                        view === "sent" ? "active" : ""
                      }`}
                      onClick={() => setView("sent")}
                    >
                      <SendIcon />
                    </button>

                    <button
                      type="button"
                      title="Replied"
                      aria-label="Replied"
                      className={`segment-button ${
                        view === "replied" ? "active" : ""
                      }`}
                      onClick={() => setView("replied")}
                    >
                      <ReplyIcon />
                    </button>
                  </div>

                  <div className="segment segment-two">
                    <span
                      className={`segment-pill pos-${secondSegmentPosition}`}
                    />

                    <button
                      type="button"
                      title="Interested"
                      aria-label="Interested"
                      className={`segment-button ${
                        view === "interested" ? "active" : ""
                      }`}
                      onClick={() => setView("interested")}
                    >
                      <InterestedIcon />
                    </button>

                    <button
                      type="button"
                      title="Meeting"
                      aria-label="Meeting"
                      className={`segment-button ${
                        view === "meeting" ? "active" : ""
                      }`}
                      onClick={() => setView("meeting")}
                    >
                      <MeetingIcon />
                    </button>
                  </div>

                  <div className="filter-wrap" ref={stageMenuRef}>
                    <button
                      type="button"
                      className="round-button"
                      aria-label="Filter leads"
                      aria-haspopup="menu"
                      aria-expanded={stageMenuOpen}
                      onClick={() => setStageMenuOpen((open) => !open)}
                    >
                      <FilterIcon />
                    </button>

                    {stageMenuOpen ? (
                      <div
                        className="filter-menu"
                        role="menu"
                        aria-label="Filter leads by stage"
                      >
                        <div className="filter-menu-group">
                          <div className="filter-menu-label">
                            Filter leads by
                          </div>

                          {[
                            "All stages",
                            "Not sent",
                            "Connection request sent",
                            "Already contacted",
                            "Could not send",
                            "Replied",
                            "Interested",
                            "Meeting",
                          ].map((option) => (
                            <button
                              type="button"
                              role="menuitem"
                              key={option}
                              className="filter-menu-item"
                              onClick={() => {
                                setStageFilter(option);
                                setStageMenuOpen(false);
                              }}
                            >
                              <span>{option}</span>
                              {stageFilter === option ? (
                                <span className="filter-dot" />
                              ) : null}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="mobile-search">
                {searchInput}
              </div>
            </div>

            <div className="list-root">
              <div className="leads-table-head">
                <span>Prospect</span>
                <span className="source-head">Source</span>
                <span>Stage</span>
                <span>Activity</span>
              </div>

              <LeadSection
                title="Recently active"
                leads={recentlyActive}
                onOpen={setSelectedLead}
              />

              <LeadSection
                title="Earlier"
                leads={earlier}
                onOpen={setSelectedLead}
              />

              {campaignExists === false ? (
                <div className="empty-state">
                  Campaign not found
                </div>
              ) : filteredLeads.length === 0 ? (
                <div className="empty-state">
                  No leads in this campaign
                </div>
              ) : null}
            </div>
          </main>
        </div>
      </div>

      <LeadDecisionPanel
        open={Boolean(selectedLead)}
        onClose={() => setSelectedLead(null)}
        lead={selectedLead}
        campaignName={campaignName}
      />
    </>
  );
}