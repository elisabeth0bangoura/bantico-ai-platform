"use client";



import React, { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { type User } from "firebase/auth";
import {
  collection,
  doc,
  onSnapshot,
  query as firestoreQuery,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";

import { User as UserIcon } from "lucide-react";

import { db } from "@/lib/firebaseClient";
import LeadDecisionPanel from "./panel";
import { useWorkspace } from "../WorkspaceContext";

type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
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
  displayName?: string;
  avatarUrl?: string;
  profileUrl?: string;
  platform?: string;
  headline?: string;
  location?: string;
  linkedinId?: string;
  linkedinProfileUrl?: string;
  linkedinPublicIdentifier?: string;
  firstName?: string;
  lastName?: string;
  summary?: string;
  about?: string;
  jobTitle?: string;
  companyName?: string;
  companyId?: string;
  companyLogoUrl?: string;
  followerCount?: number;
  connectionsCount?: number;
  isOpenProfile?: boolean;
  isPremium?: boolean;
  networkDistance?: string;
  websites?: string[];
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
  createdAtMs: number;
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
  interactionEvents?: LeadInteractionEvent[];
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

const LEADS_SYNC_INTERVAL_MS = 30_000;

type LeadView = "all" | "sent" | "replied" | "interested" | "meeting";
type LeadSource = "all" | "reddit" | "linkedin";
type LeadSort = "latest" | "oldest";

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
  max-width:var(--container-3xl);
  margin-inline:auto;
  padding-inline:20px;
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
  display:flex;
  justify-content:center;
  align-items:center;
  flex-direction:column;
  padding-top:54px;
  gap:4px;
}

.leads-heading h1 {
  margin:0;
  color:var(--fg-4);
  font-size:24px;
  line-height:32px;
  font-weight:500;
  letter-spacing:-.025em;
}

.leads-heading p {
  margin:0;
  color:var(--fg-3);
  font-size:14px;
  line-height:20px;
}

.leads-body {
  display:flex;
  flex:1;
  flex-direction:column;
  gap:24px;
  width:100%;
  padding-top:48px;
  padding-bottom:48px;
}

.controls-shell {
  width:100%;
  max-width:var(--container-3xl);
  margin-inline:auto;
  padding:0 20px;
  display:flex;
  flex-direction:column;
  gap:24px;
}

.controls-row {
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:16px;
}

.desktop-search {
  width:100%;
  display:block;
}

.search-wrap {
  position:relative;
  width:100%;
  max-width:288px;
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
  border-radius:8px;
  background:var(--bg-2);
  color:var(--fg-4);
  outline:2px solid transparent;
  border:0;
  font-size:14px;
  font-weight:500;
  transition:all .15s;
}

.search-input::placeholder {
  color:var(--fg-1);
}

.search-input:focus {
  outline-color:var(--purple-4);
  box-shadow:0 0 0 2px var(--purple-2);
}

.controls-right {
  width:100%;
  display:flex;
  align-items:center;
  justify-content:flex-end;
  gap:16px;
}

.lead-source-segment .segment-button {
  width:34px;
}

.lead-source-segment .segment-pill {
  width:34px;
}

.lead-source-segment.segment-three .segment-pill.pos-0 { left:1px; }
.lead-source-segment.segment-three .segment-pill.pos-1 { left:37px; }
.lead-source-segment.segment-three .segment-pill.pos-2 { left:73px; }

.lead-source-icon {
  width:16px;
  height:16px;
  display:flex;
  align-items:center;
  justify-content:center;
}

.segment {
  position:relative;
  display:inline-flex;
  height:32px;
  align-items:stretch;
  justify-content:center;
  gap:2px;
  padding:1px;
  border-radius:999px;
  background:var(--bg-a1);
  width:max-content;
}

.segment-button {
  position:relative;
  z-index:2;
  width:32px;
  height:30px;
  padding:0;
  border-radius:999px;
  display:flex;
  align-items:center;
  justify-content:center;
  background:transparent;
  color:var(--fg-2);
  cursor:pointer;
  transition:color .15s;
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
  top:1px;
  width:32px;
  height:30px;
  border-radius:999px;
  background:var(--background);
  box-shadow:0px 1px 1px rgba(0,0,0,.08),0px 0px 0px 1px rgba(0,0,0,.04);
  transition:left .2s ease;
}

.segment-three .segment-pill.pos-0 { left:1px; }
.segment-three .segment-pill.pos-1 { left:35px; }
.segment-three .segment-pill.pos-2 { left:69px; }

.segment-two .segment-pill.pos-0 { left:1px; }
.segment-two .segment-pill.pos-1 { left:35px; }

.filter-wrap {
  position:relative;
}

.round-button {
  width:30px;
  height:30px;
  border-radius:999px;
  display:flex;
  align-items:center;
  justify-content:center;
  background:var(--background);
  color:var(--fg-2);
  box-shadow:0px 1px 1px rgba(0,0,0,.08),0px 0px 0px 1px rgba(0,0,0,.05);
  cursor:pointer;
  transition:all .15s;
}

.round-button:hover {
  box-shadow:0px 1px 1px rgba(0,0,0,.12),0px 0px 0px 1px rgba(0,0,0,.10);
}

.round-button.active {
  color:var(--fg-4);
  background:var(--bg-2);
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

/* Unified Supabase-style leads list */
.list-root {
  width:100%;
  display:flex;
  flex-direction:column;
  gap:0;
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
  grid-template-columns:
    minmax(220px,1.5fr)
    minmax(150px,1fr)
    110px
    64px;
  align-items:center;
  gap:16px;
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
  background:#fff;
  color:inherit;
  font:inherit;
  text-align:left;
  display:flex;
  align-items:center;
  cursor:pointer;
  outline:none;
  transition:background-color .12s ease;
}

.lead-row:hover,
.lead-row:focus-visible,
.lead-row:focus-within {
  background:#fafafa;
  outline:none;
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
  grid-template-columns:
    minmax(220px,1.5fr)
    minmax(150px,1fr)
    110px
    64px;
  align-items:center;
  gap:16px;
  overflow:hidden;
  border-radius:0;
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
  flex-direction:column;
  align-items:flex-start;
  justify-content:center;
  gap:0;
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

.lead-subline {
  width:100%;
  margin-top:1px;
  overflow:hidden;
  color:var(--fg-2);
  font-size:10px;
  line-height:13px;
  font-weight:400;
  white-space:nowrap;
  text-overflow:ellipsis;
}

.linkedin-avatar-fallback {
  width:22px;
  height:22px;
  display:flex;
  align-items:center;
  justify-content:center;
  border-radius:999px;
  background:var(--bg-3);
  color:var(--fg-2);
}

.linkedin-mark {
  width:15px;
  height:15px;
  border-radius:2px;
  display:flex;
  align-items:center;
  justify-content:center;
  background:#0a66c2;
  color:#fff;
  flex-shrink:0;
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

.reddit-mark {
  width:15px;
  height:15px;
  border-radius:999px;
  display:flex;
  align-items:center;
  justify-content:center;
  background:#ff4500;
  color:#fff;
  flex-shrink:0;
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
  color:var(--green-4);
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

@media (max-width:767px) {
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
    gap:10px;
  }

  .source-column {
    display:none;
  }

  .stage-column {
    width:68px;
  }
}

/* Supabase-style Leads overview */
.leads-supabase-shell {
  width:100%;
  min-width:0;
  padding:58px 28px 120px;
  display:flex;
  flex-direction:column;
  gap:42px;
}

.leads-supabase-header {
  width:100%;
  display:flex;
  align-items:flex-start;
  justify-content:space-between;
  gap:24px;
}

.leads-supabase-title {
  margin:0;
  color:var(--fg-4);
  font-size:30px;
  line-height:38px;
  font-weight:500;
  letter-spacing:-.04em;
}

.leads-supabase-subtitle {
  margin:4px 0 0;
  color:var(--fg-2);
  font-size:14px;
  line-height:20px;
}

.leads-summary-row {
  width:100%;
  min-height:38px;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:18px;
  margin-bottom:14px;
}

.leads-summary-copy {
  display:flex;
  align-items:center;
  gap:26px;
  color:var(--fg-3);
  font-size:16px;
  line-height:22px;
}

.leads-summary-copy strong {
  color:var(--fg-4);
  font-weight:500;
}

.leads-sync-status {
  display:inline-flex;
  align-items:center;
  gap:7px;
  color:var(--fg-3);
  font-size:12px;
  white-space:nowrap;
}

.leads-sync-dot {
  width:7px;
  height:7px;
  border-radius:999px;
  background:var(--gray-3);
}

.leads-sync-status.is-live .leads-sync-dot {
  background:var(--green-4);
}

.leads-sync-status.is-ready .leads-sync-dot {
  background:#f0b429;
}

.leads-sync-status.is-disconnected .leads-sync-dot {
  background:var(--gray-3);
}

.leads-sync-status.is-loading .leads-sync-dot {
  background:var(--gray-3);
}

.leads-metrics-scroll {
  width:100%;
  overflow-x:auto;
  overscroll-behavior-x:contain;
  scrollbar-width:none;
  -ms-overflow-style:none;
}

.leads-metrics-scroll::-webkit-scrollbar {
  display:none;
}

.leads-metrics-row {
  min-width:max-content;
  width:100%;
  display:flex;
  align-items:stretch;
}

.leads-metric-card {
  width:max(260px,20vw);
  min-width:260px;
  height:228px;
  flex:1 0 260px;
  display:flex;
  flex-direction:column;
  padding:16px 14px 12px;
  border:1px solid rgba(24,25,37,.105);
  border-right:0;
  background:#fff;
}

.leads-metric-card:first-child {
  border-radius:8px 0 0 8px;
}

.leads-metric-card:last-child {
  border-right:1px solid rgba(24,25,37,.105);
  border-radius:0 8px 8px 0;
}

.leads-metric-label {
  color:var(--fg-3);
  font-family:var(--font-mono);
  font-size:10px;
  line-height:14px;
  font-weight:600;
  letter-spacing:.11em;
  text-transform:uppercase;
}

.leads-metric-value {
  margin-top:4px;
  color:var(--fg-4);
  font-size:20px;
  line-height:28px;
  font-weight:500;
}

.leads-mini-chart {
  min-height:0;
  flex:1;
  margin-top:12px;
  position:relative;
  display:flex;
  align-items:flex-end;
  justify-content:center;
}

.leads-interactive-chart {
  position:relative;
  width:100%;
  height:100%;
  min-height:112px;
  display:flex;
  align-items:flex-end;
}

.leads-mini-bars {
  width:100%;
  height:100%;
  display:flex;
  align-items:flex-end;
  gap:4px;
  padding:22px 12px 0;
}

.leads-mini-bar-hit {
  position:relative;
  height:100%;
  min-width:10px;
  flex:1 1 10px;
  max-width:22px;
  display:flex;
  align-items:flex-end;
  justify-content:center;
  padding:0;
  border:0;
  border-radius:3px 3px 0 0;
  background:transparent;
  cursor:crosshair;
  outline:none;
}

.leads-mini-bar-hit::before {
  content:"";
  position:absolute;
  inset:0 -2px 0;
  border-radius:3px;
  background:transparent;
  transition:background .12s ease;
}

.leads-mini-bar-hit:hover::before,
.leads-mini-bar-hit.active::before,
.leads-mini-bar-hit:focus-visible::before {
  background:rgba(24,25,37,.035);
}

.leads-mini-bar-hit:focus-visible {
  box-shadow:0 0 0 2px rgba(145,141,246,.24);
}

.leads-mini-bar {
  position:relative;
  z-index:1;
  width:100%;
  min-height:2px;
  background:#45cf93;
  border-radius:1px 1px 0 0;
  transition:height .16s ease,opacity .12s ease,filter .12s ease;
  pointer-events:none;
}

.leads-mini-bar-hit:hover .leads-mini-bar,
.leads-mini-bar-hit.active .leads-mini-bar,
.leads-mini-bar-hit:focus-visible .leads-mini-bar {
  filter:saturate(1.18) brightness(.93);
}

.leads-chart-tooltip {
  position:absolute;
  z-index:25;
  top:4px;
  transform:translateX(-50%);
  min-width:118px;
  max-width:176px;
  padding:8px 9px;
  border:1px solid rgba(24,25,37,.10);
  border-radius:7px;
  background:rgba(255,255,255,.98);
  box-shadow:0 8px 24px rgba(0,0,0,.10);
  color:var(--fg-4);
  pointer-events:none;
  white-space:nowrap;
}

.leads-chart-tooltip-time {
  margin-bottom:5px;
  color:var(--fg-3);
  font-size:10px;
  line-height:14px;
}

.leads-chart-tooltip-row {
  display:grid;
  grid-template-columns:auto minmax(0,1fr) auto;
  align-items:center;
  gap:6px;
  font-size:11px;
  line-height:15px;
}

.leads-chart-tooltip-row strong {
  color:var(--fg-4);
  font-weight:600;
}

.leads-chart-tooltip-swatch {
  width:8px;
  height:8px;
  border-radius:2px;
  background:#45cf93;
}

.leads-chart-tooltip-label {
  min-width:0;
  overflow:hidden;
  text-overflow:ellipsis;
  color:var(--fg-3);
}

.leads-no-data {
  margin:auto;
  color:var(--fg-1);
  font-size:11px;
  line-height:16px;
}

.leads-card-axis {
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:16px;
  padding-top:8px;
  color:var(--fg-1);
  font-family:var(--font-mono);
  font-size:9px;
  line-height:13px;
}

.leads-list-panel {
  width:100%;
  min-width:0;
}

.leads-section-heading {
  width:100%;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:18px;
  margin-bottom:12px;
}

.leads-section-heading h2 {
  margin:0;
  color:var(--fg-4);
  font-size:16px;
  line-height:22px;
  font-weight:500;
}

.leads-section-heading span {
  color:var(--fg-2);
  font-size:12px;
}

.leads-list-panel .controls-shell {
  max-width:none;
  padding:0;
  margin:0 0 18px;
}

@media (max-width:900px) {
  .leads-supabase-shell {
    padding-left:18px;
    padding-right:18px;
  }

  .leads-metric-card {
    width:280px;
    min-width:280px;
    flex-basis:280px;
  }
}

@media (max-width:640px) {
  .leads-supabase-header {
    flex-direction:column;
  }

  .leads-summary-row {
    align-items:flex-start;
  }

  .leads-summary-copy {
    flex-direction:column;
    align-items:flex-start;
    gap:4px;
  }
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

function getWorkspaceRef(context: BanticoWorkspaceContext) {
  return doc(
    db,
    "Organisation",
    context.organisationId,
    "WorkSpace",
    context.workspaceId,
  );
}

function normalizeRedditUsername(value: string) {
  return value.replace(/^\/?u\//i, "").trim();
}

function normalizeRedditUrl(value: string) {
  const cleaned = String(value || "").trim();

  if (!cleaned) return "";

  if (/^https?:\/\//i.test(cleaned)) {
    return cleaned.replace(/^http:\/\//i, "https://");
  }

  if (cleaned.startsWith("/")) {
    return `https://www.reddit.com${cleaned}`;
  }

  if (/^(?:www\.)?reddit\.com\//i.test(cleaned)) {
    return `https://${cleaned.replace(/^www\./i, "www.")}`;
  }

  return cleaned;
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

function deriveLeadStage(data: DocumentData): LeadStage {
  const outreachStatus =
    readString(data.outreachStatus).toLowerCase();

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

  if (outreachStatus === "sent") {
    return "Sent";
  }

  if (outreachStatus === "sending") {
    return "Sending";
  }

  if (
    outreachStatus === "failed" ||
    outreachStatus === "send_blocked" ||
    outreachStatus === "send_unknown" ||
    outreachStatus === "rate_limited"
  ) {
    return "Failed";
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

    return [
      {
        sourceType:
          readString(data.sourceType) ||
          undefined,
        subreddit:
          readString(data.subreddit) ||
          undefined,
        text:
          readString(data.text) ||
          undefined,
        title:
          readString(data.title) ||
          undefined,
        url:
          normalizeRedditUrl(
            readString(data.url) ||
              readString(data.sourceUrl) ||
              readString(data.postUrl) ||
              readString(data.redditUrl) ||
              readString(data.permalink) ||
              readString(data.link),
          ) || undefined,
        whyTheyMatch:
          readString(data.whyTheyMatch) ||
          undefined,
        buyingSignal:
          readString(data.buyingSignal) ||
          undefined,
        matchScore:
          readNumber(data.matchScore) ||
          undefined,
      },
    ];
  });
}

function mapRedditLeadDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): RedditLead {
  const data = snapshot.data();

  const platform = (
    readString(data.platform) ||
    readString(data.source) ||
    "reddit"
  ).toLowerCase();

  const isLinkedIn = platform === "linkedin";

  const rawDisplayName =
    readString(data.displayName) ||
    readString(data.redditDisplayName) ||
    readString(data.authorDisplayName) ||
    readString(data.profileDisplayName) ||
    readString(data.participantDisplayName) ||
    readNestedString(data, [
      ["author", "displayName"],
      ["profile", "displayName"],
      ["participant", "displayName"],
      ["user", "displayName"],
    ]);

  const username = isLinkedIn
    ? rawDisplayName ||
      [readString(data.firstName), readString(data.lastName)]
        .filter(Boolean)
        .join(" ") ||
      "LinkedIn prospect"
    : normalizeRedditUsername(
        readString(data.redditUsername) ||
          readString(data.username) ||
          rawDisplayName ||
          "Unknown Reddit user",
      );

  const evidence = mapLeadEvidence(data.evidence);
  const bestEvidence =
    [...evidence].sort(
      (first, second) =>
        (second.matchScore || 0) -
        (first.matchScore || 0),
    )[0];

  const linkedinProfileUrl =
    readString(data.linkedinProfileUrl) ||
    readString(data.linkedin_profile_url) ||
    readString(data.publicProfileUrl) ||
    readString(data.public_profile_url) ||
    (isLinkedIn ? readString(data.profileUrl) : "");

  const redditProfileUrl = normalizeRedditUrl(
    readString(data.profileUrl) ||
      readString(data.redditProfileUrl) ||
      readString(data.authorProfileUrl),
  );

  return {
    id: snapshot.id,
    username,
    displayName:
      rawDisplayName ||
      username,
    avatarUrl:
      normalizeAvatarUrl(
        readString(data.avatarUrl) ||
          readString(data.publicPictureUrl) ||
          readString(data.public_picture_url) ||
          readString(data.profilePictureUrl) ||
          readString(data.profile_picture_url),
      ) ||
      extractStoredAvatarUrl(data),
    profileUrl:
      isLinkedIn
        ? linkedinProfileUrl || undefined
        : redditProfileUrl ||
          (username
            ? `https://www.reddit.com/user/${encodeURIComponent(username)}`
            : undefined),
    platform,
    headline:
      readString(data.headline) ||
      readString(data.occupation) ||
      readString(data.title) ||
      undefined,
    location:
      readString(data.location) ||
      undefined,
    linkedinId:
      readString(data.linkedinId) ||
      readString(data.linkedin_id) ||
      undefined,
    linkedinProfileUrl:
      linkedinProfileUrl ||
      undefined,
    linkedinPublicIdentifier:
      readString(data.linkedinPublicIdentifier) ||
      readString(data.linkedin_public_identifier) ||
      readString(data.publicIdentifier) ||
      readString(data.public_identifier) ||
      undefined,
    firstName:
      readString(data.firstName) ||
      readString(data.first_name) ||
      undefined,
    lastName:
      readString(data.lastName) ||
      readString(data.last_name) ||
      undefined,
    summary:
      readString(data.summary) ||
      readString(data.about) ||
      undefined,
    about:
      readString(data.about) ||
      readString(data.summary) ||
      undefined,
    jobTitle:
      readString(data.jobTitle) ||
      readString(data.job_title) ||
      undefined,
    companyName:
      readString(data.companyName) ||
      readString(data.company_name) ||
      undefined,
    companyId:
      readString(data.companyId) ||
      readString(data.company_id) ||
      undefined,
    companyLogoUrl:
      normalizeAvatarUrl(
        readString(data.companyLogoUrl) ||
          readString(data.company_logo_url),
      ) ||
      undefined,
    followerCount:
      readNumber(data.followerCount) ||
      readNumber(data.follower_count) ||
      undefined,
    connectionsCount:
      readNumber(data.connectionsCount) ||
      readNumber(data.connections_count) ||
      undefined,
    isOpenProfile:
      typeof data.isOpenProfile === "boolean"
        ? data.isOpenProfile
        : typeof data.is_open_profile === "boolean"
          ? data.is_open_profile
          : undefined,
    isPremium:
      typeof data.isPremium === "boolean"
        ? data.isPremium
        : typeof data.is_premium === "boolean"
          ? data.is_premium
          : undefined,
    networkDistance:
      readString(data.networkDistance) ||
      readString(data.network_distance) ||
      undefined,
    websites:
      Array.isArray(data.websites)
        ? data.websites
            .map((value) => readString(value))
            .filter(Boolean)
        : undefined,
    currentRole:
      data.currentRole && typeof data.currentRole === "object"
        ? (data.currentRole as Record<string, unknown>)
        : undefined,
    workExperience:
      Array.isArray(data.workExperience)
        ? (data.workExperience as Array<Record<string, unknown>>)
        : undefined,
    education:
      Array.isArray(data.education)
        ? (data.education as Array<Record<string, unknown>>)
        : undefined,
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
    createdAtMs:
      toMillis(data.createdAt),
    matchScore:
      readNumber(data.matchScore),
    signal:
      readString(data.signal) ||
      undefined,
    whyTheyMatch:
      bestEvidence?.whyTheyMatch ||
      readString(data.whyTheyMatch) ||
      readString(data.signal) ||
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
      (isLinkedIn
        ? readString(data.headline) ||
          readString(data.jobTitle) ||
          undefined
        : undefined),
    sourceUrl:
      bestEvidence?.url ||
      (isLinkedIn
        ? linkedinProfileUrl || undefined
        : normalizeRedditUrl(
            readString(data.sourceUrl) ||
              readString(data.postUrl) ||
              readString(data.redditUrl) ||
              readString(data.permalink) ||
              readString(data.url),
          ) || undefined),
    sourceSubreddit:
      bestEvidence?.subreddit ||
      readString(data.subreddit) ||
      undefined,
    evidence,
    outreachMessage:
      readString(data.outreachMessage) ||
      undefined,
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
  const normalized = normalizeStage(stage);

  if (normalized === "qualified") return "Interested";
  if (normalized === "meeting") return "Meeting";
  if (normalized === "replied") return "Replied";
  if (normalized === "sent") return "Sent";
  if (normalized === "sending") return "Sending";
  if (normalized === "failed") return "Failed";
  if (
    normalized === "new lead" ||
    normalized === "new" ||
    normalized === "found" ||
    normalized === "not_started" ||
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
  if (normalized === "sent") return 3;
  if (normalized === "sending") return 2;
  if (normalized === "failed") return 1;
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
  <svg
    width="13"
    height="13"
    viewBox="0 0 16 16"
    fill="none"
    aria-hidden="true"
  >
    <path
      d="M3.19 5.39H.53V14h2.66V5.39ZM1.86 1A1.54 1.54 0 1 0 1.86 4.08 1.54 1.54 0 0 0 1.86 1ZM14.47 9.07c0-2.59-1.38-3.79-3.23-3.79-1.49 0-2.15.82-2.52 1.39V5.39H6.06V14h2.66V9.74c0-1.12.21-2.2 1.6-2.2 1.37 0 1.39 1.28 1.39 2.27V14h2.66V9.07Z"
      fill="currentColor"
    />
  </svg>
);







function LeadAvatar({ lead }: { lead: RedditLead }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [lead.avatarUrl]);

  const isLinkedIn =
    (lead.platform || "reddit").toLowerCase() === "linkedin";

  if (isLinkedIn && (!lead.avatarUrl || failed)) {
    return (
      <div
        className="linkedin-avatar-fallback"
        aria-label={lead.displayName || lead.username}
        title={lead.displayName || lead.username}
      >
        <UserIcon
          width={13}
          height={13}
          strokeWidth={1.6}
          aria-hidden="true"
        />
      </div>
    );
  }

  const src =
    lead.avatarUrl && !failed
      ? lead.avatarUrl
      : getRedditFallbackAvatar(lead.username || "reddit");

  return (
    <img
      className="lead-avatar"
      src={src}
      alt={
        isLinkedIn
          ? lead.displayName || lead.username
          : `u/${lead.username}`
      }
      title={
        isLinkedIn
          ? lead.displayName || lead.username
          : `u/${lead.username}`
      }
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
  const isLinkedIn =
    (lead.platform || "reddit").toLowerCase() === "linkedin";

  const leadLabel = isLinkedIn
    ? lead.displayName || lead.username
    : `u/${lead.username}`;

  const linkedInSubline = isLinkedIn
    ? [lead.jobTitle, lead.companyName]
        .filter(Boolean)
        .join(" · ") ||
      lead.headline ||
      ""
    : "";

  return (
    <button
      type="button"
      className="lead-row"
      onClick={() => onOpen(lead)}
      aria-label={`Open lead details for ${leadLabel}`}
    >
      <div className="lead-row-inner">
        <div className="lead-primary">
          <div className="lead-avatar-wrap">
            <LeadAvatar lead={lead} />
          </div>

          <div className="lead-name-wrap">
            <h2 className="lead-name">{leadLabel}</h2>
            {linkedInSubline ? (
              <div className="lead-subline">
                {linkedInSubline}
              </div>
            ) : null}
          </div>
        </div>

        <div className="source-column">
          <span className="reddit-pill">
            <span className={isLinkedIn ? "linkedin-mark" : "reddit-mark"}>
              {isLinkedIn ? <LinkedInIcon /> : <RedditIcon />}
            </span>
            <span>{isLinkedIn ? "LinkedIn" : "Reddit"}</span>
          </span>
        </div>

        <span className={`stage-column ${stageClass(lead.stage)}`}>
          {displayStage(lead.stage)}
        </span>

        <span className="time-column">
          {formatAge(lead.foundAtMs)}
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


type LeadMetricChartProps = {
  values: number[];
  labels: string[];
  seriesLabel: string;
  emptyText?: string;
};

function LeadMetricChart({
  values,
  labels,
  seriesLabel,
  emptyText = "No activity yet",
}: LeadMetricChartProps) {
  const [activeIndex, setActiveIndex] =
    useState<number | null>(null);

  const maxValue = Math.max(
    ...values,
    0,
  );

  if (maxValue <= 0) {
    return (
      <div className="leads-no-data">
        {emptyText}
      </div>
    );
  }

  const resolvedIndex =
    activeIndex !== null &&
    activeIndex >= 0 &&
    activeIndex < values.length
      ? activeIndex
      : null;

  const tooltipLeft =
    resolvedIndex === null
      ? 50
      : Math.max(
          16,
          Math.min(
            84,
            ((resolvedIndex + 0.5) /
              Math.max(
                values.length,
                1,
              )) *
              100,
          ),
        );

  return (
    <div
      className="leads-interactive-chart"
      onMouseLeave={() =>
        setActiveIndex(null)
      }
    >
      <div
        className="leads-mini-bars"
        role="group"
        aria-label={`${seriesLabel} chart`}
      >
        {values.map(
          (
            value,
            index,
          ) => {
            const height =
              maxValue > 0
                ? Math.max(
                    value > 0
                      ? 8
                      : 2,
                    Math.round(
                      (value /
                        maxValue) *
                        100,
                    ),
                  )
                : 0;

            const label =
              labels[index] ||
              `Bucket ${index + 1}`;

            return (
              <button
                key={`${seriesLabel}-${index}`}
                type="button"
                className={`leads-mini-bar-hit ${
                  resolvedIndex === index
                    ? "active"
                    : ""
                }`}
                onMouseEnter={() =>
                  setActiveIndex(
                    index,
                  )
                }
                onFocus={() =>
                  setActiveIndex(
                    index,
                  )
                }
                onBlur={() =>
                  setActiveIndex(
                    null,
                  )
                }
                onClick={() =>
                  setActiveIndex(
                    (current) =>
                      current ===
                      index
                        ? null
                        : index,
                  )
                }
                aria-label={`${label}, ${seriesLabel}: ${value}`}
                aria-pressed={
                  resolvedIndex ===
                  index
                }
              >
                <span
                  className="leads-mini-bar"
                  style={{
                    height: `${height}%`,
                    opacity:
                      value > 0
                        ? 1
                        : 0.16,
                  }}
                  aria-hidden="true"
                />
              </button>
            );
          },
        )}
      </div>

      {resolvedIndex !== null ? (
        <div
          className="leads-chart-tooltip"
          style={{
            left: `${tooltipLeft}%`,
          }}
          role="status"
        >
          <div className="leads-chart-tooltip-time">
            {labels[
              resolvedIndex
            ] ||
              `Bucket ${
                resolvedIndex +
                1
              }`}
          </div>

          <div className="leads-chart-tooltip-row">
            <span
              className="leads-chart-tooltip-swatch"
              aria-hidden="true"
            />
            <span className="leads-chart-tooltip-label">
              {seriesLabel}
            </span>
            <strong>
              {values[
                resolvedIndex
              ] || 0}
            </strong>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function LeadsPage() {
  const searchParams = useSearchParams();
  const requestedFilter = searchParams.get("filter");
  const {
    user: workspaceUser,
    loading: workspaceLoading,
    organisationId,
    workspaceId,
  } = useWorkspace();

  const workspaceContext = useMemo<BanticoWorkspaceContext | null>(() => {
    if (workspaceLoading || !organisationId || !workspaceId) {
      return null;
    }

    return {
      organisationId,
      workspaceId,
    };
  }, [workspaceLoading, organisationId, workspaceId]);

  const currentUserId = workspaceUser?.uid ?? null;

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
  const [leadSource, setLeadSource] = useState<LeadSource>("all");
  const [leadSort, setLeadSort] = useState<LeadSort>("latest");
  const [stageMenuOpen, setStageMenuOpen] = useState(false);
  const [stageFilter, setStageFilter] = useState("All stages");
  const [selectedLeadId, setSelectedLeadId] =
    useState<string | null>(null);
  const [campaignNames, setCampaignNames] =
    useState<Record<string, string>>({});

  const [redditLeads, setRedditLeads] = useState<RedditLead[]>([]);
  const [redditConnected, setRedditConnected] =
    useState<boolean | null>(null);
  const [leadDiscoveryEnabled, setLeadDiscoveryEnabled] =
    useState<boolean | null>(null);
  const [relationshipStages, setRelationshipStages] = useState<
    Record<string, string>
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
    // When the active Bantico workspace changes (for example when an internal
    // admin enters Kevin's or Omar's customer base), clear the previous
    // workspace data immediately so nothing from another customer flashes here.
    setRedditLeads([]);
    setRelationshipStages({});
    setLeadChatActivity({});
    setCampaignNames({});
    setSelectedLeadId(null);
    setLeadSource("all");
    setRedditConnected(null);
    setLeadDiscoveryEnabled(null);
  }, [organisationId, workspaceId]);

  useEffect(() => {
    if (!currentUserId || !workspaceContext) {
      setRedditConnected(null);
      setLeadDiscoveryEnabled(null);
      return;
    }

    return onSnapshot(
      getWorkspaceRef(workspaceContext),
      (snapshot) => {
        const data = snapshot.data() || {};

        const discoveryState =
          readString(data.leadDiscoveryState).toLowerCase();

        setRedditConnected(
          data.redditConnected === true,
        );

        setLeadDiscoveryEnabled(
          data.leadDiscoveryEnabled === true ||
            discoveryState === "running" ||
            discoveryState === "scanning",
        );
      },
      (error) => {
        console.error(
          "Could not load lead discovery workspace status:",
          error,
        );
        setRedditConnected(false);
        setLeadDiscoveryEnabled(false);
      },
    );
  }, [
    currentUserId,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!currentUserId || !workspaceContext) return;

    const leadsReference = collection(
      getWorkspaceRef(workspaceContext),
      "Leads",
    );

    console.debug(
      "[Bantico Leads] Loading discovered leads from:",
      `/Organisation/${workspaceContext.organisationId}/WorkSpace/${workspaceContext.workspaceId}/Leads`,
    );

    return onSnapshot(
      leadsReference,
      (snapshot) => {
        const leads = snapshot.docs
          .map(mapRedditLeadDocument)
          .filter((lead) => !isRedditSystemLead(lead))
          .sort(
            (first, second) =>
              second.foundAtMs - first.foundAtMs ||
              second.matchScore - first.matchScore ||
              first.username.localeCompare(second.username),
          );

        setRedditLeads(leads);
      },
      (error) => {
        console.error("Could not load Bantico Leads:", error);
      },
    );
  }, [
    currentUserId,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (
      !currentUserId ||
      !workspaceContext
    ) {
      return;
    }

    let disposed = false;
    let syncInFlight = false;

    const runSync = async () => {
      if (
        disposed ||
        syncInFlight ||
        document.visibilityState ===
          "hidden"
      ) {
        return;
      }

      if (!workspaceUser) {
        return;
      }

      syncInFlight = true;

      try {
        await syncLeadsRedditChats(
          workspaceUser,
          workspaceContext,
        );
      } catch (error) {
        /*
         * Existing Firebase data stays visible if a background sync fails.
         * The next interval / focus will retry.
         */
        console.error(
          "[Bantico Leads] Reddit chat sync failed:",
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
    workspaceUser,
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
        "redditChats",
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

              const username =
                normalizeRedditUsername(
                  readString(
                    data.participantUsername,
                  ) ||
                  readString(
                    data.participantName,
                  ) ||
                  readString(
                    data.redditUsername,
                  ) ||
                  readString(
                    data.username,
                  ),
                );

              if (!username) {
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
                      data.participantPicture,
                    ),
                  ) ||
                  undefined,
                campaignId:
                  readString(
                    data.campaignId,
                  ),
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
                      `[Bantico Leads] Could not load Reddit messages for u/${username}:`,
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
            "[Bantico Leads] Could not load redditChats:",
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
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!currentUserId || !workspaceContext) {
      setCampaignNames({});
      return;
    }

    const campaignsReference = collection(
      getWorkspaceRef(workspaceContext),
      "Campaigns",
    );

    return onSnapshot(
      campaignsReference,
      (snapshot) => {
        const names: Record<string, string> = {};

        snapshot.docs.forEach((campaignDocument) => {
          const data = campaignDocument.data();

          names[campaignDocument.id] =
            readString(data.name) ||
            readString(data.campaignName) ||
            readString(data.title) ||
            "Campaign";
        });

        setCampaignNames(names);
      },
      (error) => {
        console.error(
          "[Bantico Leads] Could not load campaign names:",
          error,
        );
        setCampaignNames({});
      },
    );
  }, [
    currentUserId,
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
      const target = event.target as Node;

      if (
        stageMenuRef.current &&
        !stageMenuRef.current.contains(target)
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

  const enrichedLeads = useMemo(() => {
    const chats =
      Object.values(
        leadChatActivity,
      );

    return redditLeads.map((lead) => {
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
                  lead.username.toLowerCase()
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
          lead,
          relationshipStages[
            lead.username.toLowerCase()
          ],
          matchingChat,
        );

      const interactionEvents: LeadInteractionEvent[] = [];

      if (lead.createdAtMs) {
        interactionEvents.push({
          atMs: lead.createdAtMs,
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
                  lead.campaignId ||
                message.leadId ===
                  lead.id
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
        lead.outreachSentAtMs
      ) {
        interactionEvents.push({
          atMs: lead.outreachSentAtMs,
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
        ...lead,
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
    redditLeads,
    relationshipStages,
    leadChatActivity,
  ]);

  const sourceScopedLeads = useMemo(() => {
    if (leadSource === "all") {
      return enrichedLeads;
    }

    return enrichedLeads.filter(
      (lead) =>
        (lead.platform || "reddit").toLowerCase() === leadSource,
    );
  }, [enrichedLeads, leadSource]);

  const selectedLead = useMemo(
    () =>
      selectedLeadId
        ? enrichedLeads.find(
            (lead) =>
              lead.id === selectedLeadId,
          ) || null
        : null,
    [enrichedLeads, selectedLeadId],
  );

  const filteredLeads = useMemo(() => {
    const q = query.trim().toLowerCase();

    return sourceScopedLeads
      .filter((lead) => {
        const searchable = [
          lead.username,
          lead.displayName,
          lead.headline,
          lead.location,
          lead.jobTitle,
          lead.companyName,
          lead.whyTheyMatch,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();

        if (q && !searchable.includes(q)) {
          return false;
        }

        const stage = normalizeStage(lead.stage);
        const outreachStatus = lead.outreachStatus.toLowerCase();

        if (
          view === "sent" &&
          ![
            "sent",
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
      })
      .sort((first, second) => {
        const foundDifference =
          leadSort === "latest"
            ? second.foundAtMs - first.foundAtMs
            : first.foundAtMs - second.foundAtMs;

        return (
          foundDifference ||
          second.matchScore - first.matchScore ||
          first.username.localeCompare(second.username)
        );
      });
  }, [sourceScopedLeads, query, view, stageFilter, leadSort]);

  const recentlyActive = useMemo(() => {
    const threshold = Date.now() - 60 * 60 * 1000;

    return filteredLeads.filter(
      (lead) => lead.foundAtMs >= threshold,
    );
  }, [filteredLeads]);

  const earlier = useMemo(() => {
    const threshold = Date.now() - 60 * 60 * 1000;

    return filteredLeads.filter(
      (lead) => !lead.foundAtMs || lead.foundAtMs < threshold,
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

  const sourceSegmentPosition =
    leadSource === "reddit"
      ? 1
      : leadSource === "linkedin"
        ? 2
        : 0;

  const leadsSent = sourceScopedLeads.filter(
    (lead) =>
      outreachLifecycleRank(
        lead.stage,
      ) >=
        outreachLifecycleRank(
          "Sent",
        ) ||
      lead.outreachSentAtMs > 0,
  );

  const leadsReplied =
    sourceScopedLeads.filter(
      (lead) =>
        outreachLifecycleRank(
          lead.stage,
        ) >=
        outreachLifecycleRank(
          "Replied",
        ),
    );

  const leadsInterested =
    sourceScopedLeads.filter(
      (lead) =>
        outreachLifecycleRank(
          lead.stage,
        ) >=
        outreachLifecycleRank(
          "Qualified",
        ),
    );

  const leadsMeeting =
    sourceScopedLeads.filter(
      (lead) =>
        outreachLifecycleRank(
          lead.stage,
        ) >=
        outreachLifecycleRank(
          "Meeting",
        ),
    );

  const allLeadEventTimes =
    sourceScopedLeads.flatMap(
      (lead) =>
        [
          lead.foundAtMs,
          lead.outreachSentAtMs,
          lead.lastActivityAt,
        ].filter(
          (timestamp) =>
            timestamp > 0,
        ),
    );

  const leadBucketEnd =
    Date.now();

  const leadBucketStart =
    allLeadEventTimes.length > 0
      ? Math.min(
          ...allLeadEventTimes,
        )
      : leadBucketEnd -
        24 *
          60 *
          60 *
          1000;

  const leadBucketCount = 12;

  const buildLeadBuckets = (
    timestamps: number[],
  ) => {
    const buckets =
      Array.from(
        {
          length:
            leadBucketCount,
        },
        () => 0,
      );

    const duration = Math.max(
      1,
      leadBucketEnd -
        leadBucketStart,
    );

    timestamps.forEach(
      (timestamp) => {
        if (
          !timestamp ||
          timestamp <
            leadBucketStart ||
          timestamp >
            leadBucketEnd
        ) {
          return;
        }

        const position =
          (timestamp -
            leadBucketStart) /
          duration;

        const bucketIndex =
          Math.min(
            leadBucketCount -
              1,
            Math.max(
              0,
              Math.floor(
                position *
                  leadBucketCount,
              ),
            ),
          );

        buckets[
          bucketIndex
        ] += 1;
      },
    );

    return buckets;
  };

  const leadMetricLabels =
    Array.from(
      {
        length:
          leadBucketCount,
      },
      (_, index) => {
        const duration =
          Math.max(
            1,
            leadBucketEnd -
              leadBucketStart,
          );

        const timestamp =
          leadBucketStart +
          (duration /
            leadBucketCount) *
            (index + 0.5);

        const totalDays =
          duration /
          (24 *
            60 *
            60 *
            1000);

        return new Date(
          timestamp,
        ).toLocaleString(
          "en-US",
          totalDays <= 2
            ? {
                month: "short",
                day: "numeric",
                hour: "numeric",
                minute:
                  "2-digit",
              }
            : totalDays <= 90
              ? {
                  month:
                    "short",
                  day: "numeric",
                }
              : {
                  month:
                    "short",
                  year: "numeric",
                },
        );
      },
    );

  const leadMetricCards = [
    {
      label: "Leads found",
      value: String(
        sourceScopedLeads.length,
      ),
      values:
        buildLeadBuckets(
          sourceScopedLeads.map(
            (lead) =>
              lead.foundAtMs ||
              lead.createdAtMs ||
              lead.lastActivityAt,
          ),
        ),
    },
    {
      label: "DMs sent",
      value: String(
        leadsSent.length,
      ),
      values:
        buildLeadBuckets(
          leadsSent.map(
            (lead) =>
              lead.outreachSentAtMs ||
              lead.lastActivityAt,
          ),
        ),
    },
    {
      label: "Replies",
      value: String(
        leadsReplied.length,
      ),
      values:
        buildLeadBuckets(
          leadsReplied.map(
            (lead) =>
              lead.lastActivityAt,
          ),
        ),
    },
    {
      label: "Interested",
      value: String(
        leadsInterested.length,
      ),
      values:
        buildLeadBuckets(
          leadsInterested.map(
            (lead) =>
              lead.lastActivityAt,
          ),
        ),
    },
    {
      label: "Meetings",
      value: String(
        leadsMeeting.length,
      ),
      values:
        buildLeadBuckets(
          leadsMeeting.map(
            (lead) =>
              lead.lastActivityAt,
          ),
        ),
    },
  ];

  const leadReplyRate =
    leadsSent.length > 0
      ? Math.round(
          (leadsReplied.length /
            leadsSent.length) *
            1000,
        ) / 10
      : 0;

  const leadDiscoveryRunning =
    redditConnected === true &&
    leadDiscoveryEnabled === true;

  const leadDiscoveryStatus =
    redditConnected === null ||
    leadDiscoveryEnabled === null
      ? {
          className: "is-loading",
          label: "Checking",
        }
      : !redditConnected
        ? {
            className: "is-disconnected",
            label: "Reddit not connected",
          }
        : leadDiscoveryRunning
          ? {
              className: "is-live",
              label: "Live",
            }
          : {
              className: "is-ready",
              label: "Ready",
            };

  const leadMetricEmptyText =
    redditConnected === null ||
    leadDiscoveryEnabled === null
      ? "Checking activity…"
      : !redditConnected
        ? "Connect Reddit to start"
        : leadDiscoveryRunning
          ? "Waiting for activity"
          : "Lead discovery is stopped";

  const leadsEmptyText =
    enrichedLeads.length === 0
      ? redditConnected === null ||
        leadDiscoveryEnabled === null
        ? "Checking for prospects…"
        : !redditConnected
          ? "Connect Reddit to start finding prospects."
          : leadDiscoveryRunning
            ? "Bantico is searching Reddit for matching prospects. New prospects will appear here."
            : "No prospects yet. Start lead discovery to begin sourcing."
      : "No prospects match these filters.";

  const formatLeadAxis = (
    timestamp: number,
  ) => {
    const duration =
      Math.max(
        1,
        leadBucketEnd -
          leadBucketStart,
      );

    const totalDays =
      duration /
      (24 *
        60 *
        60 *
        1000);

    return new Date(
      timestamp,
    ).toLocaleString(
      "en-US",
      totalDays <= 2
        ? {
            hour: "numeric",
            minute: "2-digit",
          }
        : totalDays <= 90
          ? {
              month: "short",
              day: "numeric",
            }
          : {
              month: "short",
              year: "numeric",
            },
    );
  };

  const searchInput = (
    <div className="search-wrap">
      <span className="search-icon">
        <SearchIcon />
      </span>

      <input
        className="search-input"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder=""
        aria-label="Search leads"
      />
    </div>
  );

  return (
    <>
      <style
        dangerouslySetInnerHTML={{
          __html: css,
        }}
      />

      <div className="leads-page">
        <div className="leads-root">
          <main className="leads-supabase-shell">
            <header className="leads-supabase-header">
              <div>
                <h1 className="leads-supabase-title">
                  Leads
                </h1>

                <p className="leads-supabase-subtitle">
                  People Bantico found on Reddit and LinkedIn, and their outreach progress.
                </p>
              </div>
            </header>

            <section>
              <div className="leads-summary-row">
                <div className="leads-summary-copy">
                  <span>
                    <strong>
                      {sourceScopedLeads.length}
                    </strong>{" "}
                    Total leads
                  </span>

                  <span>
                    <strong>
                      {leadReplyRate}%
                    </strong>{" "}
                    Reply rate
                  </span>
                </div>

                <div
                  className={`leads-sync-status ${leadDiscoveryStatus.className}`}
                >
                  <span
                    className="leads-sync-dot"
                    aria-hidden="true"
                  />
                  {leadDiscoveryStatus.label}
                </div>
              </div>

              <div className="leads-metrics-scroll">
                <div className="leads-metrics-row">
                  {leadMetricCards.map(
                    (metric) => (
                      <div
                        className="leads-metric-card"
                        key={
                          metric.label
                        }
                      >
                        <div className="leads-metric-label">
                          {metric.label}
                        </div>

                        <div className="leads-metric-value">
                          {metric.value}
                        </div>

                        <div className="leads-mini-chart">
                          <LeadMetricChart
                            values={
                              metric.values
                            }
                            labels={
                              leadMetricLabels
                            }
                            seriesLabel={
                              metric.label
                            }
                            emptyText={
                              metric.label === "Leads found" &&
                              leadDiscoveryRunning
                                ? "Searching for prospects"
                                : leadMetricEmptyText
                            }
                          />
                        </div>

                        <div className="leads-card-axis">
                          <span>
                            {formatLeadAxis(
                              leadBucketStart,
                            )}
                          </span>

                          <span>
                            {formatLeadAxis(
                              leadBucketEnd,
                            )}
                          </span>
                        </div>
                      </div>
                    ),
                  )}
                </div>
              </div>
            </section>

            <section className="leads-list-panel">
              <div className="leads-section-heading">
                <h2>Leads</h2>

                <span>
                  {filteredLeads.length}{" "}
                  {filteredLeads.length ===
                  1
                    ? "person"
                    : "people"}
                </span>
              </div>

              <div className="controls-shell">
                <div className="controls-row">
                  <div className="desktop-search">
                    {searchInput}
                  </div>

                  <div className="controls-right">
                    <div
                      className="segment segment-three lead-source-segment"
                      role="group"
                      aria-label="Lead source"
                    >
                      <span
                        className={`segment-pill pos-${sourceSegmentPosition}`}
                        aria-hidden="true"
                      />

                      <button
                        type="button"
                        title="All sources"
                        aria-label="All sources"
                        className={`segment-button ${leadSource === "all" ? "active" : ""}`}
                        onClick={() => setLeadSource("all")}
                      >
                        <span className="lead-source-icon">
                          <PeopleIcon />
                        </span>
                      </button>

                      <button
                        type="button"
                        title="Reddit"
                        aria-label="Reddit leads only"
                        className={`segment-button ${leadSource === "reddit" ? "active" : ""}`}
                        onClick={() => setLeadSource("reddit")}
                      >
                        <span className="lead-source-icon">
                          <RedditIcon />
                        </span>
                      </button>

                      <button
                        type="button"
                        title="LinkedIn"
                        aria-label="LinkedIn leads only"
                        className={`segment-button ${leadSource === "linkedin" ? "active" : ""}`}
                        onClick={() => setLeadSource("linkedin")}
                      >
                        <span className="lead-source-icon">
                          <LinkedInIcon />
                        </span>
                      </button>
                    </div>

                    <div className="segment segment-three">
                      <span
                        className={`segment-pill pos-${firstSegmentPosition}`}
                      />

                      <button
                        type="button"
                        title="All leads"
                        aria-label="All leads"
                        className={`segment-button ${
                          view ===
                            "all" ||
                          view ===
                            "interested" ||
                          view ===
                            "meeting"
                            ? "active"
                            : ""
                        }`}
                        onClick={() =>
                          setView(
                            "all",
                          )
                        }
                      >
                        <PeopleIcon />
                      </button>

                      <button
                        type="button"
                        title="DMs sent"
                        aria-label="DMs sent"
                        className={`segment-button ${
                          view ===
                          "sent"
                            ? "active"
                            : ""
                        }`}
                        onClick={() =>
                          setView(
                            "sent",
                          )
                        }
                      >
                        <SendIcon />
                      </button>

                      <button
                        type="button"
                        title="Replied"
                        aria-label="Replied"
                        className={`segment-button ${
                          view ===
                          "replied"
                            ? "active"
                            : ""
                        }`}
                        onClick={() =>
                          setView(
                            "replied",
                          )
                        }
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
                          view ===
                          "interested"
                            ? "active"
                            : ""
                        }`}
                        onClick={() =>
                          setView(
                            "interested",
                          )
                        }
                      >
                        <InterestedIcon />
                      </button>

                      <button
                        type="button"
                        title="Meeting"
                        aria-label="Meeting"
                        className={`segment-button ${
                          view ===
                          "meeting"
                            ? "active"
                            : ""
                        }`}
                        onClick={() =>
                          setView(
                            "meeting",
                          )
                        }
                      >
                        <MeetingIcon />
                      </button>
                    </div>

                    <div
                      className="filter-wrap"
                      ref={stageMenuRef}
                    >
                      <button
                        type="button"
                        className="round-button"
                        aria-label="Filter leads"
                        aria-haspopup="menu"
                        aria-expanded={
                          stageMenuOpen
                        }
                        onClick={() =>
                          setStageMenuOpen(
                            (open) =>
                              !open,
                          )
                        }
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
                              Sort by
                            </div>

                            {[
                              {
                                value:
                                  "latest" as const,
                                label:
                                  "Latest first",
                              },
                              {
                                value:
                                  "oldest" as const,
                                label:
                                  "Oldest first",
                              },
                            ].map(
                              (
                                option,
                              ) => (
                                <button
                                  type="button"
                                  role="menuitem"
                                  key={
                                    option.value
                                  }
                                  className="filter-menu-item"
                                  onClick={() => {
                                    setLeadSort(
                                      option.value,
                                    );
                                    setStageMenuOpen(
                                      false,
                                    );
                                  }}
                                >
                                  <span>
                                    {
                                      option.label
                                    }
                                  </span>

                                  {leadSort ===
                                  option.value ? (
                                    <span className="filter-dot" />
                                  ) : null}
                                </button>
                              ),
                            )}
                          </div>

                          <div className="filter-menu-group">
                            <div className="filter-menu-label">
                              Filter leads by
                            </div>

                            {[
                              "All stages",
                              "Not sent",
                              "Replied",
                              "Interested",
                              "Meeting",
                            ].map(
                              (
                                option,
                              ) => (
                                <button
                                  type="button"
                                  role="menuitem"
                                  key={
                                    option
                                  }
                                  className="filter-menu-item"
                                  onClick={() => {
                                    setStageFilter(
                                      option,
                                    );
                                    setStageMenuOpen(
                                      false,
                                    );
                                  }}
                                >
                                  <span>
                                    {
                                      option
                                    }
                                  </span>

                                  {stageFilter ===
                                  option ? (
                                    <span className="filter-dot" />
                                  ) : null}
                                </button>
                              ),
                            )}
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
                  title="Recently found"
                  leads={
                    recentlyActive
                  }
                  onOpen={(lead) =>
                    setSelectedLeadId(
                      lead.id,
                    )
                  }
                />

                <LeadSection
                  title="Earlier"
                  leads={earlier}
                  onOpen={(lead) =>
                    setSelectedLeadId(
                      lead.id,
                    )
                  }
                />

                {filteredLeads.length ===
                0 ? (
                  <div className="empty-state">
                    {leadsEmptyText}
                  </div>
                ) : null}
              </div>
            </section>
          </main>
        </div>
      </div>

      <LeadDecisionPanel
        open={Boolean(
          selectedLead,
        )}
        onClose={() =>
          setSelectedLeadId(
            null,
          )
        }
        lead={selectedLead}
        campaignName={
          selectedLead?.campaignId
            ? campaignNames[
                selectedLead.campaignId
              ]
            : undefined
        }
      />
    </>
  );
}