// FILE: app/admin/view-leads/page.tsx  →  Leads page (yellow banner when the LinkedIn limit is reached)
"use client";



import React, { useEffect, useMemo, useRef, useState } from "react";
import { ThinkingOrb } from "thinking-orbs";
import { usePathname, useSearchParams } from "next/navigation";
import { type User } from "firebase/auth";
import {
  collection,
  doc,
  getDocs,
  getDoc,
  onSnapshot,
  serverTimestamp,
  updateDoc,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";

import { auth, db, functions as defaultFunctions } from "@/lib/firebaseClient";
import { getFunctions, httpsCallable } from "firebase/functions";
import { Check, ChevronDown, ClipboardCopy, Clock3, Layers3, Play, RefreshCw, Square, User as UserIcon, Users, X } from "lucide-react";
import LeadDecisionPanel from "./panel";
import LeadQualityReview from "./quality-review";
import { useWorkspace } from "../../WorkspaceContext";
import { useViewMode } from "../../useViewMode";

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

type LinkedInKeyPerson = {
  leadId: string; displayName?: string; jobTitle?: string; companyName?: string; linkedinProfileUrl?: string; avatarUrl?: string; matchScore?: number; whyTheyMatch?: string;
};


type ImportLinkedInPerson = {
  id: string;
  linkedinId?: string | null;
  linkedinPublicIdentifier?: string | null;
  linkedinProfileUrl?: string | null;
  profileUrl?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  displayName: string;
  headline?: string | null;
  location?: string | null;
  summary?: string | null;
  about?: string | null;
  jobTitle?: string | null;
  companyName?: string | null;
  companyId?: string | null;
  companyLogoUrl?: string | null;
  avatarUrl?: string | null;
  publicPictureUrl?: string | null;
  profilePictureUrl?: string | null;
  followerCount?: number | null;
  connectionsCount?: number | null;
  networkDistance?: string | null;
  websites?: string[];
  currentRole?: Record<string, unknown> | null;
  workExperience?: Array<Record<string, unknown>>;
  education?: Array<Record<string, unknown>>;
  matchScore?: number;
  whyTheyMatch?: string | null;
  matchedSearchQuery?: string | null;
  sourceRowIndex: number;
  sourceFacilityName: string;
  sourceOrganisationLocation?: string | null;
  sourceOrganisationWebsite?: string | null;
  enrichmentType?: string;
  sourceType?: string | null;
  contactSource?: string | null;
  sourceUrl?: string | null;
  emailAddress?: string | null;
  phoneNumber?: string | null;
  companyIndustry?: string | null;
  companyLocation?: string | null;
  companyLinkedInUrl?: string | null;
  companySize?: string | null;
  companyEmployeeRange?: { from?: number | null; to?: number | null } | null;
  hasLinkedIn?: boolean;
};

type ImportEnrichmentOrganisation = {
  sourceRowIndex: number;
  organisationName: string;
  location?: string | null;
  website?: string | null;
  people: ImportLinkedInPerson[];
  searchesRun?: number;
  profileLookups?: number;
};

type ImportLinkedInEnrichmentResponse = {
  success?: boolean;
  source?: string;
  mode?: string;
  organisationsProcessed?: number;
  peopleFound?: number;
  organisationsWithoutMatch?: number;
  searchesRun?: number;
  profileLookups?: number;
  organisations?: ImportEnrichmentOrganisation[];
  people?: ImportLinkedInPerson[];
  failedFacilities?: number;
  failedFacilityNames?: string[];
  requestedProfiles?: number;
  failedProfiles?: number;
  failures?: Array<{ url: string; reason: string }>;
  usesCustomerSearchCredits?: boolean;
  lookupAccount?: string;
};

type ImportEnrichmentProgress = {
  processed: number;
  total: number;
  peopleFound: number;
  failed: number;
};

type RedditLead = {
  id: string;
  username: string;
  displayName?: string;
  avatarUrl?: string;
  profileUrl?: string;
  platform?: string;
  sourcingProvider?: string;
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
  companyIndustry?: string;
  companyLocation?: string;
  companyLinkedInUrl?: string;
  companySize?: string;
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
  excluded: boolean;
  reviewRequired?: boolean;
  qualificationReason?: string;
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
  outreachMessageEditedManually?: boolean;
  // Written by LinkedInLeadDiscovery.js after Unipile confirms the invitation.
  linkedinConnectionNoteMode?: "with_note" | "without_note";
  linkedinConnectionNoteSent?: string;
  linkedinConnectionRequestNote?: string;
  linkedinInviteSentAtMs?: number;
  linkedinRequestQueued?: boolean;
  linkedinRequestError?: string;
  sourceLeadId?: string;

  // Imported prospect/list data. Keep the original row as well as normalized
  // fields so Google Sheets / CSV data is never lost.
  imported?: boolean;
  importedSource?: string;
  importListName?: string;
  priorContacted?: boolean;
  facilityName?: string;
  address?: string;
  emailAddress?: string;
  website?: string;
  phoneNumber?: string;
  importedData?: Record<string, string>;
  keyPeople?: LinkedInKeyPerson[];
  keyPeopleCount?: number;
  keyPeopleEnrichmentStatus?: string;
  keyPeopleEnrichedAtMs?: number;
  keyPersonForLeadId?: string;
  sourceFacilityName?: string;
  enrichmentType?: string;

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
type LeadSource = "all" | "reddit" | "linkedin" | "x";
type LeadSort = "latest" | "oldest";
type ProspectImportMode = "organisations" | "linkedin_profiles" | "manual";
type LinkedInInviteMode = "without_note" | "with_note";

// The invitation note is saved per lead in Firestore, separately from outreachMessage.
const LINKEDIN_INVITE_NOTE_LIMIT = 120;
const DEFAULT_LINKEDIN_INVITE_NOTE = "Hi {firstName}, I'd love to connect!";

// Outreach runs by itself (auto-find + one request every 30 minutes). Only the
// emergency stop / resume is shown. Set to true to bring back the old manual
// Find leads / Send request to all / queue Stop buttons.
const SHOW_MANUAL_OUTREACH_CONTROLS = false;

const css = `
/* LinkedIn limit banner (same look as Serus "Keine Credits" notice) */
.notice-banner{display:flex;flex-direction:column;align-items:flex-start;gap:12px;border-radius:24px;padding:16px 20px;margin:0 0 16px;background:#fdf3e1}
@media (min-width:640px){.notice-banner{flex-direction:row;align-items:center}}
.notice-banner-tile{display:flex;flex-shrink:0;align-items:center;justify-content:center;width:36px;height:36px;border-radius:12px;background:#fff;color:#b26a00;box-shadow:none}
.notice-banner-tile svg{width:18px;height:18px}
.notice-banner-body{min-width:0;flex:1}
.notice-banner-title{margin:0;font-size:14px;line-height:20px;font-weight:500;color:#171717}
.notice-banner-text{margin:2px 0 0;font-size:12px;line-height:16px;color:#6b6b6b}
.notice-banner-actions{display:flex;flex-shrink:0;align-items:center;gap:8px}
.notice-banner-button{display:inline-flex;align-items:center;justify-content:center;height:40px;padding:0 16px;border:0;border-radius:9999px;background:#fff;color:#a05f00;font-size:14px;font-weight:500;white-space:nowrap;cursor:pointer;transition:background-color .15s}
.notice-banner-button:hover{background:#fff8ec}
.notice-banner-button:focus-visible{outline:2px solid #a05f00;outline-offset:2px}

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

.lead-source-segment.segment-four .segment-pill.pos-0 { left:1px; }
.lead-source-segment.segment-four .segment-pill.pos-1 { left:37px; }
.lead-source-segment.segment-four .segment-pill.pos-2 { left:73px; }
.lead-source-segment.segment-four .segment-pill.pos-3 { left:109px; }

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
  background:#6DCC93;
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
    64px
    170px;
  align-items:center;
  gap:16px;
  background:#fff;
  border-bottom:1px solid rgba(24,25,37,.07);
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

.lead-actions {
  min-width:0;
  display:flex;
  align-items:center;
  justify-content:flex-end;
  gap:6px;
}

/* Bantico-owned menu, not an operating-system <select> popup. */
.linkedin-request-dropdown {
  position:relative;
  flex-shrink:0;
}
.linkedin-request-dropdown-trigger {
  display:inline-flex;
  align-items:center;
  justify-content:space-between;
  gap:12px;
  height:38px;
  min-width:207px;
  padding:0 13px 0 16px;
  border:1px solid rgba(24,25,37,.10);
  border-radius:999px;
  background:#f6f6f6;
  color:#191919;
  font:inherit;
  font-size:12px;
  font-weight:600;
  line-height:18px;
  cursor:pointer;
  transition:background .15s, border-color .15s;
}
.linkedin-request-dropdown-trigger:hover,
.linkedin-request-dropdown-trigger[aria-expanded="true"] {
  background:#eeeeee;
  border-color:rgba(24,25,37,.17);
}
.linkedin-request-dropdown-trigger:focus-visible,
.linkedin-request-dropdown-option:focus-visible {
  outline:2px solid #918df6;
  outline-offset:2px;
}
.linkedin-request-dropdown-trigger:disabled {
  opacity:.55;
  cursor:not-allowed;
}
.linkedin-request-dropdown-menu {
  position:absolute;
  z-index:100;
  top:calc(100% + 7px);
  right:0;
  width:246px;
  padding:5px;
  border:1px solid rgba(24,25,37,.08);
  border-radius:13px;
  background:#fff;
  box-shadow:0 10px 28px rgba(0,0,0,.10),0 2px 6px rgba(0,0,0,.04);
  animation:menuIn .15s ease both;
}
.linkedin-request-dropdown-option {
  display:flex;
  width:100%;
  align-items:center;
  justify-content:space-between;
  gap:14px;
  min-height:38px;
  padding:9px 11px;
  border:0;
  border-radius:9px;
  background:transparent;
  color:#191919;
  font:inherit;
  font-size:12px;
  font-weight:500;
  line-height:18px;
  text-align:left;
  cursor:pointer;
}
.linkedin-request-dropdown-option:hover,
.linkedin-request-dropdown-option[aria-checked="true"] {
  background:#f6f6f6;
}
.linkedin-request-dropdown-option svg { flex-shrink:0; }
/* Keep the dropdown text black despite the heading's generic span styles. */
.linkedin-request-dropdown-trigger > span { color:#191919; font-size:12px; font-weight:600; }

.lead-request-button {
  height:26px;
  padding:0 9px;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  border:1px solid rgba(24,25,37,.10);
  border-radius:6px;
  background:#fff;
  color:var(--fg-3);
  font-size:11px;
  line-height:16px;
  font-weight:500;
  cursor:pointer;
  transition:background .12s ease,border-color .12s ease,color .12s ease,opacity .12s ease;
  white-space:nowrap;
}

.lead-request-button:hover {
  background:#fafafa;
  border-color:rgba(24,25,37,.16);
  color:var(--fg-4);
}

.lead-request-button:focus-visible {
  outline:2px solid rgba(145,141,246,.32);
  outline-offset:1px;
}

.lead-request-button:disabled {
  cursor:not-allowed;
  opacity:.5;
}

.lead-exclude-button {
  width:26px;
  height:26px;
  padding:0;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  border:1px solid rgba(24,25,37,.10);
  border-radius:6px;
  background:#fff;
  color:var(--fg-3);
  font-size:11px;
  line-height:16px;
  font-weight:500;
  cursor:pointer;
  transition:background .12s ease,border-color .12s ease,color .12s ease,opacity .12s ease;
}

.lead-exclude-button:hover {
  background:#fafafa;
  border-color:rgba(24,25,37,.16);
  color:var(--fg-4);
}

.lead-exclude-button:focus-visible {
  outline:2px solid rgba(145,141,246,.32);
  outline-offset:1px;
}

.lead-exclude-button:disabled {
  cursor:not-allowed;
  opacity:.5;
}

.leads-exclude-error {
  margin:-6px 0 14px;
  color:#c84a4a;
  font-size:11px;
  line-height:16px;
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
    64px
    170px;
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
  gap:0;
  overflow:hidden;
}

.lead-subline {
  max-width:100%;
  margin-top:1px;
  color:var(--fg-2);
  font-size:10px;
  line-height:13px;
  font-weight:425;
  white-space:nowrap;
  overflow:hidden;
  text-overflow:ellipsis;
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

.reddit-mark {
  width:15px;
  height:15px;
  border-radius:3px;
  display:flex;
  align-items:center;
  justify-content:center;
  background:transparent;
  color:inherit;
  flex-shrink:0;
  overflow:hidden;
}

.reddit-mark img {
  width:15px;
  height:15px;
  object-fit:contain;
}

.linkedin-mark {
  width:15px;
  height:15px;
  border-radius:3px;
  display:flex;
  align-items:center;
  justify-content:center;
  background:#0a66c2;
  color:#fff;
  flex-shrink:0;
}

.linkedin-avatar-fallback {
  width:22px;
  height:22px;
  border-radius:999px;
  display:flex;
  align-items:center;
  justify-content:center;
  background:var(--bg-3);
  color:var(--fg-2);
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

/* Admin / Customer view toggle next to the title */
.leads-view-toggle {
  display:inline-flex;
  height:30px;
  align-items:stretch;
  gap:2px;
  padding:2px;
  border-radius:8px;
  background:var(--bg-2);
}

.leads-view-toggle button {
  padding:0 10px;
  border-radius:6px;
  background:transparent;
  color:var(--fg-2);
  font-size:12px;
  font-weight:500;
  white-space:nowrap;
  cursor:pointer;
  transition:color .15s ease,background .15s ease,box-shadow .15s ease;
}

.leads-view-toggle button:hover {
  color:var(--fg-4);
}

.leads-view-toggle button.active {
  background:#fff;
  color:var(--fg-4);
  box-shadow:0 1px 2px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.04);
}

/* Page title icon (Plain-style) */
.leads-title-row {
  display:flex;
  align-items:center;
  gap:10px;
}

.leads-title-icon {
  width:30px;
  height:30px;
  display:flex;
  align-items:center;
  justify-content:center;
  flex-shrink:0;
  color:var(--fg-3);
}

/* Welcome / explainer card (Plain inbox style) */
.leads-intro {
  position:relative;
  overflow:hidden;
  padding:28px;
  border-radius:12px;
  /* Bantico brand green #6DCC93, very light */
  background:#f1faf5;
}

.leads-intro-lines {
  position:absolute;
  inset:0;
  pointer-events:none;
  color:rgba(109,204,147,.45);
}

.leads-intro-card {
  position:relative;
  padding:28px 28px 26px;
  border:1px solid rgba(24,25,37,.08);
  border-radius:10px;
  background:#fff;
  box-shadow:0 1px 2px rgba(24,25,37,.04);
  animation:leadsIntroIn .35s cubic-bezier(.22,1,.36,1) both;
}

@keyframes leadsIntroIn {
  from { opacity:0; transform:translateY(6px); }
  to { opacity:1; transform:translateY(0); }
}

.leads-intro-logo {
  width:24px;
  height:24px;
  object-fit:contain;
}

.leads-intro-title {
  margin:18px 0 0;
  color:var(--fg-4);
  font-size:22px;
  line-height:30px;
  font-weight:500;
  letter-spacing:-.03em;
}

.leads-intro-text {
  margin:8px 0 0;
  max-width:820px;
  color:#55565f;
  font-size:14px;
  line-height:22px;
}

.leads-intro-text + .leads-intro-text {
  margin-top:10px;
}

.leads-intro-actions {
  display:flex;
  flex-wrap:wrap;
  gap:8px;
  margin-top:22px;
}

.leads-intro-button {
  height:36px;
  padding:0 14px;
  display:inline-flex;
  align-items:center;
  border-radius:8px;
  font-size:14px;
  font-weight:500;
  white-space:nowrap;
  transition:background .14s ease,border-color .14s ease;
}

.leads-intro-button.primary {
  background:#181925;
  color:#fff;
}

.leads-intro-button.primary:hover {
  background:#2b2c38;
}

.leads-intro-button.secondary {
  border:1px solid rgba(24,25,37,.12);
  background:#fff;
  color:var(--fg-4);
}

.leads-intro-button.secondary:hover {
  background:#fafafa;
}

.leads-intro-close {
  position:absolute;
  top:16px;
  right:16px;
  width:30px;
  height:30px;
  display:flex;
  align-items:center;
  justify-content:center;
  border-radius:7px;
  background:transparent;
  color:var(--fg-3);
  cursor:pointer;
}

.leads-intro-close:hover {
  background:var(--bg-2);
  color:var(--fg-4);
}

/* List heading: "All leads 290" + one-line explanation */
.leads-list-title {
  display:flex;
  align-items:center;
  gap:8px;
  margin:0;
  color:var(--fg-4);
  font-size:16px;
  line-height:22px;
  font-weight:500;
}

.leads-list-title .leads-list-count {
  color:var(--fg-2);
  font-size:14px;
  font-weight:400;
}

.leads-list-subtitle {
  margin:3px 0 0;
  color:var(--fg-2);
  font-size:13px;
  line-height:18px;
}

@media (max-width:640px) {
  .leads-intro { padding:14px; }
  .leads-intro-card { padding:22px 20px; }
}

/* Customer view: no Action column */
.list-root.no-actions .leads-table-head,
.list-root.no-actions .lead-row-inner {
  grid-template-columns:
    minmax(220px,1.5fr)
    minmax(150px,1fr)
    110px
    64px;
}

.list-root.no-actions .action-head {
  display:none;
}

.leads-customer-status {
  display:inline-flex;
  align-items:center;
  gap:8px;
  color:var(--fg-3);
  font-size:13px;
  line-height:18px;
}

.leads-customer-status-dot {
  width:7px;
  height:7px;
  border-radius:999px;
  background:var(--green-4);
  box-shadow:0 0 0 3px var(--green-1);
}

.leads-customer-status-dot.paused {
  background:var(--fg-1);
  box-shadow:0 0 0 3px var(--bg-2);
}

@media (max-width:767px) {
  .list-root.no-actions .leads-table-head,
  .list-root.no-actions .lead-row-inner {
    grid-template-columns:minmax(180px,1fr) 90px 52px;
  }
}

@media (max-width:767px) {
  .leads-table-head {
    grid-template-columns:minmax(180px,1fr) 90px 52px 72px;
  }

  .leads-table-head .source-head {
    display:none;
  }

  .lead-row-inner {
    grid-template-columns:minmax(180px,1fr) 90px 52px 72px;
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

  .leads-summary-actions {
    gap:8px;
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
  padding:22px 12px 120px;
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
  flex-wrap:wrap;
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

.leads-summary-actions {
  display:flex;
  align-items:center;
  gap:12px;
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
  background:var(--fg-1);
}

.leads-sync-dot.live {
  background:var(--green-4);
}

.leads-discovery-switch {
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

.leads-discovery-switch-button {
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
  transition:color .15s ease,opacity .15s ease;
}

.leads-discovery-switch-button:hover,
.leads-discovery-switch-button.active {
  color:var(--fg-4);
}

.leads-discovery-switch-button:disabled {
  cursor:not-allowed;
  opacity:.45;
}

.leads-discovery-switch-pill {
  position:absolute;
  z-index:1;
  top:1px;
  width:32px;
  height:30px;
  border-radius:999px;
  background:var(--background);
  box-shadow:0 1px 1px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.04);
  transition:right .2s ease;
}

.leads-discovery-switch-pill.run {
  right:35px;
}

.leads-discovery-switch-pill.stop {
  right:1px;
}

.leads-discovery-error {
  margin-top:10px;
  color:#c84a4a;
  font-size:11px;
  line-height:16px;
}

.leads-request-notice {
  margin-top:10px;
  color:var(--fg-3);
  font-size:11px;
  line-height:16px;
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


.leads-header-actions {
  display:flex;
  align-items:center;
  gap:8px;
  flex-shrink:0;
}

.leads-action-button {
  height:34px;
  padding:0 13px;
  border-radius:7px;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  gap:7px;
  font-size:12px;
  line-height:18px;
  font-weight:550;
  cursor:pointer;
  transition:background .14s ease,border-color .14s ease,box-shadow .14s ease,opacity .14s ease;
}

.leads-action-button:disabled {
  cursor:not-allowed;
  opacity:.5;
}

.leads-action-button.import {
  background:#3ecf8e;
  color:#083b2a;
  box-shadow:0 0 0 1px rgba(18,124,83,.12),0 1px 2px rgba(0,0,0,.05);
}

.leads-action-button.import:hover:not(:disabled) {
  background:#35c587;
}

.leads-action-button.export {
  border:1px solid rgba(24,25,37,.11);
  background:#fff;
  color:#4f4f55;
  box-shadow:0 1px 2px rgba(0,0,0,.025);
}

.leads-action-button.export:hover:not(:disabled) {
  background:#fafafa;
  border-color:rgba(24,25,37,.17);
}

.prospect-import-backdrop {
  position:fixed;
  inset:0;
  z-index:130;
  display:flex;
  align-items:center;
  justify-content:center;
  padding:24px;
  background:rgba(15,15,18,.18);
  backdrop-filter:blur(2px);
}

.prospect-import-modal {
  width:min(720px,100%);
  max-height:min(760px,calc(100dvh - 48px));
  overflow:auto;
  border:1px solid rgba(24,25,37,.10);
  border-radius:12px;
  background:#fff;
  box-shadow:0 24px 70px rgba(0,0,0,.17);
}

.prospect-import-header {
  display:flex;
  align-items:flex-start;
  justify-content:space-between;
  gap:18px;
  padding:20px 22px 16px;
  border-bottom:1px solid rgba(24,25,37,.08);
}

.prospect-import-title {
  margin:0;
  color:#181925;
  font-size:18px;
  line-height:24px;
  font-weight:600;
  letter-spacing:-.025em;
}

.prospect-import-subtitle {
  margin:4px 0 0;
  color:#7c7c83;
  font-size:12px;
  line-height:18px;
}

.prospect-import-close {
  width:30px;
  height:30px;
  border-radius:7px;
  background:#fff;
  color:#77777e;
  cursor:pointer;
  font-size:20px;
  line-height:28px;
}

.prospect-import-close:hover {
  background:#f5f5f5;
  color:#24242a;
}

.prospect-import-body {
  padding:18px 22px 20px;
}

.prospect-import-mode {
  display:inline-flex;
  gap:2px;
  padding:2px;
  margin-bottom:18px;
  border:1px solid rgba(24,25,37,.09);
  border-radius:8px;
  background:#f6f6f7;
}

.prospect-import-mode-button {
  height:30px;
  padding:0 11px;
  border-radius:6px;
  background:transparent;
  color:#77777e;
  font-size:11px;
  font-weight:550;
  cursor:pointer;
}

.prospect-import-mode-button.active {
  background:#fff;
  color:#24242a;
  box-shadow:0 1px 2px rgba(0,0,0,.07),0 0 0 1px rgba(24,25,37,.04);
}

.prospect-import-credit-note {
  margin:-6px 0 16px;
  padding:10px 11px;
  border:1px solid rgba(10,102,194,.12);
  border-radius:8px;
  background:#f5f9fd;
  color:#5f6f80;
  font-size:11px;
  line-height:16px;
}

.prospect-import-field {
  display:flex;
  flex-direction:column;
  gap:6px;
  margin-bottom:16px;
}

.prospect-import-label {
  color:#4f4f55;
  font-size:12px;
  line-height:17px;
  font-weight:550;
}

.prospect-import-input,
.prospect-import-textarea {
  width:100%;
  border:1px solid rgba(24,25,37,.12);
  border-radius:7px;
  background:#fff;
  color:#181925;
  outline:none;
  font-size:12px;
  line-height:18px;
  transition:border-color .14s ease,box-shadow .14s ease;
}

.prospect-import-input {
  height:36px;
  padding:0 10px;
}

.prospect-import-textarea {
  min-height:190px;
  resize:vertical;
  padding:10px 11px;
  font-family:SFMono-Regular,Consolas,"Liberation Mono",monospace;
  font-size:11px;
  line-height:17px;
}

.prospect-import-input:focus,
.prospect-import-textarea:focus {
  border-color:#3ecf8e;
  box-shadow:0 0 0 3px rgba(62,207,142,.13);
}

.prospect-import-upload {
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:14px;
  padding:11px 12px;
  border:1px dashed rgba(24,25,37,.17);
  border-radius:8px;
  background:#fafafa;
}

.prospect-import-upload-copy {
  min-width:0;
  color:#6f6f76;
  font-size:11px;
  line-height:16px;
}

.prospect-import-file {
  max-width:230px;
  color:#4f4f55;
  font-size:11px;
}

.prospect-import-check {
  display:flex;
  align-items:flex-start;
  gap:9px;
  color:#57575e;
  font-size:12px;
  line-height:18px;
  cursor:pointer;
}

.prospect-import-check input {
  margin-top:2px;
}

.prospect-import-preview {
  margin-top:16px;
  padding:11px 12px;
  border:1px solid rgba(24,25,37,.08);
  border-radius:8px;
  background:#fafafa;
  color:#717178;
  font-size:11px;
  line-height:17px;
}

.prospect-import-error {
  margin-top:12px;
  color:#c84a4a;
  font-size:11px;
  line-height:16px;
}


.prospect-import-enrichment-result {
  margin-top:10px;
  border:1px solid rgba(24,25,37,.09);
  border-radius:8px;
  overflow:hidden;
  background:#fff;
}

.prospect-import-enrichment-summary {
  padding:10px 12px;
  border-bottom:1px solid rgba(24,25,37,.07);
  background:#fafafa;
  color:#55555c;
  font-size:11px;
  line-height:17px;
}

.prospect-import-enrichment-list {
  max-height:180px;
  overflow:auto;
}

.prospect-import-enrichment-person {
  display:flex;
  align-items:center;
  gap:9px;
  padding:9px 12px;
  border-top:1px solid rgba(24,25,37,.055);
}

.prospect-import-enrichment-person:first-child {
  border-top:0;
}

.prospect-import-enrichment-avatar {
  width:26px;
  height:26px;
  flex:0 0 26px;
  overflow:hidden;
  border-radius:999px;
  background:#f1f1f1;
  object-fit:cover;
}

.prospect-import-enrichment-copy {
  min-width:0;
  flex:1;
}

.prospect-import-enrichment-name {
  overflow:hidden;
  color:#24242a;
  font-size:11px;
  line-height:15px;
  font-weight:600;
  text-overflow:ellipsis;
  white-space:nowrap;
}

.prospect-import-enrichment-meta {
  overflow:hidden;
  margin-top:1px;
  color:#84848a;
  font-size:10px;
  line-height:14px;
  text-overflow:ellipsis;
  white-space:nowrap;
}

.prospect-import-enrich {
  height:34px;
  padding:0 13px;
  border:1px solid rgba(24,25,37,.11);
  border-radius:7px;
  background:#181925;
  color:#fff;
  font-size:12px;
  font-weight:550;
  cursor:pointer;
}

.prospect-import-enrich:hover:not(:disabled) {
  background:#2b2c38;
}

.prospect-import-enrich:disabled {
  cursor:not-allowed;
  opacity:.5;
}

.prospect-import-footer {
  display:flex;
  align-items:center;
  justify-content:flex-end;
  gap:8px;
  padding:14px 22px;
  border-top:1px solid rgba(24,25,37,.08);
}

.prospect-import-secondary,
.prospect-import-primary {
  height:34px;
  padding:0 13px;
  border-radius:7px;
  font-size:12px;
  font-weight:550;
  cursor:pointer;
}

.prospect-import-secondary {
  border:1px solid rgba(24,25,37,.11);
  background:#fff;
  color:#55555c;
}

.prospect-import-primary {
  background:#3ecf8e;
  color:#083b2a;
}

.prospect-import-primary:hover:not(:disabled) {
  background:#35c587;
}

.prospect-import-primary:disabled {
  cursor:not-allowed;
  opacity:.5;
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

/* ------------------------------------------------------------------
 * Chatbase-style list: white card, plain readable headers, thin row
 * dividers inset from the card edge, no grey bands. Placed last so it
 * overrides the older list styles above.
 * ------------------------------------------------------------------ */
.list-root {
  padding:4px 12px 8px;
  border:1px solid #e4e4e7;
  border-radius:12px;
  box-shadow:none;
}

.leads-table-head {
  min-height:50px;
  padding:0 10px;
  background:#fff;
  border-bottom:1px solid #e4e4e7;
  color:#09090b;
  font-family:inherit;
  font-size:14px;
  line-height:20px;
  font-weight:500;
  letter-spacing:-.01em;
  text-transform:none;
}

/* Chatbase lists have no group labels between rows */
.list-root .section-header {
  display:none;
}

.lead-row {
  min-height:50px;
  border-bottom:1px solid #e4e4e7;
}

.list-section:last-of-type .lead-row:last-child {
  border-bottom:0;
}

.lead-row:hover,
.lead-row:focus-visible,
.lead-row:focus-within {
  background:#fafafa;
}

.lead-row-inner {
  min-height:50px;
  padding:0 10px;
}

.lead-name {
  color:#09090b;
  font-size:14px;
  line-height:20px;
  font-weight:400;
  letter-spacing:-.01em;
}

.lead-subline {
  margin-top:0;
  color:#71717a;
  font-size:12px;
  line-height:16px;
  font-weight:400;
}

.lead-avatar-wrap,
.lead-avatar,
.linkedin-avatar-fallback {
  width:24px;
  height:24px;
}

/* Source as plain icon + text, like a normal table cell */
.reddit-pill {
  height:auto;
  padding:0;
  gap:7px;
  border:0;
  background:transparent;
  color:#09090b;
  font-size:14px;
  line-height:20px;
}

.stage-column {
  color:#09090b;
  font-size:14px;
  line-height:20px;
  font-weight:400;
}

.stage-column.interested,
.stage-column.meeting {
  color:#16a34a;
  font-weight:500;
}

.time-column {
  color:#09090b;
  font-family:inherit;
  font-size:14px;
  line-height:20px;
  text-align:left;
}

.empty-state {
  padding:56px 20px;
  color:#71717a;
  font-size:14px;
}

/* ------------------------------------------------------------------
 * Plain-style page + list (clean, borderless rows, no column header)
 * ------------------------------------------------------------------ */
.leads-supabase-shell {
  gap:28px;
}

.leads-supabase-title {
  font-size:22px;
  line-height:30px;
  letter-spacing:-.02em;
}

.leads-title-icon {
  width:24px;
  height:24px;
}

.leads-list-title {
  font-size:15px;
  font-weight:600;
  letter-spacing:-.01em;
}

.leads-list-subtitle {
  margin-left:24px;
}

.list-root {
  padding:0;
  border:0;
  border-radius:0;
  background:transparent;
  box-shadow:none;
  border-top:1px solid #f0f0f1;
}

/* Plain has no column header row */
.list-root .leads-table-head {
  display:none;
}

.lead-row {
  min-height:66px;
  border-bottom:1px solid #f0f0f1;
}

.list-section:last-of-type .lead-row:last-child {
  border-bottom:1px solid #f0f0f1;
}

.lead-row:hover,
.lead-row:focus-visible,
.lead-row:focus-within {
  background:#fafafa;
}

.lead-row-inner {
  min-height:66px;
  padding:0 14px;
  grid-template-columns:
    minmax(240px,1.6fr)
    minmax(140px,1fr)
    130px
    110px
    170px;
}

.list-root.no-actions .lead-row-inner {
  grid-template-columns:
    minmax(240px,1.6fr)
    minmax(140px,1fr)
    130px
    110px;
}

.lead-primary {
  gap:12px;
}

.lead-avatar-wrap,
.lead-avatar,
.linkedin-avatar-fallback {
  width:28px;
  height:28px;
}

.lead-name {
  color:#18181b;
  font-size:15px;
  line-height:21px;
  font-weight:500;
  letter-spacing:-.01em;
}

.lead-subline {
  margin-top:1px;
  color:#71717a;
  font-size:13px;
  line-height:18px;
}

/* Source as a small outlined chip, like Plain's label chips */
.reddit-pill {
  height:26px;
  padding:0 9px 0 6px;
  gap:6px;
  border:1px solid #e4e4e7;
  border-radius:7px;
  background:#fff;
  color:#27272a;
  font-size:13px;
  line-height:18px;
}

/* Stage with a small status ring, like Plain's "Todo" / "Normal" */
.stage-column {
  display:inline-flex;
  align-items:center;
  gap:8px;
  color:#27272a;
  font-size:14px;
  line-height:20px;
  font-weight:400;
}

.stage-column::before {
  content:"";
  width:12px;
  height:12px;
  flex-shrink:0;
  border:1.5px solid #a1a1aa;
  border-radius:999px;
}

.stage-column.interested,
.stage-column.meeting {
  color:#15803d;
  font-weight:500;
}

.stage-column.interested::before,
.stage-column.meeting::before {
  border-color:#6dcc93;
  background:#6dcc93;
}

.time-column {
  display:inline-flex;
  align-items:center;
  justify-content:flex-start;
  gap:6px;
  color:#3f3f46;
  font-family:inherit;
  font-size:14px;
  line-height:20px;
  text-align:left;
  white-space:nowrap;
}

.time-column svg {
  color:#71717a;
}

@media (max-width:767px) {
  .lead-row-inner,
  .list-root.no-actions .lead-row-inner {
    grid-template-columns:minmax(180px,1fr) 110px 90px;
  }
}

/* ------------------------------------------------------------------
 * Plain-style depth: soft layered shadows on cards and buttons
 * ------------------------------------------------------------------ */
.leads-intro-card {
  border:1px solid rgba(24,25,37,.07);
  box-shadow:0 1px 2px rgba(24,25,37,.04);
}

/* Smaller buttons, like Plain's "View Labels" / "Build a Workflow" */
.leads-intro-actions {
  gap:6px;
  margin-top:20px;
}

.leads-intro-button {
  height:30px;
  padding:0 11px;
  border-radius:7px;
  font-size:13px;
}

.leads-intro-button.primary {
  background:#18181b;
  box-shadow:
    inset 0 1px 0 rgba(255,255,255,.12),
    0 0 0 1px #18181b,
    0 1px 2px rgba(24,25,37,.20),
    0 2px 4px rgba(24,25,37,.12);
}

.leads-intro-button.primary:hover {
  background:#27272a;
}

.leads-intro-button.secondary,
.leads-action-button.export,
.lead-request-button,
.lead-exclude-button {
  border:1px solid rgba(24,25,37,.10);
  background:#fff;
  box-shadow:
    0 1px 2px rgba(24,25,37,.06),
    0 1px 1px rgba(24,25,37,.03);
}

.leads-intro-button.secondary:hover,
.leads-action-button.export:hover:not(:disabled),
.lead-request-button:hover,
.lead-exclude-button:hover {
  background:#fafafa;
  box-shadow:
    0 1px 3px rgba(24,25,37,.08),
    0 1px 1px rgba(24,25,37,.04);
}

.leads-intro-button,
.leads-action-button,
.lead-request-button,
.lead-exclude-button {
  transition:background .14s ease,box-shadow .14s ease,transform .08s ease;
}

.leads-intro-button:active,
.leads-action-button:active:not(:disabled),
.lead-request-button:active:not(:disabled),
.lead-exclude-button:active:not(:disabled) {
  transform:translateY(.5px);
}


/* ------------------------------------------------------------------ */
/* Same look as Dashboard / Activity: bold black headings, pill        */
/* buttons, simple divided rows, roomy layout.                         */
/* ------------------------------------------------------------------ */
.leads-page { color:#111; }
.leads-supabase-shell { max-width:1200px; margin:0 auto; padding:40px 40px 120px; gap:28px; }
.leads-title-icon { display:none; }
.leads-supabase-title { font-size:34px; line-height:40px; font-weight:600; letter-spacing:-.03em; color:#111; }
.leads-intro { display:none; }
.leads-page-subtitle { margin:8px 0 0; color:#5f6368; font-size:15px; line-height:22px; }

.leads-view-toggle { height:36px; padding:3px; border-radius:999px; background:#f3f3f3; }
.leads-view-toggle button { padding:0 14px; border-radius:999px; font-size:13px; color:#5f6368; }
.leads-view-toggle button.active { background:#fff; color:#111; box-shadow:0 1px 2px rgba(0,0,0,.08); }

.leads-header-actions {
  gap:8px;
  flex:1 1 760px;
  min-width:0;
  flex-wrap:wrap;
  justify-content:flex-end;
}
.leads-action-button,
.leads-action-button.export {
  height:38px;
  padding:0 16px;
  border-radius:999px;
  border:1px solid #dedede;
  background:#fff;
  color:#343434;
  font-size:13px;
  font-weight:600;
  box-shadow:none;
}
.leads-action-button.export:hover:not(:disabled) { background:#f7f7f7; border-color:#dedede; }
.leads-action-button.import { background:#000; border-color:#000; color:#fff; box-shadow:none; }
.leads-action-button.import:hover:not(:disabled) { background:#2b2b2b; }

.leads-section-heading { align-items:flex-end; margin-bottom:16px; }
.leads-list-title { font-size:24px; line-height:30px; font-weight:600; letter-spacing:-.025em; color:#111; }
.leads-list-title svg { display:none; }
.leads-list-title .leads-list-count { font-size:18px; color:#9a9a9a; font-weight:500; }
.leads-list-subtitle { margin:4px 0 0; color:#5f6368; font-size:14px; }

.search-input { height:40px; border-radius:999px; background:#f3f3f3; font-size:14px; padding-left:36px; }
.search-icon { left:14px; }
.leads-discovery-switch { height:38px; padding:3px; gap:2px; align-items:center; background:#f3f3f3; box-sizing:border-box; }
.leads-discovery-switch-button { width:32px; height:32px; color:#5e5e5e; }
.leads-discovery-switch-button svg { display:block; }
.leads-discovery-switch-pill.run ~ .leads-discovery-switch-button.active { color:#fff; }
.leads-discovery-switch-pill.stop ~ .leads-discovery-switch-button.active { color:#000; }
.leads-discovery-switch-pill { top:3px; width:32px; height:32px; box-shadow:0 1px 2px rgba(0,0,0,.08); }
.leads-discovery-switch-pill.run { right:37px; background:#6DCC93; box-shadow:none; }
.leads-discovery-switch-pill.stop { right:3px; background:#fff; }
.search-input::placeholder { color:#8a8a8a; }

.list-root { border-top:1px solid #e6e6e6; }
.lead-row { min-height:72px; border-bottom:1px solid #e6e6e6; }
.list-section:last-of-type .lead-row:last-child { border-bottom:1px solid #e6e6e6; }
.lead-row:hover, .lead-row:focus-visible, .lead-row:focus-within { background:#fafafa; }
.lead-row-inner { min-height:72px; padding:0 8px; }
.lead-avatar-wrap, .lead-avatar, .linkedin-avatar-fallback { width:40px; height:40px; }
.lead-name { color:#111; font-size:15px; line-height:21px; font-weight:600; }
.lead-subline { color:#6b6b6b; font-size:13.5px; line-height:19px; }
.reddit-pill { height:28px; border-radius:999px; border-color:#e6e6e6; padding:0 11px 0 7px; font-weight:500; }
.stage-column { color:#111; font-size:14px; }
.time-column { color:#9a9a9a; font-size:13.5px; }
.lead-request-button { height:32px; padding:0 14px; border-radius:999px; background:#f3f3f3; border-color:transparent; color:#111; font-size:12.5px; font-weight:600; }
.lead-request-button:hover { background:#e8e8e8; border-color:transparent; color:#111; }
.lead-exclude-button { width:32px; height:32px; border-radius:999px; border-color:#e6e6e6; }

.leads-request-notice { font-size:13px; color:#5f6368; }
.leads-discovery-error { font-size:13px; }

@media (max-width:767px) {
  .leads-supabase-shell { padding:28px 16px 120px; }
  .leads-supabase-title { font-size:28px; line-height:34px; }
}

/* Uber-style pills for the filters: grey pills, black when selected. */
.controls-right { gap:12px; flex-wrap:wrap; }
.segment,
.lead-source-segment { height:auto; padding:0; gap:8px; background:transparent; width:auto; }
.segment-pill,
.lead-source-segment .segment-pill { display:none; }
.segment-button,
.lead-source-segment .segment-button {
  width:auto;
  height:38px;
  padding:0 14px;
  gap:7px;
  border-radius:999px;
  background:#f3f3f3;
  color:#111;
  font-size:14px;
  font-weight:500;
  white-space:nowrap;
  transition:background .15s ease,color .15s ease;
}
.segment-button:hover { background:#e8e8e8; color:#111; }
.segment-button.active { background:#000; color:#fff; }
.segment-button.active:hover { background:#000; }
.segment-button svg { width:15px; height:15px; }
.pill-label { line-height:1; }
.round-button {
  width:auto;
  height:38px;
  padding:0 14px;
  gap:7px;
  border-radius:999px;
  background:#f3f3f3;
  color:#111;
  font-size:14px;
  font-weight:500;
  box-shadow:none;
}
.round-button:hover { background:#e8e8e8; box-shadow:none; }
.round-button.active { background:#000; color:#fff; }
.round-button svg { width:15px; height:15px; }
/* Request type dropdown: same grey pill as Sent / Replied / Filter. */
.leads-page .linkedin-request-dropdown-trigger {
  min-width:0;
  height:38px;
  padding:0 14px;
  gap:7px;
  border:0;
  border-radius:999px;
  background:#f3f3f3;
  color:#111;
  font-size:14px;
  font-weight:500;
  white-space:nowrap;
  transition:background .15s ease,color .15s ease;
}
.leads-page .linkedin-request-dropdown-trigger:hover,
.leads-page .linkedin-request-dropdown-trigger[aria-expanded="true"] {
  background:#e8e8e8;
  border:0;
}
.leads-page .linkedin-request-dropdown-trigger > span,
.leads-page .linkedin-request-dropdown-trigger svg {
  color:#111;
  font-size:14px;
  font-weight:500;
}
.leads-page .linkedin-request-dropdown-menu {
  border:0;
  border-radius:14px;
  box-shadow:0 12px 32px rgba(0,0,0,.12),0 0 0 1px rgba(0,0,0,.05);
}
.leads-page .linkedin-request-dropdown-option {
  min-height:40px;
  border-radius:10px;
  color:#111;
  font-size:14px;
  font-weight:500;
}
.leads-page .linkedin-request-dropdown-option:hover,
.leads-page .linkedin-request-dropdown-option[aria-checked="true"] {
  background:#f3f3f3;
}

/* Rows: status as a soft pill, plain grey time */
.stage-column::before { display:none; }
.stage-column {
  justify-self:start;
  width:fit-content;
  padding:5px 12px;
  border-radius:999px;
  background:#f3f3f3;
  color:#111;
  font-size:13px;
  font-weight:500;
}
.stage-column.interested,
.stage-column.meeting { background:#ecf8f1; color:#087a4b; }
.time-column svg { display:none; }
.time-column { color:#8a8a8a; font-size:13.5px; }


/* Serus-style Leads / Exposures layout — all lead actions remain wired to existing handlers. */
.leads-page { background:#fafafa; color:#181818; font-family: "Geist", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI",sans-serif; letter-spacing:-.018em; }
.leads-root { background:#fafafa; }
.leads-supabase-shell { max-width:1440px; padding:32px 24px 80px; gap:14px; }
.leads-supabase-header { align-items:center; min-height:40px; justify-content:space-between; }
.serus-back-button { display:inline-flex; align-items:center; justify-content:center; gap:8px; min-height:40px; padding:0 18px; border-radius:999px; border:0; background:#fff; box-shadow:0 1px 2px #0000000a,0 1px 3px #0000000d; font-size:13px; font-weight:600; color:#1b1b1b; cursor:pointer; }
.serus-back-button:hover { background:#f4f4f4; }
.serus-main-grid { display:grid; grid-template-columns:minmax(0,1fr) 360px; gap:32px; align-items:start; }
.leads-list-panel { min-width:0; padding:16px; border-radius:24px; background:#fff; box-shadow:0 1px 2px #00000009,0 8px 8px -8px #00000009; }
.serus-list-toolbar { width:100%; display:flex; align-items:center; gap:8px; margin:0 0 8px; min-width:0; }
.serus-quick-filters { display:flex; flex:0 0 auto; align-items:center; gap:6px; }
.serus-filter-chip { flex:0 0 auto; min-height:29px; padding:0 10px; border:1px solid #e0e0e0; border-radius:999px; color:#252525; background:#fff; font-size:12px; font-weight:500; white-space:nowrap; cursor:pointer; }
.serus-filter-chip:hover,.serus-filter-chip.active { background:#f4f4f4; border-color:#d5d5d5; }
.serus-search-control { flex:1; min-width:110px; }
.serus-search-control .desktop-search { min-width:0; }
.serus-search-control .search-wrap { max-width:none; width:100%; }
.serus-search-control .search-input { width:100%; height:30px; padding:0 15px 0 37px; border:1px solid #dedede; border-radius:999px; background:#fff; color:#222; font-size:12px; font-weight:400; box-shadow:0 1px 2px #00000007; }
.serus-search-control .search-icon { left:13px; color:#999; width:14px; height:14px; }
.serus-search-control .search-input::placeholder { color:#a3a3a3; }
.serus-toolbar-popover { position:relative; flex-shrink:0; }
.serus-toolbar-dropdown { height:30px; padding:0 12px; display:inline-flex; align-items:center; justify-content:center; gap:7px; background:#f3f3f3; border-radius:999px; font-size:12px; font-weight:550; color:#242424; cursor:pointer; white-space:nowrap; }
.serus-toolbar-dropdown:hover { background:#eaeaea; }
.serus-dropdown-menu { position:absolute; top:37px; right:0; width:190px; max-height:330px; overflow-y:auto; z-index:45; padding:7px; border-radius:14px; background:#fff; box-shadow:0 8px 24px #00000018,0 0 0 1px #00000010; }
.serus-dropdown-menu button { display:flex; width:100%; align-items:center; justify-content:space-between; text-align:left; border-radius:9px; background:#fff; cursor:pointer; font-size:12px; padding:8px 10px; color:#333; }
.serus-dropdown-menu button:hover, .serus-dropdown-menu button.selected { background:#f5f4f7; }
.serus-dropdown-label { margin:7px 8px 4px; font-size:10px; font-weight:600; color:#999; }
.list-root { border:0; background:transparent; padding:0; }
.list-root .leads-table-head, .list-root .section-header { display:none; }
.serus-lead-row { min-height:56px; margin:0 -12px; border:0 !important; border-radius:16px; outline:none; cursor:pointer; }
.serus-lead-row:hover, .serus-lead-row:focus-visible { background:#f7f7f7; }
.serus-lead-row:focus-visible { box-shadow:inset 0 0 0 2px #b5a2fc; }
/* Keep the status pair flush with the list content edge. Actions float to its left on hover so the badges never drift. */
.serus-lead-row-inner { position:relative; min-height:56px; width:100%; padding:8px 12px; display:grid; grid-template-columns:minmax(0,1fr) 218px; gap:10px; align-items:center; }
.serus-lead-identity { min-width:0; display:flex; align-items:center; gap:12px; }
.serus-lead-avatar { flex:0 0 36px; width:36px; height:36px; background:#f3f3f3; border-radius:12px; display:flex; align-items:center; justify-content:center; overflow:hidden; }
.serus-lead-avatar .lead-avatar-wrap,.serus-lead-avatar .lead-avatar,.serus-lead-avatar .linkedin-avatar-fallback { width:26px !important; height:26px !important; border-radius:50% !important; overflow:hidden; }
.serus-lead-avatar .lead-avatar-wrap { flex-shrink:0; }
.serus-lead-copy { flex:1; min-width:0; display:flex; flex-direction:column; align-items:flex-start; gap:2px; }
.serus-lead-name-line { min-width:0; max-width:100%; width:100%; display:flex; align-items:center; gap:7px; }
.serus-lead-name { flex:0 1 auto; min-width:0; max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:13px; line-height:17px; letter-spacing:-.02em; color:#181818; font-weight:550; }
.serus-lead-date { font-size:11px; line-height:15px; font-weight:400; color:#999; }
/* A meaningful, live pipeline badge replaces the repeated chronological New label. */
/* Serus reference badges: soft neutral, amber, green and red with the same compact geometry.
   The left badge describes Bantico's actual outreach phase. */
.serus-phase-badge { flex:0 0 auto; padding:2px 7px; background:#f3f3f3; color:#696969; border-radius:999px; font-weight:550; font-size:10px; line-height:15px; white-space:nowrap; }
.serus-phase-badge.active { background:#ffead4; color:#9c4e00; } /* orange: In progress */
.serus-phase-badge.warning { background:#fff3b0; color:#806000; } /* yellow: Needs review */
.serus-phase-badge.positive { background:#e6f9e6; color:#297a3a; } /* Serus green-200 / green-900 */
.serus-phase-badge.critical { background:#feeaea; color:#cb2a2f; } /* Serus red-200 / red-900 */
.serus-phase-badge.neutral { background:#f3f3f3; color:#696969; }
/* Two fixed columns mean Sent, Queued and Request sent all start at the same x-position. */
.serus-lead-meta { min-width:0; width:218px; max-width:none; display:grid; grid-template-columns:86px 122px; align-items:center; gap:10px; }
.serus-source-pill { box-sizing:border-box; display:inline-flex; align-items:center; justify-content:center; min-width:0; width:86px; height:24px; padding:0 9px; border:1px solid #e0e0e0; border-radius:999px; background:#fff; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:11px; line-height:15px; color:#686868; }
.serus-stage-pill { box-sizing:border-box; display:inline-flex; align-items:center; justify-content:center; min-width:0; width:122px; height:24px; padding:0 9px; border-radius:999px; font-size:11px; line-height:14px; white-space:nowrap; background:#f1f1f1; color:#6a6a6a; overflow:hidden; text-overflow:ellipsis; }
.serus-stage-pill.critical { background:#ffe9ea; color:#e43f48; }
.serus-stage-pill.active { background:#f0eafe; color:#8a6cd5; }
.serus-stage-pill.positive { background:#e5f7ec; color:#22915b; }
/* Reserve no empty trailing action column: reveal action buttons BEFORE the channel/status pills. */
.serus-lead-row-actions { position:absolute; right:240px; top:50%; transform:translateY(-50%); z-index:2; display:flex; justify-content:flex-end; flex-shrink:0; align-items:center; gap:4px; width:32px; height:28px; overflow:visible; visibility:visible; pointer-events:auto; opacity:1; transition:none; }
/* Row action column stays visible at rest, on hover, and on keyboard focus. */
.serus-row-request { flex:0 0 auto; background:#f2f2f2; color:#333; border-radius:999px; height:28px; padding:0 10px; font-size:11px; white-space:nowrap; cursor:pointer; box-shadow:0 0 0 3px white; }
.serus-row-request:disabled { opacity:.45; cursor:not-allowed; }
.serus-row-remove { flex:0 0 26px; width:26px; height:26px; border-radius:999px; display:flex; justify-content:center; align-items:center; background:#f2f2f2; color:#888; cursor:pointer; box-shadow:0 0 0 3px white; }
.serus-row-remove:hover { color:#cd3535; background:#ffeded; }
/* Keep the admin settings reachable even when the leads list is much taller than the viewport. */
.serus-sidebar {
  min-width:0;
  position:sticky;
  top:24px;
  align-self:start;
  display:flex;
  flex-direction:column;
  gap:16px;
  max-height:calc(100vh - 48px);
  max-height:calc(100dvh - 48px);
  overflow-y:auto;
  overscroll-behavior-y:contain;
  -webkit-overflow-scrolling:touch;
  scrollbar-width:thin;
  scrollbar-color:#d0d0d0 transparent;
  padding-right:8px;
}
.serus-sidebar::-webkit-scrollbar { width:7px; }
.serus-sidebar::-webkit-scrollbar-track { background:transparent; }
.serus-sidebar::-webkit-scrollbar-thumb { background:#d0d0d0; border-radius:999px; }
.serus-sidebar::-webkit-scrollbar-thumb:hover { background:#aaa; }
.serus-side-card { border:0; border-radius:32px; background:#fff; box-shadow:0 1px 2px #0000000a,0 8px 8px -8px #0000000a; color:#191919; }
.serus-autopilot-card { padding:20px; display:flex; flex-direction:column; gap:0; }
.serus-autopilot-top { display:flex; align-items:center; justify-content:space-between; margin-bottom:2px; }
.serus-agent-symbol { width:25px; height:25px; flex:0 0 25px; display:flex; align-items:center; justify-content:center; color:#ce9aff; overflow:visible; }
.serus-agent-symbol canvas,.serus-agent-symbol svg { width:20px!important; height:20px!important; max-width:20px; max-height:20px; }
.serus-explain-pill { background:#f3f3f3; color:#2b2b2b; border-radius:999px; padding:9px 14px; font-size:12px; font-weight:550; white-space:nowrap; }
.serus-side-card h3 { font-size:18px; font-weight:600; letter-spacing:-.025em; line-height:25px; margin:0; color:#171717; }
.serus-autopilot-text { color:#717171; margin:4px 0 13px; font-size:13px; line-height:18px; letter-spacing:-.015em; }
.serus-autopilot-text strong { color:#9278e3; font-weight:500; }
.serus-autopilot-avatars { min-height:35px; display:flex; align-items:center; gap:0; margin:0 0 4px; }
.serus-mini-icon { width:24px; height:24px; border-radius:50%; display:flex; align-items:center; justify-content:center; background:#222; color:#fff; overflow:hidden; outline:2px solid white; }
.serus-mini-icon + .serus-mini-icon { margin-left:-8px; }
.serus-mini-icon svg { width:16px; height:16px; }
.serus-mini-icon.reddit { background:#ff4500; }
.serus-mini-icon.linkedin { background:#0a66c2; }
.serus-mini-icon.x-brand { background:#111; }
.serus-queue-count { font-size:11px; font-weight:600; margin-left:8px; white-space:nowrap; }
.serus-queue-caption { font-size:10px; line-height:13px; margin-left:auto; max-width:140px; color:#aaa; }
.serus-chart-count { text-align:right; margin-top:0; font-size:11px; color:#a8a8a8; font-weight:500; }
.serus-sparkline { width:100%; height:128px; display:block; margin-top:1px; }
.serus-chart-interactive { width:100%; height:128px; position:relative; margin-top:1px; cursor:crosshair; border-radius:8px; outline:none; }
.serus-chart-interactive:focus-visible { outline:2px solid #b8a4f8; outline-offset:3px; }
.serus-chart-svg { width:100%; height:100%; display:block; touch-action:none; overflow:visible; }
/* Serus exposure chart: a single small value bubble directly over the active dot. */
.serus-chart-hover-value {
  position:absolute;
  z-index:5;
  transform:translate(-50%,-100%);
  display:flex;
  align-items:center;
  justify-content:center;
  padding:2px 8px;
  background:#fff;
  border-radius:6px;
  color:#171717;
  font-family:"Geist Mono",ui-monospace,SFMono-Regular,Menlo,monospace;
  font-size:11px;
  line-height:15px;
  font-weight:600;
  letter-spacing:0;
  white-space:nowrap;
  box-shadow:0 4px 12px rgba(15, 23, 42, 0.08);
  pointer-events:none;
}
@keyframes serus-chart-pulse { 0%,100% { opacity:.18; transform:scale(1); } 50% { opacity:.48; transform:scale(1.55); } }
.serus-chart-end-pulse { transform-box:fill-box; transform-origin:center; animation:serus-chart-pulse 2.2s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) { .serus-chart-end-pulse { animation:none; } }
.serus-chart-foot { display:flex; justify-content:space-between; color:#aaa; font-size:10px; line-height:14px; margin:0 0 15px; gap:8px; }
.serus-autopilot-primary { width:100%; height:36px; display:flex; justify-content:center; align-items:center; background:#161616; color:#fff; border-radius:999px; border:0; font-size:12px; font-weight:600; text-align:center; text-decoration:none; cursor:pointer; }
.serus-autopilot-primary:hover { background:#333; }
.serus-autopilot-primary:disabled { opacity:.45; cursor:not-allowed; }
.serus-status-card { padding:20px 16px 12px; }
.serus-status-card h3 { font-size:16px; line-height:22px; font-weight:550; }
.serus-status-card p { color:#767676; font-size:13px; margin:3px 0 14px; line-height:18px; }
.serus-progress-label { color:#a0a0a0; font-size:11px; margin-bottom:7px; }
.serus-progress-track { height:7px; background:#ededed; border-radius:999px; width:100%; overflow:hidden; margin-bottom:10px; }
.serus-progress-track span { height:100%; display:block; border-radius:999px; background:#9e88ee; }
.serus-status-list { display:flex; flex-direction:column; gap:5px; }
.serus-status-list button { width:100%; min-height:33px; padding:5px 8px; display:flex; align-items:center; gap:8px; background:#fff; text-align:left; border-radius:12px; cursor:pointer; color:#1d1d1d; font-size:12px; }
.serus-status-list button:hover { background:#f5f5f5; }
.serus-status-list button>span:first-child { display:flex; align-items:center; gap:8px; flex:1; min-width:0; }
.serus-status-dot { width:7px; height:7px; background:#e8e8e8; border-radius:50%; flex-shrink:0; }
.serus-status-dot.active { background:#ffad26; }
.serus-status-dot.reached { background:#44b567; }
.serus-status-number { color:#8d8d8d; font-size:12px; }
.serus-lead-ago { color:#b0b0b0; }
.serus-status-list em { background:#f4f4f4; border-radius:999px; padding:3px 8px; color:#333; font-size:10px; font-style:normal; font-weight:600; }
.serus-top-tools { position:relative; margin-left:auto; font-size:12px; }
.serus-top-tools > summary, .serus-outreach-controls > summary, .serus-diagnostics > summary { list-style:none; cursor:pointer; background:#fff; color:#555; border-radius:999px; padding:10px 15px; border:1px solid #ececec; font-size:12px; font-weight:600; }
.serus-top-tools > summary::-webkit-details-marker, .serus-outreach-controls > summary::-webkit-details-marker, .serus-diagnostics > summary::-webkit-details-marker { display:none; }
.serus-top-tools[open] { width:min(100%,650px); }
.serus-top-tools .leads-header-actions { padding:14px; display:flex; justify-content:flex-start; background:white; border:1px solid #ededed; border-radius:20px; margin-top:9px; }
.serus-outreach-controls > summary, .serus-diagnostics > summary { background:transparent; color:#999; }
.serus-outreach-controls .leads-section-heading { display:block; margin-top:12px; padding:12px; background:white; border-radius:16px; }
.serus-outreach-controls .leads-section-heading > div:nth-child(2) { flex-wrap:wrap; margin-top:15px; }
.serus-outreach-controls .leads-list-title { font-size:16px; }
.serus-diagnostics { margin-top:6px; }
.serus-diagnostics[open] { display:flex; flex-direction:column; gap:10px; }
.serus-diagnostics > summary { align-self:start; }
.serus-diagnostics > div { max-width:100%; }
@media(max-width:1230px) { .serus-main-grid { grid-template-columns:minmax(0,1fr) 315px; gap:20px; } .serus-list-toolbar { flex-wrap:wrap; } .serus-search-control { flex:1 1 180px; } }
@media(max-width:1000px) { .serus-main-grid { grid-template-columns:minmax(0,1fr); } .serus-sidebar { position:static; display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); align-items:start; max-height:none; overflow:visible; overscroll-behavior-y:auto; padding-right:0; } .serus-outreach-controls { grid-column:1/-1; } }
@media(max-width:650px) { .leads-supabase-shell { padding:20px 12px 60px; } .leads-list-panel { padding:12px; border-radius:22px; } .serus-sidebar { display:flex; } .serus-list-toolbar { gap:8px; } .serus-quick-filters { width:100%; overflow-x:auto; padding-bottom:2px; } .serus-search-control { flex:1 1 100%; order:2; } .serus-lead-meta { width:96px; grid-template-columns:96px; gap:0; } .serus-source-pill { display:none; } .serus-stage-pill { width:96px; height:24px; font-size:10px; } .serus-lead-row { margin:0 -7px; } .serus-lead-row-inner { grid-template-columns:minmax(0,1fr) 96px; padding:8px 7px; gap:5px; } .serus-lead-identity { gap:8px; } .serus-lead-name { font-size:12px; } .serus-phase-badge { max-width:83px; overflow:hidden; text-overflow:ellipsis; } .serus-lead-avatar { flex-basis:32px; width:32px; height:32px; } .serus-lead-row-actions { width:26px; right:109px; } .serus-queue-caption { max-width:120px; } }

/* Restore admin quality check as a visible, first-class control. */
.serus-admin-actions { display:flex; align-items:center; flex-wrap:wrap; justify-content:flex-end; gap:10px; margin-left:auto; }
.serus-quality-check-button { display:inline-flex; align-items:center; justify-content:center; gap:8px; min-height:40px; padding:0 16px; color:#fff; background:#1c1c1c; border:1px solid #1c1c1c; border-radius:999px; font-size:12px; font-weight:600; line-height:1; cursor:pointer; white-space:nowrap; }
.serus-quality-check-button:hover:not(:disabled) { background:#343434; border-color:#343434; }
.serus-quality-check-button:focus-visible { outline:2px solid #a993f3; outline-offset:3px; }
.serus-quality-check-button:disabled { cursor:not-allowed; opacity:.45; }
.serus-copy-leads-button { display:inline-flex; align-items:center; justify-content:center; gap:8px; min-height:40px; padding:0 16px; color:#191919; background:#fff; border:1px solid rgba(24,25,37,.14); border-radius:999px; font-size:12px; font-weight:600; white-space:nowrap; cursor:pointer; }
.serus-copy-leads-button:hover:not(:disabled) { background:#f6f6f6; }
.serus-copy-leads-button:focus-visible { outline:2px solid #a993f3; outline-offset:3px; }
.serus-copy-leads-button:disabled { opacity:.5; cursor:not-allowed; }
.serus-copy-leads-notice { max-width:260px; color:#555; font-size:11px; line-height:16px; }
.serus-admin-actions .serus-top-tools { margin-left:0; position:relative; }
.serus-admin-actions .serus-top-tools[open] { width:auto; }
.serus-admin-actions .serus-top-tools .leads-header-actions { position:absolute; right:0; top:calc(100% + 9px); z-index:60; width:min(650px, calc(100vw - 36px)); max-height:min(70vh, 500px); overflow:auto; padding:14px; display:flex; align-items:flex-start; flex:unset; justify-content:flex-start; gap:8px; box-shadow:0 10px 35px #0000001c; }
/* Names and first status pill now occupy the same columns on every row. */
.serus-lead-name-line { display:grid; grid-template-columns:minmax(0, 208px) 110px; column-gap:12px; align-items:center; width:100%; min-width:0; }
.serus-lead-name { display:block; max-width:100%; }
.serus-phase-badge { display:inline-flex; align-items:center; justify-content:center; width:max-content; min-width:0; max-width:110px; overflow:hidden; text-overflow:ellipsis; line-height:17px; padding:2px 9px; }
@media(max-width:1230px) { .serus-lead-name-line { grid-template-columns:minmax(0, min(195px, 56%)) minmax(0, 110px); column-gap:9px; } }
@media(max-width:650px) { .serus-admin-actions { width:100%; margin-left:0; justify-content:flex-start; } .serus-lead-name-line { display:flex; flex-direction:column; align-items:flex-start; gap:2px; } .serus-lead-row-inner { min-height:64px; } .serus-lead-name { max-width:100%; } .serus-lead-date { display:none; } .serus-phase-badge { max-width:100%; } }


/* Match the reference's right-anchored trailing area. Both pill columns have
   stable widths, so every row stays straight, regardless of status length.
   The group itself is aligned to the same right edge as the Type filter. */
.serus-lead-row-inner,
.list-root.no-actions .serus-lead-row-inner {
  grid-template-columns:minmax(0,1fr) max-content;
  gap:12px;
}
.serus-lead-trailing {
  position:relative;
  display:flex;
  justify-content:flex-end;
  justify-self:end;
  align-items:center;
  min-width:0;
}
.serus-lead-meta {
  display:grid;
  grid-template-columns:86px 122px;
  align-items:center;
  gap:10px;
  width:218px;
  min-width:0;
  max-width:none;
}
.serus-source-pill {
  width:86px;
  min-width:0;
  padding:0 9px;
}
.serus-stage-pill {
  width:122px;
  min-width:0;
  padding:0 9px;
}
/* Hover controls anchor to the ACTUAL trailing-pill width, never to a guessed px offset. */
.serus-lead-row-actions {
  position:absolute;
  top:50%;
  right:calc(100% + 9px);
  transform:translateY(-50%);
  width:max-content;
  min-width:32px;
  justify-content:flex-end;
}
@media(max-width:650px) {
  .serus-lead-row-inner,
  .list-root.no-actions .serus-lead-row-inner { grid-template-columns:minmax(0,1fr) max-content; gap:5px; }
  .serus-lead-meta { width:96px; grid-template-columns:96px; gap:0; }
  .serus-source-pill { display:none; }
  .serus-stage-pill { width:96px; min-width:0; padding:0 8px; }
  .serus-lead-row-actions { right:calc(100% + 5px); min-width:26px; }
}


/* Last-column controls: [lead identity] [LinkedIn] [Request sent] [X].
   Reserve the X track on every row so hover never shifts the status pills. */
.serus-lead-name-line {
  display:grid;
  grid-template-columns:minmax(0,208px) 110px;
  column-gap:12px;
  align-items:center;
  width:100%;
  min-width:0;
}
.serus-lead-trailing {
  display:grid;
  grid-template-columns:218px 28px;
  gap:8px;
  align-items:center;
  justify-content:end;
  justify-self:end;
}
.serus-lead-meta {
  width:218px;
  grid-template-columns:86px 122px;
  gap:10px;
}
.serus-lead-row-actions {
  position:relative;
  right:auto;
  left:auto;
  top:auto;
  transform:none;
  grid-column:2;
  width:28px;
  min-width:28px;
  height:28px;
  display:flex;
  align-items:center;
  justify-content:center;
  gap:0;
  z-index:2;
}
/* Preserve the existing Send request operation without letting it push the X or status columns. */
.serus-row-request {
  position:absolute;
  top:0;
  right:calc(100% + 234px);
}
@media (min-width:651px) and (max-width:1230px) {
  .serus-lead-name-line {
    grid-template-columns:minmax(0,min(155px,48%)) 110px;
    column-gap:8px;
  }
}
@media (max-width:650px) {
  .serus-lead-name-line {
    display:flex;
    flex-direction:column;
    align-items:flex-start;
    gap:2px;
  }
  .serus-lead-trailing { grid-template-columns:96px 26px; gap:5px; }
  .serus-lead-meta { width:96px; grid-template-columns:96px; gap:0; }
  .serus-lead-row-actions { width:26px; min-width:26px; }
  .serus-row-request { right:calc(100% + 108px); }
}


/* The X belongs to the outer right edge of the Leads list, level with the Type
   filter. Take only this control out of the trailing grid: leave LinkedIn and
   Request sent in their unchanged aligned tracks. */
.serus-lead-row-inner,
.list-root.no-actions .serus-lead-row-inner {
  position:relative;
  overflow:visible;
}
.serus-lead-trailing { position:static; }
.serus-lead-row-actions {
  position:absolute;
  grid-column:auto;
  right:-12px; /* row uses margin-inline:-12px; match the toolbar's right edge */
  left:auto;
  top:50%;
  transform:translateY(-50%);
  width:28px;
  min-width:28px;
  height:28px;
  opacity:1;
  visibility:visible;
  pointer-events:auto;
}
@media (max-width:650px) {
  .serus-lead-row-actions { right:-7px; width:26px; min-width:26px; }
}


/* This list was still using overflow:hidden from an earlier design, which
   cut the rounded hover surface off at the right boundary. The surface is
   deliberately inset into the card's existing right padding. */
.leads-page .list-root { overflow:visible; }
/* Serus-style inset hover: the background extends behind the far-right X,
   while the existing lead columns and buttons stay at their exact positions. */
.leads-page .serus-lead-row {
  position:relative;
  isolation:isolate;
  background:transparent;
  box-shadow:none;
}
.leads-page .serus-lead-row::before {
  content:"";
  position:absolute;
  top:0;
  bottom:0;
  left:8px;
  right:-28px;
  z-index:-1;
  pointer-events:none;
  border-radius:16px;
  background:transparent;
  transition:background-color .15s ease;
}
.leads-page .serus-lead-row:hover,
.leads-page .serus-lead-row:focus-within,
.leads-page .serus-lead-row:focus-visible {
  background:transparent;
  box-shadow:none;
}
.leads-page .serus-lead-row:hover::before,
.leads-page .serus-lead-row:focus-within::before {
  background:#f5f5f5;
}
.leads-page .serus-lead-row:focus-visible::before {
  background:#f5f5f5;
  box-shadow:inset 0 0 0 2px #ce9aff;
}
.leads-page .serus-row-remove,
.leads-page .serus-row-remove:hover {
  box-shadow:none;
  outline:none;
}
.leads-page .serus-row-remove {
  background:#f2f2f2;
  color:#888;
  transition:background-color .12s ease,color .12s ease;
}
.leads-page .serus-row-remove:hover:not(:disabled) {
  background:#e9e9e9;
  color:#545454;
}
.leads-page .serus-row-remove:focus-visible {
  outline:2px solid #ce9aff;
  outline-offset:2px;
}
/* Show Serus's clean white separation ring around the X whenever the lead row
   is hovered (or the X itself is focused), without moving any row content. */
.leads-page .serus-lead-row:hover .serus-row-remove,
.leads-page .serus-lead-row:focus-within .serus-row-remove,
.leads-page .serus-row-remove:hover:not(:disabled) {
  box-shadow:0 0 0 3px #fff;
}


/* Serus Deep Scan-style lower card: header, two actions, one row, quiet footer. */
.leads-page .serus-diagnostics {
  width:calc(100% - 392px);
  max-width:100%;
  display:flex;
  flex-direction:column;
  gap:12px;
  margin:14px 0 0;
  padding:16px;
  border:0;
  border-radius:24px;
  background:#fff;
  box-shadow:0 1px 2px #0000000a, 0 3px 6px -2px #0000000a;
  color:#171717;
  font-size:13px;
}
.leads-page .serus-diagnostics-header {
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:14px;
  padding:12px;
}
.serus-diagnostics-title-area { min-width:0; flex:1; }
.serus-diagnostics-title-area h2 {
  margin:0;
  color:#171717;
  font-size:18px;
  font-weight:650;
  line-height:24px;
  letter-spacing:-.025em;
}
.serus-diagnostics-title-area p {
  margin:1px 0 0;
  color:#666;
  font-size:13px;
  font-weight:500;
  line-height:20px;
}
.serus-diagnostics-actions { display:flex; align-items:center; gap:12px; flex-shrink:0; }
.leads-page .serus-diagnostics-actions :is(button, a) {
  display:inline-flex; align-items:center; justify-content:center;
  gap:8px; height:40px; padding:0 16px; border:0;
  border-radius:999px; white-space:nowrap;
  font-size:13px; font-weight:600; cursor:pointer;
  transition:background-color .15s ease;
}
.leads-page .serus-diagnostics-primary { background:#B5A5F2; color:#000; }
.leads-page .serus-diagnostics-primary:hover { background:#B5A5F2; }
.leads-page .serus-diagnostics-secondary { background:#f2f2f2; color:#171717; }
.leads-page .serus-diagnostics-secondary:hover { background:#e5e5e5; }
.leads-page .serus-diagnostics-actions :is(button, a):focus-visible { outline:2px solid #ce9aff; outline-offset:2px; }
.leads-page .serus-diagnostics-status-row {
  display:flex; align-items:center; gap:12px; min-width:0;
  border-radius:16px; padding:12px;
  background:#fff;
}
.serus-diagnostics-platform-icon {
  display:flex; justify-content:center; align-items:center;
  flex:0 0 40px; height:40px; border-radius:12px; background:#f2f2f2;
}
.serus-diagnostics-platform-icon img { width:22px!important; height:22px!important; border-radius:5px!important; }
.serus-diagnostics-status-text { display:flex; flex:1; min-width:0; flex-direction:column; gap:1px; }
.serus-diagnostics-status-text b { color:#171717; font-size:13px; font-weight:600; line-height:20px; }
.serus-diagnostics-status-text small { color:#8f8f8f; font-size:12px; line-height:17px; }
.serus-diagnostics-trailing { display:flex; align-items:center; flex-shrink:0; gap:12px; }
.serus-diagnostics-channel-pill, .serus-diagnostics-stage-pill {
  display:inline-flex; align-items:center; justify-content:center;
  min-height:24px; width:fit-content; padding:3px 10px;
  border-radius:999px; font-size:11px; font-weight:500; white-space:nowrap;
}
.serus-diagnostics-channel-pill {
  color:#666; box-shadow:inset 0 0 0 1px #d9d9d9; background:#fff;
}
.serus-diagnostics-stage-pill { color:#333; background:#f2f2f2; }
.serus-diagnostics-stage-pill.running { background:#effbef; color:#297a3a; }
.serus-diagnostics-stage-pill.waiting { background:#fff1d9; color:#a35200; }
.serus-diagnostics-stage-pill.error { background:#feeaea; color:#cb2a2f; }
.serus-diagnostics-stage-pill.paused { background:#f2f2f2; color:#666; }
.serus-diagnostics-next {
  display:flex; align-items:center; gap:6px;
  padding:0 0 1px; font-size:13px; font-weight:500;
  color:#8f8f8f; line-height:20px;
}
.serus-diagnostics-next strong { color:#171717; font-weight:600; }
.leads-page .serus-diagnostics .serus-diagnostics-body {
  display:flex; flex-direction:column; gap:12px;
  padding:14px 0 0; border-top:1px solid #ececec; margin:0;
}
.leads-page .serus-diagnostics .serus-diagnostics-body > div { margin:0!important; max-width:100%; border-radius:14px!important; }
.leads-page .serus-customer-progress { display:flex; flex-wrap:wrap; gap:12px 24px; padding:16px; background:#f8f8f8; }
.leads-page .serus-customer-progress > div { display:flex; flex:1 1 125px; flex-direction:column; gap:4px; min-width:0; }
.leads-page .serus-customer-progress > div span { font-size:12px; color:#777; }
.leads-page .serus-customer-progress > div strong { font-size:20px; line-height:26px; color:#171717; }
.leads-page .serus-customer-progress p { flex-basis:100%; margin:0; font-size:12px; line-height:18px; color:#777; }
.serus-invite-settings { padding:16px; margin:12px 0 0; border-radius:16px; border:1px solid #f0f0f0; background:#fff; }
.serus-invite-settings-title { font-size:14px; color:#222; font-weight:650; }
.serus-invite-settings p { margin:6px 0 12px; font-size:12px; line-height:18px; color:#818181; }
.serus-invite-settings-fields { display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
.serus-invite-settings-fields input { flex:1 1 240px; min-width:0; min-height:38px; padding:0 14px; border:1px solid #dedede; border-radius:999px; background:#fff; outline:none; color:#222; font-size:12px; }
.serus-invite-settings-fields input:focus { border-color:#b8a4f8; }
.serus-invite-save { min-height:38px; padding:0 16px; border-radius:999px; background:#171717; color:white; font-size:12px; font-weight:600; cursor:pointer; }
.serus-invite-save:disabled { opacity:.4; cursor:not-allowed; }
.serus-invite-settings .serus-invite-success { color:#2b8650; }
.serus-invite-settings .serus-invite-error { color:#c33c3c; }
@media(max-width:1230px) and (min-width:1001px) { .leads-page .serus-diagnostics { width:calc(100% - 335px); } }
@media(max-width:1000px) { .leads-page .serus-diagnostics { width:100%; } }
@media(max-width:850px) {
 .leads-page .serus-diagnostics-header { align-items:flex-start; flex-direction:column; }
 .serus-diagnostics-actions { width:100%; flex-wrap:wrap; }
 .serus-diagnostics-trailing { gap:6px; }
}
@media(max-width:550px) {
 .leads-page .serus-diagnostics { padding:12px; }
 .leads-page .serus-diagnostics-header { padding:6px; }
 .leads-page .serus-diagnostics-status-row { padding:8px 6px; gap:8px; }
 .serus-diagnostics-channel-pill { display:none; }
 .leads-page .serus-diagnostics-actions :is(button, a) { padding:0 12px; }
}

/* ───── Visitors People-page look (white page, centred list, pills, 40px rows) ───── */
.leads-page { background:#fff !important; color:#181925; font-family: var(--font-inter,"Inter"), ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; letter-spacing:0; }
.leads-supabase-shell { background:#fff !important; }
.leads-supabase-header { justify-content:flex-end !important; min-height:0 !important; margin:0 !important; padding:0 !important; border:0 !important; background:none !important; }
.serus-admin-actions { display:flex; align-items:center; gap:12px; flex-wrap:wrap; justify-content:flex-end; }
.serus-quality-check-button, .serus-copy-leads-button, .serus-top-tools > summary { display:inline-flex !important; align-items:center; gap:8px; height:32px !important; padding:0 10px !important; border:0 !important; border-radius:999px !important; background:#fff !important; box-shadow:0 1px 1px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05) !important; color:#181925 !important; font-size:14px !important; font-weight:500 !important; cursor:pointer; list-style:none; }
.serus-quality-check-button svg, .serus-copy-leads-button svg { color:#999; }
.serus-top-tools > summary::-webkit-details-marker { display:none; }
.serus-top-tools { position:relative; }
.serus-top-tools .leads-header-actions { position:absolute; right:0; top:42px; z-index:50; display:flex; flex-direction:column; align-items:stretch; gap:2px; width:248px; padding:5px; border-radius:8px; background:#fff; box-shadow:0 1px 2px rgba(0,0,0,.06),0 10px 30px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05); }
.serus-top-tools .leads-action-button { justify-content:flex-start; height:auto !important; padding:6px 8px !important; border:0 !important; border-radius:4px !important; background:none !important; box-shadow:none !important; font-size:14px !important; font-weight:500 !important; color:#181925 !important; }
.serus-top-tools .leads-action-button:hover { background:rgba(0,0,0,.04) !important; }

.serus-main-grid.vl-main { display:block !important; width:100%; max-width:768px; margin:0 auto; padding:0 20px; box-sizing:border-box; align-self:center; }
.leads-list-panel.vl-panel { padding:0 !important; border:0 !important; border-radius:0 !important; background:none !important; box-shadow:none !important; }
.vl-head { display:flex; flex-direction:column; align-items:center; gap:4px; text-align:center; margin:8px 0 32px; }
.vl-h1 { margin:0; font-size:24px; line-height:32px; font-weight:500; letter-spacing:-.025em; color:#181925; }
.vl-sub { margin:0; font-size:15px; line-height:22px; color:#666; }
.vl-stats { display:flex; flex-wrap:wrap; gap:16px 32px; margin-bottom:32px; }
.vl-stat { display:flex !important; flex-direction:column; align-items:flex-start; gap:2px; padding:0 !important; border:0; background:none; cursor:pointer; text-align:left; transition:opacity .15s; }
.vl-stats:has(.vl-stat.is-on) .vl-stat:not(.is-on) { opacity:.45; }
.vl-statLabel { font-size:14px; line-height:20px; color:#666; }
.vl-statValue { font-size:14px; line-height:20px; font-weight:500; color:#181925; font-variant-numeric:tabular-nums; }
.vl-bar { display:flex; align-items:center; justify-content:space-between; gap:8px; min-height:32px; margin-bottom:24px; }
.vl-barRight { display:flex; align-items:center; gap:12px; }
.vl-menuWrap { position:relative; }
.vl-pill { display:inline-flex !important; align-items:center; gap:8px; height:32px; padding:0 10px !important; border:0 !important; border-radius:999px; background:#fff !important; box-shadow:0 1px 1px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05); font:inherit; font-size:14px; line-height:20px; font-weight:500; color:#181925 !important; white-space:nowrap; cursor:pointer; transition:all .15s; }
.vl-pill:hover { box-shadow:0 1px 1px rgba(0,0,0,.12),0 0 0 1px rgba(0,0,0,.1); }
.vl-pill:active { transform:scale(.985); }
.vl-pill:disabled { opacity:.5; cursor:default; }
.vl-round { width:30px; height:30px; display:grid !important; place-items:center; flex:none; border:0; border-radius:999px; background:#fff; box-shadow:0 1px 1px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05); cursor:pointer; transition:all .15s; }
.vl-round:hover, .vl-round.is-on { box-shadow:0 1px 1px rgba(0,0,0,.12),0 0 0 1px rgba(0,0,0,.1); }
.vl-menu { position:absolute; top:42px; left:0; z-index:50; width:220px; max-height:420px; overflow:auto; border-radius:8px; background:#fff; box-shadow:0 1px 2px rgba(0,0,0,.06),0 10px 30px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05); }
.vl-menuRight { left:auto; right:0; }
.vl-searchMenu { width:300px; }
.vl-menuGroup { display:flex; flex-direction:column; padding:5px; }
.vl-menuGroup + .vl-menuGroup { border-top:1px solid #f0f0f0; }
.vl-menuLabel { padding:6px 8px 4px; font-size:14px; line-height:20px; font-weight:500; color:#999; }
.vl-menuItem { display:flex !important; align-items:center; justify-content:space-between; gap:8px; width:100%; padding:6px 8px !important; border:0; border-radius:4px; background:none; font:inherit; font-size:14px; line-height:20px; font-weight:500; color:#181925; text-align:left; cursor:pointer; }
.vl-menuItem:hover { background:rgba(0,0,0,.04); }
.vl-menuDot { width:8px; height:8px; border-radius:50%; background:#286CFB; flex-shrink:0; }
.vl-searchMenu .search-wrap { position:relative; display:flex; align-items:center; gap:8px; height:32px; padding:0 8px; border:0 !important; border-radius:6px; background:#f5f5f5 !important; box-shadow:none !important; }
.vl-searchMenu .search-icon { position:static !important; display:grid; place-items:center; color:#999; transform:none !important; }
.vl-searchMenu .search-input { flex:1; min-width:0; height:32px !important; padding:0 !important; border:0 !important; outline:0; background:transparent !important; box-shadow:none !important; font-size:14px !important; color:#181925; }

/* Rows: the People list grid */
.list-root { display:flex; flex-direction:column; margin:0 -8px; padding:0 !important; border:0 !important; background:none !important; }
.list-root .section-header { padding:16px 8px 4px !important; border:0 !important; background:none !important; position:static !important; }
.list-root .section-header-inner { font-size:13px !important; font-weight:400 !important; color:#999 !important; text-transform:none !important; letter-spacing:0 !important; padding:0 !important; }
.list-root .list-section:first-child .section-header { padding-top:0 !important; }
.lead-row.vl-row { display:grid !important; grid-template-columns:1.45fr 1fr minmax(80px,120px) minmax(56px,80px); align-items:center; gap:16px; height:40px; min-height:0 !important; margin:0 !important; padding:0 8px !important; border:0 !important; border-radius:8px; background:none !important; box-shadow:none !important; cursor:pointer; outline:none; transition:background-color .15s; }
.lead-row.vl-row:hover, .lead-row.vl-row:focus-visible { background:rgba(0,0,0,.03) !important; }
.vl-c1 { display:flex; align-items:center; gap:8px; min-width:0; }
.vl-avatar { width:17px; height:17px; flex:none; display:grid; place-items:center; border-radius:50%; overflow:hidden; background:#f0f0f0; }
.vl-avatar .lead-avatar, .vl-avatar img, .vl-avatar .linkedin-avatar-fallback { width:17px !important; height:17px !important; min-width:0 !important; border-radius:50% !important; object-fit:cover; font-size:7px !important; border:0 !important; box-shadow:none !important; }
.vl-name { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:14px; font-weight:500; color:#181925; }
.vl-c2 { display:flex; justify-content:flex-end; min-width:0; }
.vl-chip { display:inline-flex; align-items:center; gap:6px; height:24px; max-width:100%; padding:0 10px 0 6px; border-radius:999px; border:1px solid #1819251a; font-size:12px; color:#999; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.vl-chipLogo { width:13px; height:13px; border-radius:50%; flex:none; }
.vl-c3 { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:13px; color:#999; }
.vl-c4 { position:relative; display:flex; justify-content:flex-end; align-items:center; min-width:0; }
.vl-time { font-size:13px; color:#999; white-space:nowrap; font-variant-numeric:tabular-nums; transition:opacity .15s; }
.vl-actions { position:absolute; right:0; display:flex; align-items:center; gap:6px; opacity:0; pointer-events:none; transition:opacity .15s; }
.lead-row.vl-row:hover .vl-actions, .lead-row.vl-row:focus-within .vl-actions { opacity:1; pointer-events:auto; }
.lead-row.vl-row:hover .vl-time, .lead-row.vl-row:focus-within .vl-time { opacity:0; }
.vl-rowX { width:24px; height:24px; display:grid; place-items:center; border:0; border-radius:999px; background:#fff; box-shadow:0 1px 1px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05); color:#999; cursor:pointer; }
.vl-rowX:hover { color:#181925; }
.vl-rowBtn { height:24px; padding:0 8px; border:0; border-radius:999px; background:#fff; box-shadow:0 1px 1px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05); font:inherit; font-size:12px; font-weight:500; color:#181925; white-space:nowrap; cursor:pointer; }
.list-root .empty-state { padding:56px 16px !important; text-align:center; font-size:13px; color:#999 !important; background:none !important; border:0 !important; }
.leads-exclude-error { margin:0 0 12px; font-size:13px; color:#b32100; }

/* Admin-only controls and diagnostics below the list, same column */
.serus-sidebar.vl-aside { position:static !important; display:block !important; max-height:none !important; overflow:visible !important; width:auto !important; margin-top:40px; padding:0 !important; }
.serus-sidebar.vl-aside:empty { display:none !important; }
.serus-outreach-controls { border-radius:12px !important; background:#fff !important; box-shadow:0 1px 1px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05) !important; border:0 !important; }
.serus-diagnostics.vl-diag { width:100%; max-width:728px; margin:24px auto 0 !important; box-sizing:border-box; align-self:center; }
.serus-diagnostics.is-customer { display:none !important; }
/* Toolbar and row buttons: soft grey, no shadow. */
.serus-quality-check-button, .serus-top-tools > summary, .serus-copy-leads-button { background:#f5f5f5 !important; box-shadow:none !important; border:0 !important; }
.serus-quality-check-button:hover, .serus-top-tools > summary:hover, .serus-top-tools[open] > summary, .serus-copy-leads-button:hover { background:#ececec !important; box-shadow:none !important; }
.vl-pill, .vl-round, .vl-rowBtn, .vl-rowX { background:#f5f5f5 !important; box-shadow:none !important; }
.vl-pill:hover, .vl-round:hover, .vl-round.is-on, .vl-pill[aria-expanded="true"], .vl-rowBtn:hover, .vl-rowX:hover { background:#ececec !important; box-shadow:none !important; }
.notice-banner { max-width:728px; margin:0 auto 24px !important; border-radius:12px; background:#fdf3e1; box-shadow:none !important; border:0 !important; }
.leads-intro { max-width:768px; margin:0 auto 24px !important; }
@media (max-width:640px) {
  .lead-row.vl-row { grid-template-columns:1fr auto; }
  .vl-c2, .vl-c3 { display:none; }
  .vl-barRight { gap:8px; }
}

/* ===== Mixpanel "Users" table layout (Oct 2026) ===== */
.serus-main-grid.vl-main { max-width:none !important; margin:0 !important; padding:0 !important; }
.leads-supabase-shell { max-width:none !important; padding:32px 40px 80px !important; }
.notice-banner { max-width:none !important; margin:0 0 24px !important; border-radius:10px; background:#fff8ec !important; border:1px solid #f6e3bf !important; }
.leads-intro { max-width:none !important; margin:0 0 24px !important; }
.serus-diagnostics.vl-diag { max-width:none !important; }
.vl-head { flex-direction:row !important; align-items:center !important; justify-content:space-between; text-align:left !important; margin:0 0 20px !important; }
.vl-h1 { font-size:28px !important; line-height:36px !important; font-weight:600 !important; letter-spacing:-.01em !important; color:#2a2a2f !important; }
.vl-bar { justify-content:flex-start !important; gap:10px !important; margin-bottom:16px !important; flex-wrap:wrap; }
.vl-count { margin:0 6px 0 0; font-size:15px; color:#2a2a2f; white-space:nowrap; }
.vl-count b { font-weight:600; margin-right:4px; }
.vl-count span { color:#8f8f91; }
.vl-barRight { margin-left:auto; gap:8px !important; }
.vl-pill { height:32px !important; padding:0 12px !important; border-radius:6px !important; font-size:14px; font-weight:500; color:#2a2a2f; }
.vl-round { width:32px !important; height:32px !important; border-radius:6px !important; }
.vl-menu { top:38px !important; border-radius:8px !important; }
.list-root.vl-table { margin:0 !important; border:1px solid #e9e9e9 !important; border-radius:10px !important; overflow:hidden; background:#fff !important; }
.vl-thead, .lead-row.vl-row { display:grid !important; grid-template-columns:minmax(200px,1.4fr) minmax(160px,1.6fr) minmax(130px,1.1fr) minmax(130px,1fr) 118px 130px 96px !important; align-items:center; column-gap:16px !important; }
.vl-thead { min-height:46px; padding:0 20px; background:#f9f9f9; border-bottom:1px solid #e9e9e9; font-size:14px; font-weight:500; color:#2a2a2f; }
.vl-thead .vl-c4 { justify-content:flex-end; display:flex; }
.vl-thead > span { font-size:14px !important; font-weight:500; color:#2a2a2f !important; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.vl-thead .vl-c2 { justify-content:flex-start !important; }
.list-root .section-header { padding:0 !important; }
.list-root .section-header-inner { display:flex; align-items:center; gap:8px; min-height:34px; padding:0 20px !important; background:#fcfcfc; border-bottom:1px solid #f0f0f0; font-size:12px !important; font-weight:500 !important; color:#626266 !important; text-transform:uppercase !important; letter-spacing:.04em !important; }
.list-root .list-section:first-child .section-header { padding-top:0 !important; }
.list-root .list-section + .list-section .section-header-inner { border-top:1px solid #e9e9e9; }
.vl-groupCount { padding:1px 6px; border-radius:4px; background:#f0f0f0; font-size:11px; color:#626266; letter-spacing:0; }
.lead-row.vl-row { height:auto !important; min-height:56px !important; padding:0 20px !important; border-radius:0 !important; border-bottom:1px solid #f0f0f0 !important; font-size:14px; }
.list-section:last-of-type .lead-row.vl-row:last-child { border-bottom:0 !important; }
.lead-row.vl-row:hover, .lead-row.vl-row:focus-visible { background:#fafafa !important; }
.vl-c1 { gap:10px !important; }
.vl-avatar, .vl-avatar .lead-avatar, .vl-avatar img, .vl-avatar .linkedin-avatar-fallback { width:28px !important; height:28px !important; font-size:10px !important; }
.vl-name { font-size:14px !important; font-weight:400 !important; color:#2a2a2f !important; }
.vl-cTitle, .vl-cCompany, .vl-cLoc { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#2a2a2f; }
.lead-row .vl-cLoc, .lead-row .vl-cCompany { color:#626266; }
.vl-c2 { justify-content:flex-start !important; }
.vl-chip { height:24px; padding:0 8px 0 6px; border:0 !important; border-radius:4px !important; background:#f6f6f6; color:#626266 !important; }
.vl-c3 { overflow:visible !important; }
.vl-tag { display:inline-flex; align-items:center; height:22px; padding:0 8px; border-radius:4px; font-size:12px; font-weight:500; white-space:nowrap; background:#f2f2f2; color:#626266; }
.vl-tag.is-active { background:#efebff; color:#5b3fd6; }
.vl-tag.is-positive { background:#e5f6ec; color:#1f7a4d; }
.vl-tag.is-critical { background:#ffece7; color:#c2452a; }
.vl-time { font-size:14px !important; color:#626266 !important; }
.list-root .empty-state { padding:56px 16px !important; }
@media (max-width:1200px) {
  .vl-thead, .lead-row.vl-row { grid-template-columns:minmax(180px,1.4fr) minmax(140px,1.4fr) minmax(120px,1fr) 110px 120px 80px !important; }
  .vl-cLoc { display:none !important; }
}
@media (max-width:900px) {
  .leads-supabase-shell { padding:24px 16px 64px !important; }
  .vl-thead, .lead-row.vl-row { grid-template-columns:minmax(0,1fr) 120px 72px !important; }
  .vl-cTitle, .vl-cCompany, .vl-cLoc, .vl-c2 { display:none !important; }
  .vl-count span { display:none; }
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


function normalizeImportHeader(value: string) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function parseDelimitedRow(line: string, delimiter: string) {
  const cells: string[] = [];
  let current = "";
  let quoted = false;

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];

    if (character === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }

    if (character === delimiter && !quoted) {
      cells.push(current.trim());
      current = "";
      continue;
    }

    current += character;
  }

  cells.push(current.trim());
  return cells;
}

function parseImportedProspects(value: string) {
  const normalized = String(value || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim();

  if (!normalized) {
    return {
      headers: [] as string[],
      rows: [] as Record<string, string>[],
    };
  }

  const lines = normalized
    .split("\n")
    .filter((line) => line.trim().length > 0);

  if (!lines.length) {
    return {
      headers: [] as string[],
      rows: [] as Record<string, string>[],
    };
  }

  const delimiter =
    lines[0].includes("\t") ? "\t" : ",";

  const headers = parseDelimitedRow(
    lines[0],
    delimiter,
  ).map((header, index) =>
    header.trim() || `Column ${index + 1}`,
  );

  const rows = lines
    .slice(1)
    .map((line) => {
      const cells = parseDelimitedRow(
        line,
        delimiter,
      );

      const row: Record<string, string> = {};

      headers.forEach((header, index) => {
        row[header] = String(
          cells[index] ?? "",
        ).trim();
      });

      return row;
    })
    .filter((row) =>
      Object.values(row).some(Boolean),
    );

  return { headers, rows };
}

function extractLinkedInProfileUrls(value: string) {
  const matches = String(value || "").match(
    /(?:https?:\/\/)?(?:[a-z0-9-]+\.)?linkedin\.com\/in\/[a-z0-9%_.~\-]+\/?(?:\?[^\s<>()\[\]{}"]*)?/gi,
  ) || [];

  const urls = matches
    .map((match) => {
      const raw = /^https?:\/\//i.test(match)
        ? match
        : `https://${match}`;

      try {
        const parsed = new URL(raw);
        const profileMatch = parsed.pathname.match(/^\/in\/([^/?#]+)/i);
        if (!profileMatch) return "";
        const identifier = profileMatch[1].replace(/[.,;:]+$/, "");
        return identifier ? `https://www.linkedin.com/in/${identifier}` : "";
      } catch {
        return "";
      }
    })
    .filter(Boolean);

  return Array.from(new Set(urls));
}

type ManualLeadRow = {
  name: string;
  jobTitle: string;
  company: string;
  location: string;
  notes: string;
  linkedinUrl: string;
  website: string;
  email: string;
};

function parseManualLeadList(value: string): ManualLeadRow[] {
  const input = String(value || "").replace(/\r\n?/g, "\n").trim();
  if (!input) return [];
  const rows: ManualLeadRow[] = [];
  const normalizeUrl = (url: string) => url.replace(/[.,;:]+$/, "");
  const profileUrl = (text: string) => extractLinkedInProfileUrls(text)[0] || "";
  const table = parseImportedProspects(input);
  const hasNameHeader = table.headers.some((h) => /^(name|full name|person|contact|founder name|display name)$/i.test(h.trim()));
  if (hasNameHeader) {
    for (const row of table.rows) {
      const read = (aliases: string[]) => importedRowValue(row, aliases);
      const name = read(["name", "full name", "person", "contact", "founder name", "display name"]);
      if (!name) continue;
      const linked = read(["linkedin", "linkedin url", "linkedin profile", "linkedin profile url", "profile url"]);
      rows.push({
        name, jobTitle: read(["title", "role", "job title", "position"]),
        company: read(["company", "company name", "organization", "organisation"]),
        location: read(["location", "city", "city/state", "city state"]),
        notes: read(["notes", "description", "industry", "about"]),
        linkedinUrl: profileUrl(linked), website: read(["website", "company website", "url"]),
        email: read(["email", "email address"]),
      });
    }
  } else {
    // Numbered ChatGPT-style lists; preserve freeform details without guessing a profile URL.
    const blocks = input.split(/(?=^\s*\d{1,5}[.)]\s+)/m).map((x) => x.trim()).filter(Boolean);
    const effectiveBlocks = blocks.length === 1 && !/^\d+[.)]\s/.test(input)
      ? input.split(/\n\s*\n+/).map((x) => x.trim()).filter(Boolean) : blocks;
    for (const block of effectiveBlocks) {
      const cleaned = block.replace(/^\s*\d{1,5}[.)]\s*/, "").trim();
      const lines = cleaned.split("\n").map((x) => x.trim()).filter(Boolean)
        .filter((x) => !/^\+\d+$|^start here$|^\[image\]/i.test(x));
      if (!lines.length) continue;
      // First line: "Rob Cheung"; next: "Co-founder, Zo Computer."
      // Also accepts "Rob Cheung - Co-founder, Zo Computer".
      let name = lines[0].replace(/^\*\*|\*\*$/g, "").replace(/\.$/, "").trim();
      let titleAndCompany = lines.length > 1 ? lines[1] : "";
      const inline = name.match(/^([^–—|]+?)\s+[-–—|]\s+(.+)$/);
      if (inline && !titleAndCompany) { name = inline[1].trim(); titleAndCompany = inline[2]; }
      const roleMatch = titleAndCompany.match(/^(.+?)\s*(?:,|\bat\b|\bof\b)\s+(.+?)\.?$/i);
      const locationLine = lines.find((line, i) => i > 0 && /\b(?:NY|New York|Brooklyn|Queens|Bronx|Manhattan|Staten Island)\b/i.test(line)) || "";
      const url = profileUrl(cleaned);
      const site = cleaned.match(/https?:\/\/(?![^/]*linkedin\.com)[^\s)]+/i)?.[0] || "";
      const notes = lines.slice(titleAndCompany ? 2 : 1).filter((line) =>
        !/^LinkedIn$|^\+\d+$|^start here$/i.test(line) && !line.startsWith("[image]"),
      ).join(" ").replace(/\s+/g, " ").slice(0, 1500);
      if (!name || /^https?:\/\//i.test(name) || name.length > 120) continue;
      rows.push({ name, jobTitle: roleMatch?.[1]?.trim() || "", company: roleMatch?.[2]?.trim().replace(/\.$/, "") || "", location: locationLine.split("·")[0].trim(), notes, linkedinUrl: url, website: site ? normalizeUrl(site) : "", email: "" });
    }
  }
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = (row.linkedinUrl || `${row.name}|${row.company}`).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
}

function importedRowValue(
  row: Record<string, string>,
  aliases: string[],
) {
  const aliasSet = new Set(
    aliases.map(normalizeImportHeader),
  );

  for (const [key, value] of Object.entries(row)) {
    if (
      aliasSet.has(normalizeImportHeader(key)) &&
      String(value || "").trim()
    ) {
      return String(value).trim();
    }
  }

  return "";
}

function importedLeadId(seed: string) {
  let hash = 2166136261;

  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return `imported_${(hash >>> 0).toString(16)}`;
}

function escapeCsvValue(value: unknown) {
  const text = String(value ?? "");

  if (
    text.includes(",") ||
    text.includes('"') ||
    text.includes("\n")
  ) {
    return `"${text.replace(/"/g, '""')}"`;
  }

  return text;
}

function downloadCsv(
  filename: string,
  rows: Record<string, unknown>[],
) {
  if (!rows.length) return;

  const headers = Array.from(
    rows.reduce((keys, row) => {
      Object.keys(row).forEach((key) =>
        keys.add(key),
      );
      return keys;
    }, new Set<string>()),
  );

  const content = [
    headers.map(escapeCsvValue).join(","),
    ...rows.map((row) =>
      headers
        .map((header) =>
          escapeCsvValue(row[header]),
        )
        .join(","),
    ),
  ].join("\n");

  const blob = new Blob(
    [content],
    {
      type: "text/csv;charset=utf-8",
    },
  );

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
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

function normalizeXUsername(value: string) {
  return String(value || "")
    .trim()
    .replace(/^@+/, "")
    .replace(/^https?:\/\/(?:www\.)?(?:x|twitter)\.com\//i, "")
    .split(/[/?#]/)[0]
    .trim();
}

function getXAvatarFallback(username: string) {
  const normalized = normalizeXUsername(username);

  if (!normalized) return "";

  return `https://unavatar.io/x/${encodeURIComponent(normalized)}?fallback=false`;
}

function normalizeXUrl(value: string) {
  const cleaned = String(value || "").trim();

  if (!cleaned) return "";

  if (/^https?:\/\//i.test(cleaned)) {
    return cleaned.replace(/^http:\/\//i, "https://");
  }

  if (/^(?:www\.)?(?:x|twitter)\.com\//i.test(cleaned)) {
    return `https://${cleaned.replace(/^www\./i, "")}`;
  }

  if (cleaned.startsWith("@")) {
    return `https://x.com/${encodeURIComponent(normalizeXUsername(cleaned))}`;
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


function linkedInPublicIdentifierFromUrl(value?: string) {
  const cleaned = String(value || "").trim();
  if (!cleaned) return "";

  const match = cleaned.match(/linkedin\.com\/in\/([^/?#]+)/i);
  return match ? decodeURIComponent(match[1]).trim() : "";
}

function getLinkedInAvatarFallback(lead: RedditLead) {
  const identifier =
    readString(lead.linkedinPublicIdentifier) ||
    linkedInPublicIdentifierFromUrl(
      lead.linkedinProfileUrl || lead.profileUrl,
    );

  if (!identifier) return "";

  return `https://unavatar.io/linkedin/user:${encodeURIComponent(identifier)}?fallback=false`;
}

function leadInitials(lead: RedditLead) {
  const value =
    readString(lead.displayName) ||
    readString(lead.username) ||
    "LinkedIn";

  return (
    value
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "LI"
  );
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

  // An unsent request belongs in the Send request list. A rate-limit
  // result does not mean the connection request was sent.
  if (outreachStatus === "rate_limited") {
    return data.linkedinRequestQueued === true ? "Queued" : "Not sent";
  }
  // Network errors have UNKNOWN delivery; sending again may duplicate an invite.
  if (outreachStatus === "send_unknown") return "Check status";

  // New people stay on hold until the customer approves their batch.
  const approvalStatus = readString(data.approvalStatus).toLowerCase();
  if (approvalStatus === "pending" && !outreachStatus.includes("sent") && !outreachStatus.includes("request")) {
    return "Waiting for approval";
  }

  // LinkedIn leads in the list are SDR-approved for outreach. Old review
  // labels do not hide or block the Send request action.
  if (readString(data.platform || data.source).toLowerCase() !== "linkedin" &&
      (outreachStatus === "needs_review" || readString(data.qualificationStatus).toLowerCase() === "needs_review")) {
    return "Needs review";
  }

  if (
    outreachStatus === "already_contacted" ||
    outreachStatus === "skipped_already_contacted"
  ) {
    // Legacy 422 cannot_resend_yet responses were incorrectly saved as
    // already_contacted. Only display contacted when independent history
    // confirms outreach. Otherwise hold the lead for a status audit; do not
    // automatically requeue an ambiguous invitation.
    const hasContactEvidence = Boolean(
      data.priorContacted === true || data.linkedinInviteSentAt ||
      data.outreachSentAt || data.everContactedAt ||
      data.lastOutgoingMessageAt || data.unipileChatId ||
      data.unipileMessageId || data.linkedinConversationId
    );
    return hasContactEvidence ? "Already contacted" : "Check status";
  }

  if (
    outreachStatus === "already_pending" ||
    outreachStatus === "connection_pending"
  ) {
    return "Request sent";
  }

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

  /*
   * LinkedIn outreach often starts with a connection request rather than a DM.
   * Treat any persisted "request sent/requested/connection requested" state as
   * real outbound activity instead of falling through to "Not sent".
   */
  if (
    outreachStatus.includes("request") &&
    (
      outreachStatus.includes("sent") ||
      outreachStatus.includes("requested") ||
      outreachStatus.includes("pending")
    )
  ) {
    return "Request sent";
  }

  if (
    outreachStatus === "sent" ||
    outreachStatus === "message_sent" ||
    outreachStatus === "dm_sent"
  ) {
    return "Sent";
  }

  if (
    outreachStatus === "sending" ||
    outreachStatus === "request_sending"
  ) {
    return "Sending";
  }

  if (outreachStatus === "excluded") {
    return "Excluded";
  }

  /*
   * Historical proof of an invitation/conversation outranks stale queue flags.
   * This also avoids proposing a duplicate request for a contacted lead.
   */
  if (data.linkedinInviteSentAt) return "Request sent";

  if (
    data.linkedinPreviouslyInvited === true ||
    data.linkedinDoNotResend === true ||
    Boolean(data.outreachSentAt) ||
    Boolean(data.everContactedAt) ||
    Boolean(data.lastOutgoingMessageAt) ||
    Boolean(readString(data.unipileChatId)) ||
    Boolean(readString(data.unipileMessageId)) ||
    Boolean(readString(data.linkedinConversationId))
  ) {
    return "Already contacted";
  }

  // A previously failed lead explicitly added back to the queue is now queued,
  // not still 'Failed' while it is waiting for its next turn.
  if (
    (data.linkedinRequestQueued === true &&
      readString(data.platform || data.source).toLowerCase() === "linkedin") ||
    (data.redditDmQueued === true &&
      (outreachStatus === "" || outreachStatus === "not_started"))
  ) {
    return "Queued";
  }

  if (
    outreachStatus === "failed" ||
    outreachStatus === "send_blocked" ||
    outreachStatus === "connection_request_failed" ||
    outreachStatus === "missing_linkedin_provider_id"
  ) {
    // No confirmed LinkedIn invitation: show the normal unsent state and
    // offer Send request again. Other platforms keep their failure label.
    return readString(data.platform || data.source).toLowerCase() === "linkedin"
      ? "Not sent"
      : "Failed";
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
          readString(data.type) ||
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

// Read details already present in the cached Unipile search result.
// LinkedIn Classic search usually returns a headline, name and location,
// NOT the full profile. This never requests a profile or spends credits.
function cachedUnipileDetails(data: DocumentData) {
  if (readString(data.sourcingProvider) !== "unipile_raw") return null;
  let raw: Record<string, unknown> = {};
  const json = readString(data.rawProviderJson);
  if (json) {
    try {
      const parsed: unknown = JSON.parse(json);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) raw = parsed as Record<string, unknown>;
    } catch { /* Older records may have truncated JSON. Existing fields still work. */ }
  }
  const obj = (value: unknown): Record<string, unknown> =>
    value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const str = (...values: unknown[]) => values.map(readString).find(Boolean) || "";
  const companyText = (value: unknown): string =>
    typeof value === "string" ? readString(value) : str(obj(value).name, obj(value).company_name);
  const headline = str(data.headline, raw.headline, raw.occupation, raw.title);
  const headlineRole = headline.match(/^(.{2,85}?)\s+(?:at|@)\s+(.{2,110})$/i);
  const currentPositions = Array.isArray(raw.current_positions) ? raw.current_positions : [];
  const rawExperience = Array.isArray(raw.work_experience) ? raw.work_experience : [];
  const positions = rawExperience.length ? rawExperience : currentPositions;
  const experience = positions.map((entry) => {
    const item = obj(entry);
    const company = companyText(item.company);
    return {
      position: str(item.position, item.role, item.job_title, item.title),
      company: str(company, item.company_name, item.companyName),
      location: str(item.location),
    };
  }).filter((item) => item.position || item.company).slice(0, 12);
  const firstPosition = experience[0] || { position: "", company: "", location: "" };
  const companyObject = obj(raw.current_company);
  const company = str(
    data.companyName, firstPosition.company, companyText(raw.current_company),
    companyText(raw.company), raw.company_name, companyObject.name,
    headlineRole?.[2],
  );
  const savedTitle = str(data.jobTitle);
  // Earlier import used the entire headline as jobTitle when Unipile had no role field.
  // An explicit 'Role at Company' phrase gives us a cleaner role without guessing.
  const jobTitle = str(
    firstPosition.position, raw.job_title,
    savedTitle && savedTitle !== headline ? savedTitle : "",
    headlineRole?.[1], savedTitle,
  );
  if (!experience.length && jobTitle && company) experience.push({ position: jobTitle, company, location: "" });
  const rawSchools = Array.isArray(raw.education) ? raw.education : Array.isArray(raw.educations) ? raw.educations : [];
  const education = rawSchools.map((entry) => {
    const item = obj(entry);
    return {
      school: str(item.school, item.schoolName, item.school_name, obj(item.school).name),
      degree: str(item.degree, item.degreeName, item.degree_name),
      field: str(item.field, item.fieldOfStudy, item.field_of_study),
    };
  }).filter((item) => item.school || item.degree || item.field).slice(0, 8);
  return {
    headline,
    company,
    jobTitle,
    about: str(data.about, data.summary, raw.about, raw.summary, raw.description, raw.biography),
    experience,
    education,
    networkDistance: str(data.networkDistance, raw.network_distance),
  };
}

function mapRedditLeadDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): RedditLead {
  const data = snapshot.data();
  const unipileDetails = cachedUnipileDetails(data);

  const platform = (
    readString(data.platform) ||
    readString(data.source) ||
    "reddit"
  ).toLowerCase();

  const isLinkedIn = platform === "linkedin";
  const isX = platform === "x";
  const isImported =
    platform === "imported" ||
    data.imported === true;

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

  // Prefer a genuine name when an earlier imported displayName was redacted.
  const visibleLinkedInName = isLinkedIn
    ? [
        rawDisplayName,
        readString(data.fullName),
        readString(data.name),
        [readString(data.firstName), readString(data.lastName)].filter(Boolean).join(" "),
      ].find(isUsableLinkedInLeadName) || rawDisplayName
    : rawDisplayName;

  const username = isLinkedIn
    ? visibleLinkedInName || "LinkedIn prospect"
    : isImported
      ? rawDisplayName ||
        readString(data.facilityName) ||
        readString(data.companyName) ||
        readString(data.emailAddress) ||
        "Imported prospect"
      : isX
        ? normalizeXUsername(
            readString(data.xUsername) ||
              readString(data.twitterUsername) ||
              readString(data.username) ||
              rawDisplayName ||
              "Unknown X user",
          )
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
    (isLinkedIn ? readString(data.profileUrl) : "");

  const xProfileUrl = normalizeXUrl(
    readString(data.xProfileUrl) ||
      readString(data.twitterProfileUrl) ||
      readString(data.authorProfileUrl) ||
      (isX ? readString(data.profileUrl) : ""),
  );

  const redditProfileUrl = normalizeRedditUrl(
    readString(data.profileUrl) ||
      readString(data.redditProfileUrl) ||
      readString(data.authorProfileUrl),
  );

  return {
    id: snapshot.id,
    username,
    displayName:
      visibleLinkedInName ||
      username,
    avatarUrl:
      normalizeAvatarUrl(
        readString(data.avatarUrl) ||
          readString(data.authorAvatarUrl) ||
          readString(data.publicPictureUrl) ||
          readString(data.public_picture_url) ||
          readString(data.profilePictureUrl),
      ) ||
      extractStoredAvatarUrl(data) ||
      (isX
        ? getXAvatarFallback(username)
        : undefined),
    profileUrl:
      isLinkedIn
        ? linkedinProfileUrl || undefined
        : isImported
          ? readString(data.website) || undefined
          : isX
            ? xProfileUrl ||
              (username
                ? `https://x.com/${encodeURIComponent(username)}`
                : undefined)
            : redditProfileUrl ||
              (username
                ? `https://www.reddit.com/user/${encodeURIComponent(username)}`
                : undefined),
    platform,
    sourcingProvider: readString(data.sourcingProvider) || undefined,
    headline:
      readString(data.headline) ||
      unipileDetails?.headline ||
      readString(data.occupation) ||
      readString(data.title) ||
      undefined,
    location:
      readString(data.location) ||
      undefined,
    linkedinId:
      readString(data.linkedinId) ||
      undefined,
    linkedinProfileUrl:
      linkedinProfileUrl ||
      undefined,
    linkedinPublicIdentifier:
      readString(data.linkedinPublicIdentifier) ||
      undefined,
    firstName:
      readString(data.firstName) ||
      undefined,
    lastName:
      readString(data.lastName) ||
      undefined,
    summary:
      readString(data.summary) ||
      readString(data.about) ||
      unipileDetails?.about ||
      undefined,
    about:
      readString(data.about) ||
      readString(data.summary) ||
      unipileDetails?.about ||
      undefined,
    jobTitle:
      readString(data.jobTitle) ||
      unipileDetails?.jobTitle ||
      undefined,
    companyName:
      readString(data.companyName) ||
      unipileDetails?.company ||
      undefined,
    companyId:
      readString(data.companyId) ||
      undefined,
    companyIndustry: readString(data.companyIndustry) || undefined,
    companyLocation: readString(data.companyLocation) || undefined,
    companyLinkedInUrl: readString(data.companyLinkedInUrl) || undefined,
    companySize: readString(data.companySize) || undefined,
    companyLogoUrl:
      normalizeAvatarUrl(readString(data.companyLogoUrl)) ||
      undefined,
    followerCount:
      readNumber(data.followerCount) ||
      undefined,
    connectionsCount:
      readNumber(data.connectionsCount) ||
      undefined,
    isOpenProfile:
      typeof data.isOpenProfile === "boolean"
        ? data.isOpenProfile
        : undefined,
    isPremium:
      typeof data.isPremium === "boolean"
        ? data.isPremium
        : undefined,
    networkDistance:
      readString(data.networkDistance) ||
      unipileDetails?.networkDistance ||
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
      Array.isArray(data.workExperience) && data.workExperience.length
        ? (data.workExperience as Array<Record<string, unknown>>)
        : unipileDetails?.experience,
    education:
      Array.isArray(data.education) && data.education.length
        ? (data.education as Array<Record<string, unknown>>)
        : unipileDetails?.education,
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
    linkedinConnectionNoteMode:
      readString(data.linkedinConnectionNoteMode) === "with_note" ? "with_note" :
      readString(data.linkedinConnectionNoteMode) === "without_note" ? "without_note" : undefined,
    linkedinConnectionNoteSent: readString(data.linkedinConnectionNoteSent) || undefined,
    linkedinConnectionRequestNote: readString(data.linkedinConnectionRequestNote) || undefined,
    linkedinInviteSentAtMs: toMillis(data.linkedinInviteSentAt),
    linkedinRequestQueued: data.linkedinRequestQueued === true,
    linkedinRequestError: readString(data.linkedinRequestError) || undefined,
    // An outreach hold is NOT a list exclusion. Search results must remain visible.
    // Preserve explicit/manual exclusions while showing people awaiting human review.
    excluded:
      data.excluded === true ||
      readString(data.outreachStatus).toLowerCase() === "excluded",
    reviewRequired:
      readString(data.qualificationStatus).toLowerCase() === "needs_review" ||
      readString(data.outreachStatus).toLowerCase() === "needs_review" ||
      readString(data.outreachStatus).toLowerCase() === "needs_manual_approval" ||
      data.needsVerification === true,
    qualificationReason: readString(data.aiQualificationReason) || undefined,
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
      readString(data.matchedBuyingSignal) ||
      undefined,
    sourceText:
      bestEvidence?.text ||
      readString(data.sourceText) ||
      readString(data.sourcePostText) ||
      undefined,
    sourceTitle:
      bestEvidence?.title ||
      readString(data.sourceTitle) ||
      readString(data.headline) ||
      undefined,
    sourceUrl:
      bestEvidence?.url ||
      (isLinkedIn
        ? linkedinProfileUrl || undefined
        : isX
          ? normalizeXUrl(
              readString(data.sourcePostUrl) ||
                readString(data.sourceUrl) ||
                readString(data.postUrl) ||
                readString(data.url),
            ) || undefined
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
    outreachMessageEditedManually: data.outreachMessageEditedManually === true,
    sourceLeadId:
      readString(data.sourceLeadId) ||
      snapshot.id,
    imported: data.imported === true,
    importedSource: readString(data.importedSource) || undefined,
    importListName: readString(data.importListName) || undefined,
    priorContacted: typeof data.priorContacted === "boolean" ? data.priorContacted : undefined,
    facilityName: readString(data.facilityName) || undefined,
    address: readString(data.address) || undefined,
    emailAddress: readString(data.emailAddress) || undefined,
    website: readString(data.website) || undefined,
    phoneNumber: readString(data.phoneNumber) || undefined,
    importedData: data.importedData && typeof data.importedData === "object" ? (data.importedData as Record<string, string>) : undefined,
    keyPeople: Array.isArray(data.keyPeople) ? (data.keyPeople as LinkedInKeyPerson[]) : undefined,
    keyPeopleCount: readNumber(data.keyPeopleCount) || undefined,
    keyPeopleEnrichmentStatus: readString(data.keyPeopleEnrichmentStatus) || undefined,
    keyPeopleEnrichedAtMs: toMillis(data.keyPeopleEnrichedAt),
    keyPersonForLeadId: readString(data.keyPersonForLeadId) || undefined,
    sourceFacilityName: readString(data.sourceFacilityName) || undefined,
    enrichmentType: readString(data.enrichmentType) || undefined,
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

// Unipile may mask names of people outside the connected account's network.
// A redacted identity is not an outreach lead, even if a LinkedIn ID exists.
// Match the LinkedInLeadSafety placeholder rules without modifying Firestore.
function isUsableLinkedInLeadName(value: string): boolean {
  const name = value.trim().replace(/\s+/g, " ").replace(/[.,;:!·\s]+$/g, "");
  if (name.length < 3 || !/[\p{L}]{2,}/u.test(name)) return false;
  return !/^(?:linked\s*in[ -]?(?:member|mitglied|membre|prospect|user|profile)|private (?:member|profile)|unknown(?: user| member| person)?|anonymous(?: user| member)?|member|user|n\/?a|not available|profile unavailable|restricted profile)(?:\s*[·|([{:–—-].*)?$/i.test(name);
}

function isUnusableUnsentLinkedInLead(lead: RedditLead): boolean {
  if ((lead.platform || "").toLowerCase() !== "linkedin") return false;
  const names = [
    lead.displayName || "", lead.username || "",
    [lead.firstName, lead.lastName].filter(Boolean).join(" "),
  ];
  if (names.some(isUsableLinkedInLeadName)) return false;

  // Preserve records with an actual outreach history, even if LinkedIn later
  // redacts their names. Only hide people who have never been contacted.
  const status = (lead.outreachStatus || "").toLowerCase();
  const alreadyContacted = [
    "already_contacted", "skipped_already_contacted", "already_pending",
    "connection_requested", "connection_request_sent", "invite_sent",
    "invitation_sent", "connection_pending", "requested", "request_sent",
    "sent", "message_sent", "dm_sent", "replied", "interested",
    "qualified", "meeting", "booked", "send_unknown",
  ].includes(status);
  return !alreadyContacted && !lead.priorContacted &&
    !((lead.linkedinInviteSentAtMs ?? 0) > 0) && !(lead.outreachSentAtMs > 0) &&
    !(lead.messageCount > 0);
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

  if (normalized === "needs review" || normalized === "needs_review") return "Needs review";
  if (normalized === "qualified") return "Interested";
  if (normalized === "meeting") return "Meeting";
  if (normalized === "replied") return "Replied";
  if (
    normalized === "request sent" ||
    normalized === "request_sent" ||
    normalized === "connection requested" ||
    normalized === "connection_requested" ||
    normalized === "requested"
  ) {
    return "Request sent";
  }
  if (normalized === "sent") return "Sent";
  if (normalized === "sending") return "Sending";
  if (normalized === "paused") return "Paused";
  if (normalized === "check status") return "Check status";
  if (normalized === "queued") return "Queued";
  if (
    normalized === "already contacted" ||
    normalized === "already_contacted" ||
    normalized === "skipped_already_contacted"
  ) {
    return "Already contacted";
  }
  if (normalized === "excluded") return "Excluded";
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
  if (
    normalized === "sent" ||
    normalized === "request sent" ||
    normalized === "request_sent" ||
    normalized === "connection requested" ||
    normalized === "connection_requested" ||
    normalized === "requested" ||
    normalized === "already contacted" ||
    normalized === "already_contacted"
  ) {
    return 3;
  }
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

const REDDIT_BRANDFETCH_ICON =
  "https://cdn.brandfetch.io/domain/reddit.com/fallback/lettermark/theme/dark/h/192/w/192/icon?c=1bfwsmEH20zzEfSNTed";

const LINKEDIN_BRANDFETCH_ICON =
  "https://cdn.brandfetch.io/domain/linkedin.com/fallback/lettermark/theme/dark/h/192/w/192/icon?c=1bfwsmEH20zzEfSNTed";

const X_BRANDFETCH_ICON =
  "https://cdn.brandfetch.io/domain/x.com/fallback/lettermark/theme/dark/h/192/w/192/icon?c=1bfwsmEH20zzEfSNTed";

function PlatformBrandLogo({
  src,
  alt,
  size = 15,
}: {
  src: string;
  alt: string;
  size?: number;
}) {
  return (
    <img
      src={src}
      alt={alt}
      aria-hidden="true"
      width={size}
      height={size}
      style={{
        width: size,
        height: size,
        objectFit: "contain",
        display: "block",
        borderRadius: 999,
        flexShrink: 0,
      }}
    />
  );
}

const RedditIcon = () => (
  <PlatformBrandLogo
    src={REDDIT_BRANDFETCH_ICON}
    alt="Reddit"
    size={15}
  />
);

const RedditListIcon = () => (
  <PlatformBrandLogo
    src={REDDIT_BRANDFETCH_ICON}
    alt="Reddit"
    size={15}
  />
);

const LinkedInIcon = () => (
  <PlatformBrandLogo
    src={LINKEDIN_BRANDFETCH_ICON}
    alt="LinkedIn"
    size={14}
  />
);

const XBrandIcon = () => (
  <PlatformBrandLogo
    src={X_BRANDFETCH_ICON}
    alt="X"
    size={14}
  />
);






function LeadAvatar({ lead }: { lead: RedditLead }) {
  const [primaryFailed, setPrimaryFailed] = useState(false);
  const [linkedInFallbackFailed, setLinkedInFallbackFailed] = useState(false);

  const isLinkedIn = lead.platform === "linkedin";
  const isX = lead.platform === "x";
  const isImported =
    lead.platform === "imported" ||
    lead.imported === true;

  const linkedInFallbackUrl =
    isLinkedIn ? getLinkedInAvatarFallback(lead) : "";

  useEffect(() => {
    setPrimaryFailed(false);
    setLinkedInFallbackFailed(false);
  }, [
    lead.avatarUrl,
    lead.linkedinPublicIdentifier,
    lead.linkedinProfileUrl,
    lead.profileUrl,
  ]);

  if (isLinkedIn) {
    const src =
      lead.avatarUrl && !primaryFailed
        ? lead.avatarUrl
        : linkedInFallbackUrl && !linkedInFallbackFailed
          ? linkedInFallbackUrl
          : "";

    if (!src) {
      return (
        <div
          className="linkedin-avatar-fallback"
          aria-label={lead.displayName || lead.username}
          title={lead.displayName || lead.username}
          style={{
            fontSize: 9,
            fontWeight: 650,
            color: "rgba(24,25,37,.55)",
          }}
        >
          {leadInitials(lead)}
        </div>
      );
    }

    return (
      <img
        className="lead-avatar"
        src={src}
        alt={lead.displayName || lead.username}
        title={lead.displayName || lead.username}
        referrerPolicy="no-referrer"
        loading="lazy"
        decoding="async"
        onError={() => {
          if (lead.avatarUrl && !primaryFailed) {
            setPrimaryFailed(true);
          } else {
            setLinkedInFallbackFailed(true);
          }
        }}
      />
    );
  }

  if ((isX || isImported) && (!lead.avatarUrl || primaryFailed)) {
    return (
      <div
        className="linkedin-avatar-fallback"
        aria-label={lead.displayName || lead.username}
        title={lead.displayName || lead.username}
        style={{
          fontSize: 9,
          fontWeight: 650,
          color: "rgba(24,25,37,.55)",
        }}
      >
        {leadInitials(lead)}
      </div>
    );
  }

  const src =
    lead.avatarUrl && !primaryFailed
      ? lead.avatarUrl
      : getRedditFallbackAvatar(lead.username || "reddit");

  return (
    <img
      className="lead-avatar"
      src={src}
      alt={
        isX || isImported
          ? lead.displayName || (isX ? `@${lead.username}` : lead.username)
          : `u/${lead.username}`
      }
      title={
        isX || isImported
          ? lead.displayName || (isX ? `@${lead.username}` : lead.username)
          : `u/${lead.username}`
      }
      referrerPolicy="no-referrer"
      loading="lazy"
      decoding="async"
      onError={() => setPrimaryFailed(true)}
    />
  );
}

/** Group the live outreach stages for the Serus-style status overview. */
function serusLeadBucket(lead: RedditLead): "not_sent" | "in_progress" | "contacted" | "needs_verification" {
  const stage = displayStage(lead.stage);
  // Historical 'already_contacted' statuses can be caused by a LinkedIn limit.
  // Until independently verified, they are neither sent nor actively queued.
  if (stage === "Check status") return "needs_verification";
  if (["Sent", "Replied", "Interested", "Meeting", "Already contacted"].includes(stage)) return "contacted";
  if (["Queued", "Sending", "Request sent", "Paused"].includes(stage)) return "in_progress";
  return "not_sent";
}

function VlUpDown() {
  return (
    <svg width="16" height="16" fill="none" viewBox="0 0 16 16" style={{ marginLeft: -2, flexShrink: 0 }} aria-hidden="true">
      <path d="M4 9.5L8 13.5L12 9.5" stroke="#999" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M4 6.5L8 2.5L12 6.5" stroke="#999" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function LeadRow({
  lead,
  onOpen,
  onExclude,
  onSendRequest,
  excluding,
  requesting,
  showActions = true,
  onCustomerRemove,
  automaticOutreach = false,
}: {
  lead: RedditLead;
  onOpen: (lead: RedditLead) => void;
  onExclude: (lead: RedditLead) => void;
  onSendRequest: (lead: RedditLead) => void;
  excluding: boolean;
  requesting: boolean;
  showActions?: boolean;
  // Customer view: the X excludes a person at any stage. Sent requests cannot be recalled, but further automated outreach is blocked.
  onCustomerRemove?: (lead: RedditLead) => void;
  automaticOutreach?: boolean;
}) {
  const isLinkedIn = lead.platform === "linkedin";
  const isX = lead.platform === "x";
  const isImported =
    lead.platform === "imported" ||
    lead.imported === true;

  const leadLabel =
    isLinkedIn || isImported
      ? lead.displayName || lead.username
      : isX
        ? lead.displayName || `@${lead.username}`
        : `u/${lead.username}`;

  const normalizedOutreachStatus =
    readString(lead.outreachStatus).toLowerCase();

  // Previous pending review markers are not an approval requirement when
  // this workspace explicitly chose automatic outreach.
  const displayedStage = automaticOutreach && lead.stage === "Waiting for approval"
    ? (lead.linkedinRequestQueued ? "Queued" : "Not sent")
    : displayStage(lead.stage);

  const requestAlreadySent =
    [
      "connection_requested",
      "connection_request_sent",
      "invite_sent",
      "invitation_sent",
      "connection_pending",
      "requested",
      "request_sent",
      "already_pending",
    ].includes(normalizedOutreachStatus) ||
    displayedStage === "Request sent";

  const alreadyContacted =
    [
      "already_contacted",
      "skipped_already_contacted",
      "sent",
      "message_sent",
      "dm_sent",
      "replied",
      "interested",
      "qualified",
      "meeting",
      "booked",
    ].includes(normalizedOutreachStatus) ||
    [
      "Already contacted",
      "Sent",
      "Replied",
      "Interested",
      "Meeting",
    ].includes(displayedStage);

  const requestUnavailable =
    requestAlreadySent ||
    alreadyContacted ||
    lead.excluded ||
    lead.reviewRequired === true ||
    displayedStage === "Queued" ||
    displayedStage === "Sending" ||
    displayedStage === "Check status";

  // Customer-facing UI stays simple. The underlying status is retained for safety.
  const listStatus = displayedStage === "Check status" ? "On hold"
    : isLinkedIn ? displayedStage : lead.reviewRequired ? "Needs review" : displayedStage;
  const statusTone = ["Replied", "Interested", "Meeting"].includes(listStatus)
    ? "positive"
    : listStatus === "Failed"
      ? "critical"
      : ["Request sent", "Sent", "Already contacted", "Sending"].includes(listStatus)
        ? "active"
        : "neutral";
  const pipelineBucket = serusLeadBucket(lead);
  // The small badge describes the current outreach phase, not how recently we found the person.
  // The right column keeps the more specific persisted event (Queued, Request sent, Sent, etc.).
  // Legacy reviewRequired can remain set after a LinkedIn invitation was sent.
  // Show the real outreach phase first; only unsent leads can need review.
  const phaseLabel = ["Failed", "On hold"].includes(listStatus)
    ? listStatus
    : pipelineBucket === "contacted"
      ? "Contacted"
      : pipelineBucket === "in_progress"
        ? "In progress"
        : lead.reviewRequired
          ? "Needs review"
          : "Not sent";
  const phaseTone = phaseLabel === "Failed"
    ? "critical"
    : phaseLabel === "Contacted"
      ? "positive"
      : phaseLabel === "In progress"
        ? "active"
        : phaseLabel === "Needs review"
          ? "warning"
          : "neutral";
  const leadDate = lead.foundAtMs
    ? new Date(lead.foundAtMs).toLocaleDateString("en-US", { day: "numeric", month: "short" })
    : "—";
  // "2h ago" next to the date: when this lead came into the list.
  const leadAgo = (() => {
    if (!lead.foundAtMs) return "";
    const diff = Math.max(0, Date.now() - lead.foundAtMs);
    const min = Math.floor(diff / 60_000);
    if (min < 1) return "just now";
    if (min < 60) return `${min}m ago`;
    const h = Math.floor(min / 60);
    if (h < 24) return `${h}h ago`;
    const d = Math.floor(h / 24);
    if (d < 30) return `${d}d ago`;
    const mo = Math.floor(d / 30);
    return mo < 12 ? `${mo}mo ago` : `${Math.floor(mo / 12)}y ago`;
  })();

  const channelDomain = isLinkedIn ? "linkedin.com" : isX ? "x.com" : isImported ? "" : "reddit.com";
  const channelLabel = isLinkedIn ? "LinkedIn" : isX ? "X" : isImported ? "Imported" : "Reddit";
  const shortAgo = leadAgo.replace(" ago", "");

  return (
    <div
      className="lead-row vl-row"
      role="button"
      tabIndex={0}
      onClick={() => onOpen(lead)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen(lead);
        }
      }}
      aria-label={`Open lead details for ${leadLabel}`}
    >
      <span className="vl-c1">
        <span className="vl-avatar"><LeadAvatar lead={lead} /></span>
        <span className="vl-name" title={leadLabel}>{leadLabel}</span>
      </span>
      <span className="vl-cTitle" title={readString(lead.headline)}>{readString(lead.headline) || "–"}</span>
      <span className="vl-cCompany" title={readString(lead.companyName)}>{readString(lead.companyName) || "–"}</span>
      <span className="vl-cLoc" title={readString(lead.location) || readString(lead.companyLocation)}>{readString(lead.location) || readString(lead.companyLocation) || "–"}</span>
      <span className="vl-c2">
        <span className="vl-chip">
          {channelDomain
            ? <img src={`https://cdn.brandfetch.io/domain/${channelDomain}/fallback/lettermark/theme/dark/h/64/w/64/icon?c=1bfwsmEH20zzEfSNTed`} alt="" width={13} height={13} className="vl-chipLogo" />
            : <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4" /></svg>}
          {channelLabel}
        </span>
      </span>
      <span className="vl-c3" title={`Current outreach status: ${listStatus} (${phaseLabel})`}><span className={`vl-tag is-${statusTone}`}>{listStatus}</span></span>
      <span className="vl-c4">
        <span className="vl-time" title={lead.foundAtMs ? new Date(lead.foundAtMs).toLocaleString() : undefined}>{shortAgo || leadDate}</span>
        <span className="vl-actions">
          {showActions && isLinkedIn && !requestUnavailable ? (
            <button type="button" className="vl-rowBtn" disabled={requesting || excluding}
              onClick={(event) => { event.stopPropagation(); onSendRequest(lead); }}
              onKeyDown={(event) => event.stopPropagation()}
              aria-label={`Send LinkedIn request to ${leadLabel}`}>
              {requesting ? "Sending…" : "Send request"}
            </button>
          ) : null}
          {showActions ? (
            <button type="button" className="vl-rowX" disabled={excluding}
              onClick={(event) => { event.stopPropagation(); onExclude(lead); }}
              onKeyDown={(event) => event.stopPropagation()}
              aria-label={`Exclude ${leadLabel} from outreach`} title="Exclude from outreach">
              <X size={13} strokeWidth={1.8} />
            </button>
          ) : onCustomerRemove ? (
            <button type="button" className="vl-rowX" disabled={excluding}
              onClick={(event) => { event.stopPropagation(); onCustomerRemove(lead); }}
              onKeyDown={(event) => event.stopPropagation()}
              aria-label={`Don't contact ${leadLabel}`} title="Don't contact this person">
              <X size={13} strokeWidth={1.8} />
            </button>
          ) : null}
        </span>
      </span>
    </div>
  );
}

function LeadSection({
  title,
  leads,
  onOpen,
  onExclude,
  onSendRequest,
  excludingLeadId,
  requestingLeadId,
  showActions = true,
  onCustomerRemove,
  automaticOutreach = false,
}: {
  title: string;
  leads: RedditLead[];
  onOpen: (lead: RedditLead) => void;
  onExclude: (lead: RedditLead) => void;
  onSendRequest: (lead: RedditLead) => void;
  excludingLeadId: string;
  requestingLeadId: string;
  showActions?: boolean;
  onCustomerRemove?: (lead: RedditLead) => void;
  automaticOutreach?: boolean;
}) {
  if (!leads.length) return null;

  return (
    <section className="list-section">
      <div className="section-header">
        <div className="section-header-inner">{title}<span className="vl-groupCount">{leads.length.toLocaleString()}</span></div>
      </div>

      {leads.map((lead) => (
        <LeadRow
          key={lead.id}
          lead={lead}
          onOpen={onOpen}
          onExclude={onExclude}
          onSendRequest={onSendRequest}
          excluding={excludingLeadId === lead.id}
          requesting={requestingLeadId === lead.id}
          showActions={showActions}
          onCustomerRemove={onCustomerRemove}
          automaticOutreach={automaticOutreach}
        />
      ))}
    </section>
  );
}


/** The Serus-style Autopilot area chart, driven by actual daily discovery totals.
 * Pointer interactions work on desktop and touch; arrow keys work when focused.
 * Nothing here changes the underlying lead documents or campaign state.
 */
function SerusInteractiveLeadChart({
  days,
}: {
  days: Array<{ dateMs: number; count: number }>;
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const gradientId = React.useId().replace(/:/g, "");
  const plotLeft = 0;
  const plotRight = 312;
  const plotTop = 24;
  const plotBottom = 124;
  const total = days.length ? days[days.length - 1].count : 0;
  const peak = Math.max(1, ...days.map((day) => day.count));
  const coordinates = days.map((day, index) => ({
    x: plotLeft + (index / Math.max(1, days.length - 1)) * (plotRight - plotLeft),
    y: plotBottom - (day.count / peak) * (plotBottom - plotTop),
  }));
  // Curved control points preserve horizontal plateaus without overshooting values.
  const curve = coordinates.map((point, index) => {
    if (index === 0) return `M ${point.x.toFixed(2)} ${point.y.toFixed(2)}`;
    const previous = coordinates[index - 1];
    const delta = point.x - previous.x;
    return `C ${(previous.x + delta * 0.43).toFixed(2)} ${previous.y.toFixed(2)} ${(point.x - delta * 0.43).toFixed(2)} ${point.y.toFixed(2)} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`;
  }).join(" ");
  const area = coordinates.length
    ? `${curve} L ${plotRight} ${plotBottom} L ${plotLeft} ${plotBottom} Z`
    : "";
  const latest = coordinates[coordinates.length - 1];
  const selected = activeIndex !== null && activeIndex < coordinates.length
    ? coordinates[activeIndex]
    : null;
  const selectedDay = activeIndex !== null && activeIndex < days.length
    ? days[activeIndex]
    : null;
  const dateLabel = (dateMs: number) => new Date(dateMs).toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric",
  });
  const updateFromPointer = (event: React.PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !days.length) return;
    const position = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    setActiveIndex(Math.min(days.length - 1, Math.round(position * (days.length - 1))));
  };
  const onKeyboard = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!days.length) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      setActiveIndex((current) => Math.max(0, Math.min(days.length - 1,
        (current ?? days.length - 1) + (event.key === "ArrowLeft" ? -1 : 1))));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(days.length - 1);
    } else if (event.key === "Escape") {
      setActiveIndex(null);
    }
  };

  return (
    <div
      className="serus-chart-interactive"
      role="group"
      tabIndex={0}
      aria-label={`Leads discovered over the last ${days.length} days. ${total} in total. Use left and right arrow keys to inspect each day.`}
      onKeyDown={onKeyboard}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setActiveIndex(null);
      }}
    >
      <svg
        className="serus-sparkline serus-chart-svg"
        width="320" height="128" viewBox="0 0 320 128"
        preserveAspectRatio="none"
        role="img"
        aria-label="Cumulative leads discovered by date. Move your pointer or drag to inspect data."
        onPointerMove={updateFromPointer}
        onPointerDown={(event) => {
          updateFromPointer(event);
          if (event.pointerType !== "mouse") event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerUp={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") setActiveIndex(null);
        }}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#a290e5" stopOpacity=".25" />
            <stop offset="100%" stopColor="#a290e5" stopOpacity="0" />
          </linearGradient>
        </defs>
        {latest ? <line x1={plotLeft} x2={plotRight} y1={latest.y} y2={latest.y}
          stroke="#b8a4f8" strokeWidth="1" strokeDasharray="4 5" opacity=".72" /> : null}
        {area ? <path d={area} fill={`url(#${gradientId})`} fillOpacity=".6" /> : null}
        {curve ? <path d={curve} fill="none" stroke="#8b7bd2" strokeWidth="2"
          strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" /> : null}
        {selected ? (
          <g aria-hidden="true">
            <line x1={selected.x} x2={selected.x} y1={latest ? latest.y : plotTop} y2={selected.y}
              stroke="#b8a4f8" strokeWidth="1" opacity=".85" vectorEffect="non-scaling-stroke" />
            <circle cx={selected.x} cy={selected.y} r="7" fill="#8b7bd2" fillOpacity=".14" />
            <circle cx={selected.x} cy={selected.y} r="4" fill="#8b7bd2" stroke="white" strokeWidth="2" />
          </g>
        ) : latest ? (
          <g aria-hidden="true">
            <circle className="serus-chart-end-pulse" cx={latest.x} cy={latest.y} r="7"
              fill="none" stroke="#8b7bd2" strokeWidth="1.5" opacity=".4" />
            <circle cx={latest.x} cy={latest.y} r="6" fill="#8b7bd2" fillOpacity=".1" />
            <circle cx={latest.x} cy={latest.y} r="4" fill="#8b7bd2" stroke="white" strokeWidth="2" />
          </g>
        ) : null}
      </svg>
      {selected && selectedDay ? (
        <div
          className="serus-chart-hover-value"
          style={{
            left: `${(Math.max(18, Math.min(302, selected.x)) / 320) * 100}%`,
            top: `${Math.max(42, selected.y - 12)}px`,
          }}
          role="status"
          aria-live="polite"
          aria-label={`${dateLabel(selectedDay.dateMs)}: ${selectedDay.count} leads found`}
          title={`${dateLabel(selectedDay.dateMs)}: ${selectedDay.count} leads found`}
        >
          {selectedDay.count}
        </div>
      ) : null}
    </div>
  );
}

type LeadMetricChartProps = {
  values: number[];
  labels: string[];
  seriesLabel: string;
};

function LeadMetricChart({
  values,
  labels,
  seriesLabel,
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
        No activity yet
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

type FindLeadsAutomaticallyResponse = {
  skipped?: boolean;
  reason?: string;
  resultCount?: number;
  existingLeadCountBeforeRun?: number;
  leads?: unknown[];
  aiCreditsBypassed?: boolean;
  creditsCharged?: number;
};




function leadDiscoveryErrorMessage(
  reason: string,
) {
  if (reason === "reddit_not_connected") {
    return "Reddit is not connected for this base.";
  }

  if (reason === "business_profile_missing") {
    return "This base is missing its Business Profile.";
  }

  if (reason === "no_search_signals") {
    return "Bantico could not create search signals for this base.";
  }

  if (reason === "workspace_not_found") {
    return "The customer workspace could not be found.";
  }

  if (reason === "lead_discovery_stopped") {
    return "Reddit lead discovery is switched off for this base. Turn it on in Integrations > Reddit (Discover leads).";
  }

  if (reason === "reddit_automation_disabled") {
    return "Reddit automation is disabled in Integrations for this base.";
  }

  if (reason === "reddit_account_missing") {
    return "No Reddit account is connected for this base.";
  }

  return `Reddit lead discovery was skipped${reason ? ` (${reason})` : ""}.`;
}

type SetLeadDiscoveryEnabledResponse = {
  success?: boolean;
  enabled?: boolean;
  state?: string;
  runNow?: boolean;
  internalAdmin?: boolean;
  runResult?: FindLeadsAutomaticallyResponse;
  error?: {
    message?: string;
    reason?: string;
    stage?: string;
  };
};

function isExpectedLeadDiscoveryStoppedMessage(
  value: unknown,
) {
  const message = String(value || "")
    .trim()
    .toLowerCase();

  return (
    message.includes(
      "lead discovery is stopped for this customer base",
    ) ||
    message.includes(
      "bantico lead discovery is stopped for this customer base",
    ) ||
    message.includes("acquisition_stopped") ||
    message.includes("stop_requested")
  );
}

function getLeadDiscoveryCallableErrorMessage(
  error: unknown,
) {
  if (
    error &&
    typeof error === "object"
  ) {
    const candidate =
      error as {
        message?: unknown;
        code?: unknown;
        details?: unknown;
      };

    const details =
      candidate.details &&
      typeof candidate.details ===
        "object"
        ? (candidate.details as {
            originalError?: unknown;
            reason?: unknown;
            stage?: unknown;
          })
        : {};

    const originalError =
      typeof details.originalError ===
      "string"
        ? details.originalError.trim()
        : "";

    if (originalError) {
      return originalError;
    }

    const reason =
      typeof details.reason ===
      "string"
        ? details.reason.trim()
        : "";

    if (reason) {
      return leadDiscoveryErrorMessage(
        reason,
      );
    }

    const message =
      typeof candidate.message ===
      "string"
        ? candidate.message.trim()
        : "";

    if (
      message &&
      message !== "INTERNAL" &&
      message !== "internal"
    ) {
      return message;
    }

    const code =
      typeof candidate.code ===
      "string"
        ? candidate.code.trim()
        : "";

    if (code) {
      const cleanCode =
        code.replace(
          /^functions\//,
          "",
        );

      if (
        cleanCode === "not-found"
      ) {
        return "setLeadDiscoveryEnabled is not deployed in europe-west1.";
      }

      return cleanCode;
    }
  }

  return "Lead discovery failed.";
}

async function setAdminLeadDiscoveryEnabled({
  organisationId,
  workspaceId,
  enabled,
  runNow = false,
}: {
  organisationId: string;
  workspaceId: string;
  enabled: boolean;
  runNow?: boolean;
}) {
  const currentUser =
    auth.currentUser;

  if (!currentUser) {
    throw new Error(
      "You are signed out.",
    );
  }

  const functions =
    getFunctions(
      auth.app,
      "europe-west1",
    );

  const setLeadDiscoveryEnabled =
    httpsCallable<
      {
        organisationId: string;
        workspaceId: string;
        enabled: boolean;
        runNow: boolean;
      },
      SetLeadDiscoveryEnabledResponse
    >(
      functions,
      "setLeadDiscoveryEnabled",
      {
        timeout: 330_000,
      },
    );

  try {
    const response =
      await setLeadDiscoveryEnabled({
        organisationId,
        workspaceId,
        enabled,
        runNow,
      });

    const data =
      response.data || {};

    if (
      data.success === false
    ) {
      const reason =
        String(
          data.error?.reason ||
            data.runResult?.reason ||
            "",
        );

      const message =
        String(
          data.error?.message ||
            "",
        ).trim();

      const stage =
        String(
          data.error?.stage ||
            "",
        ).trim();

      throw new Error(
        message ||
          (
            stage
              ? `Lead discovery failed during ${stage}: ${reason || "unknown_error"}.`
              : leadDiscoveryErrorMessage(
                  reason,
                )
          ),
      );
    }

    if (
      data.runResult?.skipped
    ) {
      throw new Error(
        leadDiscoveryErrorMessage(
          String(
            data.runResult.reason ||
              "",
          ),
        ),
      );
    }

    return data;
  } catch (error) {
    throw new Error(
      getLeadDiscoveryCallableErrorMessage(
        error,
      ),
    );
  }
}


type SendLinkedInConnectionRequestsResponse = {
  success?: boolean;
  requestedLeadCount?: number;
  sentCount?: number;
  alreadyPendingCount?: number;
  skippedCount?: number;
  failedCount?: number;
  stoppedByLimit?: boolean;
  message?: string;
  results?: Array<{
    leadId?: string;
    status?: string;
    error?: string;
  }>;
};

async function sendLinkedInConnectionRequestsFromProspects({
  organisationId,
  workspaceId,
  leadIds,
  requestNoteMode,
  requestNoteTemplate,
}: {
  organisationId: string;
  workspaceId: string;
  leadIds?: string[];
  requestNoteMode: LinkedInInviteMode;
  requestNoteTemplate: string;
}) {
  const currentUser = auth.currentUser;

  if (!currentUser) {
    throw new Error("You are signed out.");
  }

  const functions = getFunctions(
    auth.app,
    "europe-west3",
  );

  const sendLinkedInConnectionRequests =
    httpsCallable<
      {
        organisationId: string;
        workspaceId: string;
        leadIds?: string[];
        requestNoteMode: LinkedInInviteMode;
        requestNoteTemplate: string;
      },
      SendLinkedInConnectionRequestsResponse
    >(
      functions,
      "sendLinkedInConnectionRequests",
      {
        timeout: 330_000,
      },
    );

  const response =
    await sendLinkedInConnectionRequests({
      organisationId,
      workspaceId,
      ...(leadIds && leadIds.length > 0
        ? { leadIds }
        : {}),
      requestNoteMode,
      requestNoteTemplate,
    });

  return response.data || {};
}

type DiscoverLinkedInLeadsResponse = {
  success?: boolean;
  partial?: boolean;
  skipped?: boolean;
  resultCount?: number;
  newResultCount?: number;
  requestedNewResultCount?: number;
  existingLeadCountAtStart?: number;
  existingCandidatesSkipped?: number;
  totalLeadCountAfterRun?: number;
  rawResultCount?: number;
  broadLinkedInLeadCount?: number;
  importedOrganisationsEnriched?: number;
  keyPeopleFound?: number;
  stats?: Record<string, number | boolean | null | undefined>;
  diagnosis?: string | null;
};

async function setLinkedInAcquisitionEngine({
  organisationId,
  workspaceId,
  running,
}: {
  organisationId: string;
  workspaceId: string;
  running: boolean;
}) {
  const currentUser = auth.currentUser;

  if (!currentUser) {
    throw new Error("You are signed out.");
  }

  /*
   * Keep this control frontend-only.
   *
   * LinkedIn discovery already reads acquisitionControl.engineRunning from the
   * workspace document before it starts. Writing that state here avoids
   * depending on separate start/stop callable functions just to operate the
   * Run button.
   */
  const workspaceReference = getWorkspaceRef({
    organisationId,
    workspaceId,
  });

  if (running) {
    await updateDoc(workspaceReference, {
      "acquisitionControl.engineRunning": true,
      "acquisitionControl.stopRequested": false,
      "acquisitionControl.leadDiscovery": true,
      "acquisitionControl.startedAt": serverTimestamp(),
      "acquisitionControl.stoppedAt": null,
      "acquisitionControl.updatedAt": serverTimestamp(),
    });

    return {
      success: true,
      running: true,
    };
  }

  await updateDoc(workspaceReference, {
    "acquisitionControl.engineRunning": false,
    "acquisitionControl.stopRequested": true,
    "acquisitionControl.stoppedAt": serverTimestamp(),
    "acquisitionControl.updatedAt": serverTimestamp(),
  });

  return {
    success: true,
    running: false,
  };
}

async function runLinkedInLeadDiscovery({
  organisationId,
  workspaceId,
}: {
  organisationId: string;
  workspaceId: string;
}) {
  const currentUser = auth.currentUser;

  if (!currentUser) {
    throw new Error("You are signed out.");
  }

  const functions = getFunctions(
    auth.app,
    "europe-west3",
  );

  const discoverLinkedInLeads = httpsCallable<
    {
      organisationId: string;
      workspaceId: string;
      maxSearches?: number;
      maxResults?: number;
      enrichImportedOrganizations?: boolean;
      maxImportedOrganizations?: number;
      maxKeyPeoplePerOrganization?: number;
      importedLeadIds?: string[];
    },
    DiscoverLinkedInLeadsResponse
  >(
    functions,
    "discoverLinkedInLeads",
    {
      timeout: 310_000,
    },
  );

  // Manual discovery is independent from the outreach stop/resume switch.
  // The Unipile backend accepts explicit runs while sending is paused.

  const response = await discoverLinkedInLeads({
    organisationId,
    workspaceId,
    // Add up to 30 NEW qualified LinkedIn leads per click. The backend skips
    // people already stored in this workspace, so repeated runs grow the list
    // 30 -> 60 -> 90 instead of re-processing the same first 30.
    maxResults: 100,
    // Main Leads "Run" stays broad discovery only. CSV/TSV enrichment now
    // happens exclusively inside the Import modal so one click cannot spend
    // credits on two unrelated jobs.
    enrichImportedOrganizations: false,
    maxImportedOrganizations: 20,
    maxKeyPeoplePerOrganization: 3,
  });

  // The provider may save some leads before a later page errors. In that
  // case show the partial batch and diagnostics instead of hiding saved work.
  if (response.data?.success === false && response.data?.partial !== true) {
    throw new Error(response.data.diagnosis || "LinkedIn lead discovery failed.");
  }

  return response.data || {};
}

type DiscoverXLeadsResponse = {
  success?: boolean;
  source?: string;
  provider?: string;
  discoveryRunId?: string;
  resultCount?: number;
  newResultCount?: number;
  requestedNewResultCount?: number;
  existingLeadCountAtStart?: number;
  existingCandidatesSkipped?: number;
  raceDuplicatesSkipped?: number;
  totalLeadCountAfterRun?: number;
  rawResultCount?: number;
  qualifiedAuthorCount?: number;
  failedSearchCount?: number;
};

async function runXLeadDiscovery({
  organisationId,
  workspaceId,
}: {
  organisationId: string;
  workspaceId: string;
}) {
  const currentUser = auth.currentUser;

  if (!currentUser) {
    throw new Error("You are signed out.");
  }

  const functions = getFunctions(
    auth.app,
    "europe-west3",
  );

  const startXLeadDiscovery = httpsCallable<
    {
      organisationId: string;
      workspaceId: string;
    },
    {
      success?: boolean;
      running?: boolean;
    }
  >(
    functions,
    "startXLeadDiscovery",
    {
      timeout: 30_000,
    },
  );

  const discoverXLeads = httpsCallable<
    {
      organisationId: string;
      workspaceId: string;
      maxSearches?: number;
      maxResults?: number;
    },
    DiscoverXLeadsResponse
  >(
    functions,
    "discoverXLeads",
    {
      timeout: 310_000,
    },
  );

  await startXLeadDiscovery({
    organisationId,
    workspaceId,
  });

  const response = await discoverXLeads({
    organisationId,
    workspaceId,
    maxSearches: 16,
    maxResults: 30,
  });

  if (response.data?.success === false) {
    throw new Error("X lead discovery failed.");
  }

  return response.data || {};
}

async function loadWorkspaceLeadsNow(
  workspaceContext: BanticoWorkspaceContext,
) {
  const snapshot = await getDocs(
    collection(
      getWorkspaceRef(workspaceContext),
      "Leads",
    ),
  );

  return snapshot.docs
    .map(mapRedditLeadDocument)
    .filter(
      (lead) =>
        !isRedditSystemLead(lead) &&
        !lead.excluded &&
        !isUnusableUnsentLinkedInLead(lead),
    )
    .sort(
      (first, second) =>
        second.foundAtMs -
          first.foundAtMs ||
        second.matchScore -
          first.matchScore ||
        first.username.localeCompare(
          second.username,
        ),
    );
}


async function runLinkedInProfileUrlEnrichment({
  organisationId,
  workspaceId,
  profileUrls,
}: {
  organisationId: string;
  workspaceId: string;
  profileUrls: string[];
}) {
  const currentUser = auth.currentUser;

  if (!currentUser) {
    throw new Error("You are signed out.");
  }

  const functions = getFunctions(auth.app, "europe-west3");
  const enrichProfiles = httpsCallable<
    {
      organisationId: string;
      workspaceId: string;
      profileUrls: string[];
    },
    ImportLinkedInEnrichmentResponse
  >(
    functions,
    "enrichLinkedInProfileUrls",
    { timeout: 310_000 },
  );

  const response = await enrichProfiles({
    organisationId,
    workspaceId,
    profileUrls,
  });

  if (response.data?.success === false) {
    throw new Error("LinkedIn profile import lookup failed.");
  }

  return response.data || {};
}

async function runLinkedInImportEnrichment({
  organisationId,
  workspaceId,
  organisations,
  onProgress,
}: {
  organisationId: string;
  workspaceId: string;
  organisations: Array<{
    sourceRowIndex: number;
    organisationName: string;
    location?: string;
    website?: string;
  }>;
  onProgress?: (
    progress: ImportEnrichmentProgress,
  ) => void;
}) {
  const currentUser = auth.currentUser;

  if (!currentUser) {
    throw new Error("You are signed out.");
  }

  const functions = getFunctions(
    auth.app,
    "europe-west3",
  );

  const enrichLinkedInImport = httpsCallable<
    {
      organisationId: string;
      workspaceId: string;
      mode: "import_enrichment";
      importOrganizations: Array<{
        sourceRowIndex: number;
        organisationName: string;
        location?: string;
        website?: string;
      }>;
      maxKeyPeoplePerOrganization: number;
    },
    ImportLinkedInEnrichmentResponse
  >(
    functions,
    "discoverLinkedInLeads",
    {
      // A single facility can involve AI web research + multiple LinkedIn
      // verification calls. Give each small batch enough time without ever
      // making the entire 100-row file depend on one long request.
      timeout: 520_000,
    },
  );

  const merged: ImportLinkedInEnrichmentResponse = {
    success: true,
    source: "linkedin",
    mode: "import_enrichment",
    organisationsProcessed: 0,
    peopleFound: 0,
    organisationsWithoutMatch: 0,
    searchesRun: 0,
    profileLookups: 0,
    organisations: [],
    people: [],
    failedFacilities: 0,
    failedFacilityNames: [],
  };

  const progress: ImportEnrichmentProgress = {
    processed: 0,
    total: organisations.length,
    peopleFound: 0,
    failed: 0,
  };

  const emitProgress = () => {
    onProgress?.({ ...progress });
  };

  const mergeResult = (
    data: ImportLinkedInEnrichmentResponse,
    processedCount: number,
  ) => {
    merged.organisationsProcessed =
      (merged.organisationsProcessed || 0) +
      (data.organisationsProcessed || processedCount);
    merged.peopleFound =
      (merged.peopleFound || 0) +
      (data.peopleFound || 0);
    merged.organisationsWithoutMatch =
      (merged.organisationsWithoutMatch || 0) +
      (data.organisationsWithoutMatch || 0);
    merged.searchesRun =
      (merged.searchesRun || 0) +
      (data.searchesRun || 0);
    merged.profileLookups =
      (merged.profileLookups || 0) +
      (data.profileLookups || 0);
    merged.organisations?.push(
      ...(data.organisations || []),
    );
    merged.people?.push(
      ...(data.people || []),
    );

    progress.processed += processedCount;
    progress.peopleFound = merged.people?.length || 0;
    emitProgress();
  };

  const callBatch = async (
    batch: typeof organisations,
  ) => {
    const response = await enrichLinkedInImport({
      organisationId,
      workspaceId,
      mode: "import_enrichment",
      importOrganizations: batch,
      maxKeyPeoplePerOrganization: 3,
    });

    if (response.data?.success === false) {
      throw new Error(
        "LinkedIn import enrichment failed.",
      );
    }

    return response.data || {};
  };

  // Two facilities per backend request means a slow facility cannot hold up
  // 25-100 others. Run three small batches at once for reasonable throughput.
  const batchSize = 2;
  const concurrentBatches = 3;
  const batches: typeof organisations[] = [];

  for (
    let index = 0;
    index < organisations.length;
    index += batchSize
  ) {
    batches.push(
      organisations.slice(index, index + batchSize),
    );
  }

  emitProgress();

  for (
    let index = 0;
    index < batches.length;
    index += concurrentBatches
  ) {
    const wave = batches.slice(
      index,
      index + concurrentBatches,
    );

    const settled = await Promise.allSettled(
      wave.map((batch) => callBatch(batch)),
    );

    for (
      let resultIndex = 0;
      resultIndex < settled.length;
      resultIndex += 1
    ) {
      const result = settled[resultIndex];
      const batch = wave[resultIndex];

      if (result.status === "fulfilled") {
        mergeResult(result.value, batch.length);
        continue;
      }

      console.warn(
        "[Bantico Leads] Small enrichment batch failed; retrying facilities individually.",
        result.reason,
      );

      // Never throw away the entire 100-row run because one facility or one
      // provider request was slow. Retry each facility from the failed batch
      // on its own, then keep all successful partial results.
      for (const organisation of batch) {
        try {
          const singleResult = await callBatch([
            organisation,
          ]);
          mergeResult(singleResult, 1);
        } catch (singleError) {
          console.error(
            "[Bantico Leads] Facility enrichment failed:",
            organisation.organisationName,
            singleError,
          );

          merged.failedFacilities =
            (merged.failedFacilities || 0) + 1;
          merged.failedFacilityNames?.push(
            organisation.organisationName,
          );
          merged.organisationsWithoutMatch =
            (merged.organisationsWithoutMatch || 0) + 1;
          merged.organisations?.push({
            sourceRowIndex:
              organisation.sourceRowIndex,
            organisationName:
              organisation.organisationName,
            location:
              organisation.location || null,
            website:
              organisation.website || null,
            people: [],
          });

          progress.processed += 1;
          progress.failed += 1;
          emitProgress();
        }
      }
    }
  }

  return merged;
}

function isUnavailableLeadDiscoveryChannelError(
  message: string,
) {
  const normalized = String(message || "")
    .trim()
    .toLowerCase();

  if (!normalized) {
    return false;
  }

  return [
    "automation is disabled in integrations",
    "linkedin automation is disabled",
    "reddit automation is disabled",
    "linkedin is not connected",
    "linkedin account is not connected",
    "linkedin_not_connected",
    "reddit is not connected",
    "reddit account is not connected",
    "reddit_not_connected",
    "x is not connected",
    "x account is not connected",
    "twitter is not connected",
    "twitter account is not connected",
    "connect x in settings",
    "connect x",
    "integration is disabled",
    "integration not connected",
  ].some((candidate) =>
    normalized.includes(candidate),
  );
}


function CustomerLeadsPage() {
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

  // Plain-style welcome card explaining the page. Dismissed per browser.
  const pathname = usePathname() || "";
  const routePrefix = pathname.startsWith("/admin") ? "/admin" : "";
  const [introDismissed, setIntroDismissed] = useState(true);

  useEffect(() => {
    try {
      setIntroDismissed(
        window.localStorage.getItem("bantico:leads-intro-dismissed") === "true",
      );
    } catch {
      setIntroDismissed(false);
    }
  }, []);

  const dismissIntro = () => {
    setIntroDismissed(true);
    try {
      window.localStorage.setItem("bantico:leads-intro-dismissed", "true");
    } catch {
      // Still hidden for this visit.
    }
  };

  // Admin tools vs. what the customer sees. The page-level toggle was
  // removed to make room for the actual lead-management actions.
  const { showAdminTools } = useViewMode();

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
  const [serusSourceMenuOpen, setSerusSourceMenuOpen] = useState(false);
  const [leadSearchOpen, setLeadSearchOpen] = useState(false);
  const [stageFilter, setStageFilter] = useState("All stages");
  const [selectedLeadId, setSelectedLeadId] =
    useState<string | null>(null);
  const [campaignNames, setCampaignNames] =
    useState<Record<string, string>>({});
  // Live state of the running Reddit DM queue, for the autopilot countdown.
  const [redditQueueInfo, setRedditQueueInfo] = useState<{
    running: boolean;
    nextDmAtMs: number;
  }>({ running: false, nextDmAtMs: 0 });
  const [leadDiscoveryRunning, setLeadDiscoveryRunning] =
    useState(false);
  const [leadDiscoverySaving, setLeadDiscoverySaving] =
    useState(false);
  const [leadDiscoveryError, setLeadDiscoveryError] =
    useState("");
  const [leadDiscoveryNotice, setLeadDiscoveryNotice] =
    useState("");
  const [excludingLeadId, setExcludingLeadId] =
    useState("");
  const [excludeLeadError, setExcludeLeadError] =
    useState("");
  const [requestingLeadId, setRequestingLeadId] =
    useState("");
  const [sendingAllLinkedInRequests, setSendingAllLinkedInRequests] =
    useState(false);
  const [linkedinRequestError, setLinkedinRequestError] =
    useState("");
  const [linkedinRequestNotice, setLinkedinRequestNotice] =
    useState("");
  const [linkedInInviteMode, setLinkedInInviteMode] =
    useState<LinkedInInviteMode>("with_note");
  const [updatingInviteMode, setUpdatingInviteMode] = useState(false);
  // LinkedIn's monthly note allowance (written by the backend). While
  // suppressedUntilMs is in the future, requests go out without a note and the
  // customer's note is used again automatically afterwards.
  const [linkedInNoteAllowance, setLinkedInNoteAllowance] = useState<{
    month?: string; usedThisMonth?: number; budget?: number | null;
    suppressedUntilMs?: number; reason?: string | null;
  } | null>(null);
  const [linkedinInviteDropdownOpen, setLinkedinInviteDropdownOpen] = useState(false);
  const linkedinInviteDropdownRef = useRef<HTMLDivElement | null>(null);
  const [workspaceInviteTemplate, setWorkspaceInviteTemplate] = useState("");
  const [templateDraft, setTemplateDraft] = useState<string | null>(null);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateNotice, setTemplateNotice] = useState("");
  const [autoRequestQueueActive, setAutoRequestQueueActive] = useState(false);
  // Admin status box: customer approval batch + engine switch for this customer base.
  const [leadApprovalState, setLeadApprovalState] = useState<{
    mode: string;
    openBatchCount: number;
    emailedAtMs: number;
    remindedAtMs: number;
    emailError: string;
    lastApprovedAtMs: number;
  }>({ mode: "", openBatchCount: 0, emailedAtMs: 0, remindedAtMs: 0, emailError: "", lastApprovedAtMs: 0 });
  const [engineRunning, setEngineRunning] = useState(false);
  const [linkedInQueueHealthError, setLinkedInQueueHealthError] = useState("");
  // Bumped after Start/Stop so the queue status refreshes immediately instead
  // of showing the previous state for up to 60 seconds.
  const [queueHealthRefreshKey, setQueueHealthRefreshKey] = useState(0);
  const [diagnosticsExpanded, setDiagnosticsExpanded] = useState(false);
  const outreachControlsRef = useRef<HTMLDetailsElement | null>(null);
  const [linkedInQueueHealth, setLinkedInQueueHealth] = useState<{
    hasQueue?: boolean;
    pendingCount?: number;
    nextAtMs?: number;
    overdue?: boolean;
    pausedForLimit?: boolean;
    limitReason?: string;
    requestNoteMode?: LinkedInInviteMode | null;
    lastError?: string;
    lastWorkerCheckAtMs?: number;
    lastSuccessfulSentAtMs?: number;
    sentCount?: number;
    lastResultStatus?: string;
  } | null>(null);
  const displayedInviteTemplate = templateDraft === null
    ? (workspaceInviteTemplate || DEFAULT_LINKEDIN_INVITE_NOTE)
    : templateDraft;
  const templateDirty = templateDraft !== null && templateDraft.trim() !== workspaceInviteTemplate;

  // The same customer-level note applies to every lead unless an SDR has
  // explicitly saved an override on an individual lead.
  useEffect(() => {
    setWorkspaceInviteTemplate("");
    setTemplateDraft(null);
    setTemplateNotice("");
    setAutoRequestQueueActive(false);
    if (!workspaceContext?.organisationId || !workspaceContext?.workspaceId) return;
    const ids = workspaceContext;
    const stopTemplate = onSnapshot(
      doc(db, "Organisation", ids.organisationId, "WorkSpace", ids.workspaceId),
      (snapshot) => {
        const data = snapshot.data() || {};
        const template = readString(data.linkedinOutreach?.connectionRequestTemplate);
        setWorkspaceInviteTemplate(template);
        const savedMode = readString(data.linkedinOutreach?.connectionRequestMode);
        setLinkedInInviteMode(savedMode === "without_note" ? "without_note" : "with_note");
        const allowance = data.linkedinOutreach?.noteAllowance;
        setLinkedInNoteAllowance(allowance && typeof allowance === "object" ? {
          month: readString(allowance.month),
          usedThisMonth: Number(allowance.usedThisMonth || 0),
          budget: Number(allowance.budget) > 0 ? Number(allowance.budget) : null,
          suppressedUntilMs: Number(allowance.suppressedUntilMs || 0),
          reason: readString(allowance.reason) || null,
        } : null);
        setAutoRequestQueueActive(data.linkedinOutreach?.autoRequestQueueEnabled === true);
        const approval = data.leadApproval || {};
        setLeadApprovalState({
          mode: readString(approval.mode),
          openBatchCount: approval.openBatchId && approval.mode !== "automatic" ? Number(approval.openBatchCount || 0) : 0,
          emailedAtMs: Number(approval.openBatchEmailedAtMs || 0),
          remindedAtMs: Number(approval.openBatchRemindedAtMs || 0),
          emailError: readString(approval.openBatchEmailError),
          lastApprovedAtMs: Number(approval.lastApprovedAtMs || 0),
        });
        setEngineRunning(data.acquisitionControl?.engineRunning === true);
      },
    );
    return () => { stopTemplate(); };
  }, [workspaceContext?.organisationId, workspaceContext?.workspaceId]);

  // Read the backend queue, not just per-lead "Queued" flags. This makes it
  // visible when the Cloud Scheduler worker is overdue or an integration fails.
  useEffect(() => {
    if (!workspaceContext) { setLinkedInQueueHealth(null); setLinkedInQueueHealthError(""); return; }
    let mounted = true;
    const ids = { organisationId: workspaceContext.organisationId, workspaceId: workspaceContext.workspaceId };
    const callable = httpsCallable<typeof ids, {
      hasQueue?: boolean; pendingCount?: number; nextAtMs?: number;
      overdue?: boolean; pausedForLimit?: boolean; limitReason?: string;
      requestNoteMode?: LinkedInInviteMode | null;
      lastError?: string; lastWorkerCheckAtMs?: number; lastResultStatus?: string;
      lastSuccessfulSentAtMs?: number; sentCount?: number;
    }>(getFunctions(auth.app, "europe-west3"), "getLinkedInRequestQueueMetrics");
    const refresh = async () => {
      try {
        const response = await callable(ids);
        if (mounted) { setLinkedInQueueHealth(response.data); setLinkedInQueueHealthError(""); }
      } catch (error) {
        if (mounted) setLinkedInQueueHealthError(error instanceof Error ? error.message : "Queue status unavailable");
        console.warn("[LinkedIn Request Queue] Could not load queue health", error);
      }
    };
    void refresh();
    const interval = window.setInterval(() => { void refresh(); }, 60_000);
    return () => { mounted = false; window.clearInterval(interval); };
  }, [workspaceContext?.organisationId, workspaceContext?.workspaceId, queueHealthRefreshKey]);

  // Save the chosen request type AND update the existing pending queue.
  // A dropdown-only workspace update would leave already queued invites on the old type.
  const chooseLinkedInInviteMode = async (mode: LinkedInInviteMode) => {
    if (!workspaceContext || updatingInviteMode) return;
    setLinkedinInviteDropdownOpen(false);
    setLinkedinRequestError("");
    setLinkedinRequestNotice("");

    const changingQueuedRequests = linkedInQueueHealth?.hasQueue === true &&
      linkedInQueueHealth.requestNoteMode !== mode;
    if (changingQueuedRequests && !window.confirm(
      `Change the ${linkedInQueueHealth?.pendingCount ?? 0} pending LinkedIn requests to ${mode === "without_note" ? "WITHOUT" : "WITH"} an invitation message?\n\nAlready sent requests won't change. A paused queue restarts within a few minutes.`,
    )) return;

    setUpdatingInviteMode(true);
    try {
      // Always ask the backend to apply the mode. Even if queue health has not
      // refreshed yet, this catches an existing queue safely.
      const updateQueue = httpsCallable<
        { organisationId: string; workspaceId: string;
          requestNoteMode: LinkedInInviteMode; requestNoteTemplate: string;
          updateQueueModeOnly: boolean },
        { success?: boolean; hasQueue?: boolean; pendingCount?: number;
          pausedForLimit?: boolean; inFlight?: boolean }
      >(getFunctions(auth.app, "europe-west3"), "queueLinkedInConnectionRequests");
      const { data } = await updateQueue({
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        requestNoteMode: mode,
        requestNoteTemplate: mode === "with_note"
          ? (workspaceInviteTemplate || DEFAULT_LINKEDIN_INVITE_NOTE)
          : "",
        updateQueueModeOnly: true,
      });
      if (data?.success !== true) throw new Error("The request queue did not confirm the change.");
      // The backend saves the workspace preference and the pending queue in
      // one Firestore transaction. Never save them as two separate operations.
      setLinkedInInviteMode(mode);
      if (data.hasQueue) {
        setLinkedinRequestNotice(
          `Updated ${data.pendingCount ?? 0} pending LinkedIn requests to ${mode === "without_note" ? "without a message" : "with a message"}.` +
          (data.inFlight ? " One invitation already being processed may use the previous setting." : "") +
          (data.pausedForLimit ? " The LinkedIn pause was lifted; sending restarts within a few minutes." : ""),
        );
      } else {
        setLinkedinRequestNotice(`Saved for this customer base. Future LinkedIn invitations will be sent ${mode === "without_note" ? "without notes" : "with notes"}.`);
      }
    } catch (error) {
      setLinkedinRequestError(error instanceof Error ? error.message : "Could not update queued requests.");
    } finally {
      setUpdatingInviteMode(false);
      setQueueHealthRefreshKey((value) => value + 1);
    }
  };

  const saveWorkspaceInvitationTemplate = async () => {
    if (!workspaceContext || savingTemplate) return;
    const template = displayedInviteTemplate.trim();
    if (!template) { setTemplateNotice("Write a connection request template first."); return; }
    if (Array.from(template).length > 120) {
      setTemplateNotice("Use 120 characters or fewer, including {firstName}."); return;
    }
    if (/\{(?!firstName\})[^{}]+\}/.test(template)) {
      setTemplateNotice("Only {firstName} is supported in invitation templates."); return;
    }
    setSavingTemplate(true);
    setTemplateNotice("");
    try {
      // Keep the template used by future sends AND queued sends in sync.
      const updateQueue = httpsCallable<
        { organisationId: string; workspaceId: string; requestNoteMode: LinkedInInviteMode;
          requestNoteTemplate: string; updateQueueModeOnly: boolean },
        { success?: boolean }
      >(getFunctions(auth.app, "europe-west3"), "queueLinkedInConnectionRequests");
      const result = await updateQueue({
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        requestNoteMode: "with_note",
        requestNoteTemplate: template,
        updateQueueModeOnly: true,
      });
      if (result.data?.success !== true) throw new Error("Template was not saved.");
      setWorkspaceInviteTemplate(template);
      setTemplateDraft(null);
      setTemplateNotice("Saved for this customer base and pending invitations.");
      setQueueHealthRefreshKey((value) => value + 1);
    } catch (error) {
      setTemplateNotice(error instanceof Error ? error.message : "Could not save template.");
    } finally { setSavingTemplate(false); }
  };

  useEffect(() => {
    if (!linkedinInviteDropdownOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!linkedinInviteDropdownRef.current?.contains(event.target as Node)) {
        setLinkedinInviteDropdownOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLinkedinInviteDropdownOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [linkedinInviteDropdownOpen]);

  const [importOpen, setImportOpen] =
    useState(false);
  const [importMode, setImportMode] =
    useState<ProspectImportMode>("manual");
  const [importText, setImportText] =
    useState("");
  const [importFileName, setImportFileName] =
    useState("");
  const [importListName, setImportListName] =
    useState("Imported prospects");
  const [
    importPreviouslyContacted,
    setImportPreviouslyContacted,
  ] = useState(false);
  const [importSaving, setImportSaving] =
    useState(false);
  const [importEnriching, setImportEnriching] =
    useState(false);
  const [importEnrichment, setImportEnrichment] =
    useState<ImportLinkedInEnrichmentResponse | null>(null);
  const [
    importEnrichmentProgress,
    setImportEnrichmentProgress,
  ] = useState<ImportEnrichmentProgress>({
    processed: 0,
    total: 0,
    peopleFound: 0,
    failed: 0,
  });
  const [importError, setImportError] =
    useState("");

  const [redditLeads, setRedditLeads] = useState<RedditLead[]>([]);
  const [qualityReviewOpen, setQualityReviewOpen] = useState(false);
  const [leadJsonExportNotice, setLeadJsonExportNotice] = useState("");

  // Which platforms this customer base has actually connected. null = still
  // checking (or the check failed), so nothing is blocked or deleted yet.
  const [platformConnections, setPlatformConnections] = useState<{
    reddit: boolean | null;
    x: boolean | null;
    linkedin: boolean | null;
  }>({ reddit: null, x: null, linkedin: null });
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
  const avatarBackfillWorkspaceRef = useRef("");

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
    setLeadDiscoveryRunning(false);
    setLeadDiscoverySaving(false);
    setLeadDiscoveryError("");
    setLeadDiscoveryNotice("");
    setExcludingLeadId("");
    setExcludeLeadError("");
    setImportOpen(false);
    setImportMode("organisations");
    setImportText("");
    setImportFileName("");
    setImportError("");
    setLeadJsonExportNotice("");
  }, [organisationId, workspaceId]);

  useEffect(() => {
    if (!workspaceContext) return;

    // Keep the Run/Stop control in sync with the persistent acquisition engine.
    // Without this, a page refresh always reset the UI to "stopped" even when
    // the backend scheduler was still running.
    return onSnapshot(
      getWorkspaceRef(workspaceContext),
      (snapshot) => {
        const data = snapshot.data() || {};
        const control =
          data.acquisitionControl &&
          typeof data.acquisitionControl === "object"
            ? data.acquisitionControl as { engineRunning?: boolean }
            : {};

        setLeadDiscoveryRunning(
          control.engineRunning === true,
        );
      },
      (error) => {
        console.error(
          "[Bantico Leads] Could not sync acquisition state:",
          error,
        );
      },
    );
  }, [
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!workspaceContext) return;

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
          .filter((lead) => !isRedditSystemLead(lead) && !lead.excluded && !isUnusableUnsentLinkedInLead(lead))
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
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);


  // Unipile discovery writes verified, named people directly to Leads.
  // Do not copy raw LeadDiscoveryRuns previews into customer data on page load.

  useEffect(() => {
    if (!workspaceContext || !showAdminTools) return;

    const missingLinkedInAvatar = redditLeads.some(
      (lead) =>
        (lead.platform || "").toLowerCase() === "linkedin" &&
        lead.sourcingProvider !== "openai_web_search" &&
        !lead.avatarUrl,
    );

    if (!missingLinkedInAvatar) return;

    const key =
      `${workspaceContext.organisationId}/${workspaceContext.workspaceId}`;

    if (avatarBackfillWorkspaceRef.current === key) {
      return;
    }

    avatarBackfillWorkspaceRef.current = key;

    const backfill = httpsCallable<
      {
        organisationId: string;
        workspaceId: string;
      },
      {
        success?: boolean;
        updated?: number;
        checked?: number;
      }
    >(
      getFunctions(auth.app, "europe-west3"),
      "backfillLinkedInLeadAvatars",
      {
        timeout: 130_000,
      },
    );

    void backfill({
      organisationId: workspaceContext.organisationId,
      workspaceId: workspaceContext.workspaceId,
    }).catch((error) => {
      // Allow one retry after a reload if the free dataset read temporarily fails.
      avatarBackfillWorkspaceRef.current = "";
      console.warn(
        "[Bantico Leads] Could not backfill LinkedIn profile photos:",
        error,
      );
    });
  }, [
    showAdminTools,
    redditLeads,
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

        // Running Reddit DM queue (if any): when does its next DM go out?
        let running = false;
        let nextDmAtMs = 0;
        snapshot.docs.forEach((campaignDocument) => {
          const data = campaignDocument.data();
          const platform = readString(
            data.sourcePlatform || data.platform || data.source,
          ).toLowerCase();
          if (
            readString(data.status).toLowerCase() !== "active" ||
            data.active === false ||
            (platform && platform !== "reddit")
          ) {
            return;
          }
          running = true;
          const next = Number(data.nextOutreachAtMs || 0);
          if (next && (!nextDmAtMs || next < nextDmAtMs)) nextDmAtMs = next;
        });
        setRedditQueueInfo({ running, nextDmAtMs });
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

  // Ask the backend to write each not-yet-contacted lead's message (LinkedIn
  // step 2, Reddit / X first DM) from this customer's own template/Knowledge.
  // Runs when the workspace opens AND whenever leads without a message appear
  // (e.g. after a Run found new people). Throttled to once per 20s.
  const leadsMissingMessageCount = useMemo(
    () =>
      redditLeads.filter((lead) => {
        const platform = (lead.platform || "reddit").toLowerCase();

        // Imported LinkedIn people are still normal LinkedIn leads and need
        // their step-2 message generated. Only imports without a supported
        // outreach platform are excluded from automatic message generation.
        if (
          lead.importedSource === "SDR manual import" ||
          platform === "imported" ||
          (lead.imported === true &&
            platform !== "linkedin" &&
            platform !== "x")
        ) {
          return false;
        }

        if (lead.outreachMessage) return false;
        const status = (lead.outreachStatus || "").toLowerCase();
        return !status || status === "not_started" || status === "found";
      }).length,
    [redditLeads],
  );

  const lastMessageRefreshRef = useRef<{ key: string; atMs: number }>({
    key: "",
    atMs: 0,
  });

  const [messageRefreshError, setMessageRefreshError] = useState("");

  // "Regenerate all messages": rewrites the first message of every lead that
  // hasn't been contacted yet. Reddit leads go to the Reddit writer (same
  // rules as the sender), LinkedIn / X leads to the LinkedIn writer.
  const [regeneratingAll, setRegeneratingAll] = useState(false);

  // Daily outreach autopilot (Acquisition/DailyOutreachAutopilot.js).
  type AutopilotPlatformState = {
    status?: string;
    statusDetail?: string;
    nextEligibleAtMs?: number;
    lastCycleFinishedAtMs?: number;
  };

  type OutreachAutopilotState = {
    enabled?: boolean;
    emergencyStopped?: boolean;
    emergencyStoppedAtMs?: number;
    startedAtMs?: number;
    endsAtMs?: number;
    finishReason?: string;
    platforms?: Record<string, AutopilotPlatformState>;
  };

  const [outreachAutopilot, setOutreachAutopilot] =
    useState<OutreachAutopilotState>({});

  // Last result of the Reddit DM sender for this workspace (why a queue waits).
  const [redditSenderState, setRedditSenderState] = useState<{
    lastCheckedAtMs?: number;
    lastReason?: string;
    lastError?: string | null;
    lastSent?: boolean;
  }>({});
  const [autopilotBusy, setAutopilotBusy] = useState(false);
  const [autopilotError, setAutopilotError] = useState("");

  useEffect(() => {
    setOutreachAutopilot({});
    if (!workspaceContext) return;

    return onSnapshot(
      getWorkspaceRef(workspaceContext),
      (snapshot) => {
        const value = snapshot.data()?.outreachAutopilot;
        setOutreachAutopilot(
          value && typeof value === "object" ? (value as OutreachAutopilotState) : {},
        );

        const sender = snapshot.data()?.redditOutreachScheduler;
        setRedditSenderState(sender && typeof sender === "object" ? sender : {});
      },
      () => setOutreachAutopilot({}),
    );
  }, [workspaceContext]);

  const autopilotOn = outreachAutopilot.enabled === true;

  const autopilotDay =
    autopilotOn && outreachAutopilot.startedAtMs
      ? Math.min(
          30,
          Math.floor((Date.now() - outreachAutopilot.startedAtMs) / 86_400_000) + 1,
        )
      : 0;

  // Re-render every 30s so the "next batch in X min" countdown stays live.
  const [autopilotNowMs, setAutopilotNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!autopilotOn) return;
    const id = window.setInterval(() => setAutopilotNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [autopilotOn]);

  const autopilotStatusLine = (() => {
    const platforms = outreachAutopilot.platforms || {};
    const nowMs = autopilotNowMs;

    // Same clamp as the backend (effectiveNextEligibleAtMs): an old 23h wait
    // never counts for more than 2h after the last cycle finished.
    const NO_NEW_LEADS_RETRY_MS = 2 * 60 * 60 * 1000;
    const nextEligible = (state: AutopilotPlatformState) => {
      const stored = Number(state.nextEligibleAtMs || 0);
      const finished = Number(state.lastCycleFinishedAtMs || 0);
      if (!stored || !finished) return stored;
      return Math.min(stored, finished + NO_NEW_LEADS_RETRY_MS);
    };

    // The autopilot wakes at :00 / :15 / :30 / :45, so anything due starts
    // at the next quarter hour, not the exact millisecond it becomes due.
    const nextTickAt = (fromMs: number) => {
      const quarter = 15 * 60 * 1000;
      return Math.ceil(fromMs / quarter) * quarter;
    };

    const inText = (atMs: number) => {
      const minutes = Math.max(0, Math.ceil((atMs - nowMs) / 60_000));
      if (minutes <= 1) return "in about a minute";
      if (minutes < 60) return `in ${minutes} min`;
      const hours = Math.floor(minutes / 60);
      const rest = minutes % 60;
      return `in ${hours}h${rest ? ` ${rest} min` : ""}`;
    };

    const clock = (atMs: number) =>
      new Date(atMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

    const describe = (state: AutopilotPlatformState, key: string) => {
      const status = state.status || "";
      const dueAt = nextEligible(state);
      const startsAt = nextTickAt(Math.max(nowMs, dueAt || 0));
      const nextBatch = `next search for new leads ${inText(startsAt)} (${clock(startsAt)})`;

      // Reddit only: the campaign list is live, so trust it over a status
      // the backend writes at most every 15 minutes.
      if (key === "reddit" && (status === "sending" || status === "waiting_for_queue")) {
        if (redditQueueInfo.running) {
          const nextDm = redditQueueInfo.nextDmAtMs;
          return nextDm && nextDm > nowMs
            ? `sending, next DM ${inText(nextDm)} (${clock(nextDm)})`
            : "sending, next DM within a few minutes";
        }
        // Queue already empty: the batch is done, a new search is next.
        return `batch done, ${nextBatch}`;
      }

      switch (status) {
        case "running":
          return "finding new leads and queueing now";
        case "sending":
        case "waiting_for_queue":
          return "sending current batch, next search starts when it's done";
        case "waiting_for_next_cycle":
        case "waiting_for_next_day": // old backend value
          return nextBatch;
        case "waiting_for_new_leads":
          return `no new people found, searching again ${inText(startsAt)} (${clock(startsAt)})`;
        case "due":
          return `starting ${inText(nextTickAt(nowMs))}`;
        case "error":
          return `last run failed, retrying ${inText(startsAt)} (${clock(startsAt)})`;
        case "not_connected":
          return "not connected, skipped";
        case "off":
          return "off";
        case "stopped":
          return "stopped";
        default:
          return status;
      }
    };

    return ["reddit", "linkedin"]
      .filter((key) => platforms[key]?.status)
      .map((key) => {
        const name = key === "reddit" ? "Reddit" : "LinkedIn";
        return `${name}: ${describe(platforms[key] || {}, key)}`;
      })
      .join(" · ");
  })();

  const callAutopilot = async (
    name: "setOutreachAutopilot" | "emergencyStopOutreach" | "startLinkedInAcquisitionEngine",
    payload: Record<string, unknown>,
  ) => {
    if (!workspaceContext) return null;

    const callable = httpsCallable<Record<string, unknown>, Record<string, unknown>>(
      getFunctions(auth.app, "europe-west3"),
      name,
      { timeout: 130_000 },
    );

    const { data } = await callable({
      organisationId: workspaceContext.organisationId,
      workspaceId: workspaceContext.workspaceId,
      ...payload,
    });

    return data;
  };

  const toggleAutopilot = async () => {
    if (autopilotBusy) return;
    setAutopilotBusy(true);
    setAutopilotError("");

    try {
      // Explicitly Reddit-only. Never silently turn on LinkedIn from this page.
      if (!autopilotOn && !window.confirm(
        "Start Reddit-only autopilot for this customer?\n\nBantico will discover leads, prepare first-touch messages and send Reddit DMs automatically (about one every 30 minutes, subject to limits). LinkedIn stays OFF.\n\nStart only after reviewing lead quality and the connected Reddit account."
      )) return;
      await callAutopilot("setOutreachAutopilot", {
        enabled: !autopilotOn,
        reddit: true,
        linkedin: false,
      });
    } catch (error) {
      setAutopilotError(error instanceof Error ? error.message : "Could not change the autopilot.");
    } finally {
      setAutopilotBusy(false);
    }
  };

  const stopAllOutreach = async () => {
    if (autopilotBusy) return;

    const confirmed = window.confirm(
      "Stop ALL outreach for this customer?\n\nThe autopilot turns off, every running campaign is paused and every queue is emptied on Reddit and LinkedIn. Nothing else is sent until you press Start autopilot again.",
    );
    if (!confirmed) return;

    setAutopilotBusy(true);
    setAutopilotError("");

    try {
      const result = await callAutopilot("emergencyStopOutreach", {});
      const errors = Array.isArray(result?.errors) ? (result?.errors as string[]) : [];
      // Confirm that the dedicated LinkedIn queue is also cancelled. Stopping
      // lead discovery/autopilot alone must not leave invitations running.
      if (workspaceContext) {
        try {
          const cancelQueue = httpsCallable<
            { organisationId: string; workspaceId: string },
            { cancelledCount?: number }
          >(getFunctions(auth.app, "europe-west3"), "cancelLinkedInConnectionRequestQueue");
          await cancelQueue({
            organisationId: workspaceContext.organisationId,
            workspaceId: workspaceContext.workspaceId,
          });
        } catch (error) {
          errors.push(`LinkedIn queue: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (errors.length) {
        setAutopilotError(`Stop requested, but some parts reported errors: ${errors.join(" · ")}`);
        setLinkedinRequestNotice("");
      } else {
        setLinkedinRequestError("");
        setLinkedinRequestNotice("All outreach stopped. Unsent LinkedIn requests have been removed from the queue.");
      }
    } catch (error) {
      setAutopilotError(error instanceof Error ? error.message : "Could not stop outreach.");
    } finally {
      setAutopilotBusy(false);
      setQueueHealthRefreshKey((key) => key + 1);
    }
  };

  // Restore this customer's workspace-wide LinkedIn acquisition engine after
  // Stop all outreach. Resume must work even when no leads have been found yet:
  // the active Ideal Customers agent is responsible for discovering new leads.
  // Requeue existing approved, unsent leads first. After the queue drains,
  // the agent discovers a new batch of up to 30.
  const resumeOutreach = async () => {
    if (autopilotBusy || !workspaceContext) return;

    if (!window.confirm(
      "Resume LinkedIn lead discovery and outreach for this customer base?\n\n" +
      "This clears Stop all outreach and allows the active Ideal Customers agent " +
      "to find leads again. New requests will follow the agent's queue settings " +
      "and the existing one-request-every-30-minutes pacing.\n\n" +
      "Existing unsent leads will be queued first. Once finished, the agent " +
      "discovers up to 30 fresh prospects. Previously contacted people won't be resent. " +
      "Make sure outdated agents are paused before continuing."
    )) return;

    setAutopilotBusy(true);
    setAutopilotError("");
    setLinkedinRequestError("");
    setLinkedinRequestNotice("");
    try {
      // The existing callable checks the operator's workspace permission and
      // resumes acquisitionControl.engineRunning on the server.
      const result = await callAutopilot("startLinkedInAcquisitionEngine", {
        resumeExistingLeads: true,
      });
      if (result?.success !== true || result?.running !== true) {
        throw new Error("LinkedIn acquisition did not confirm that it restarted.");
      }

      // The callable atomically clears Stop all outreach and queues this
      // workspace's surviving unsent leads. Do not repeat writes client-side:
      // Admin mode may not have direct Firestore write permission here.

      setEngineRunning(true);
      setOutreachAutopilot((previous) => ({ ...previous, emergencyStopped: false }));
      setLinkedinRequestNotice(
        `LinkedIn outreach resumed. ${Number(result?.queuedCount || 0)} existing leads queued; ` +
        `${Number(result?.waitingCount || 0)} waiting in total. After the current batch ` +
        "is finished, the active agent will search for up to 30 new prospects."
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setAutopilotError(`Could not resume outreach: ${message}`);
    } finally {
      setAutopilotBusy(false);
      setQueueHealthRefreshKey((key) => key + 1);
    }
  };
  const [regenerateAllNotice, setRegenerateAllNotice] = useState("");

  const regenerateAllMessages = async () => {
    if (!workspaceContext || regeneratingAll) return;

    const pending = redditLeads.filter((lead) => {
      const platform = (lead.platform || "reddit").toLowerCase();
      if (lead.imported || platform === "imported") return false;
      if (lead.excluded) return false;
      // Never overwrite a draft that was edited by hand.
      if (lead.outreachMessageEditedManually) return false;
      const status = (lead.outreachStatus || "").toLowerCase();
      return !status || status === "not_started" || status === "found";
    });

    const redditIds = pending
      .filter((lead) => (lead.platform || "reddit").toLowerCase() === "reddit")
      .map((lead) => lead.id);

    const otherIds = pending
      .filter((lead) => (lead.platform || "reddit").toLowerCase() !== "reddit")
      .map((lead) => lead.id);

    const total = redditIds.length + otherIds.length;

    if (!total) {
      setRegenerateAllNotice("No uncontacted leads to rewrite.");
      return;
    }

    const chunk = (ids: string[], size: number) =>
      Array.from({ length: Math.ceil(ids.length / size) }, (_, index) =>
        ids.slice(index * size, index * size + size),
      );

    const workspaceArgs = {
      organisationId: workspaceContext.organisationId,
      workspaceId: workspaceContext.workspaceId,
    };

    const redditCall = httpsCallable<
      { organisationId: string; workspaceId: string; leadIds: string[]; force: boolean },
      { updated?: number; warnings?: string[] }
    >(getFunctions(auth.app, "europe-west1"), "refreshRedditLeadOutreachMessages", {
      timeout: 310_000,
    });

    const otherCall = httpsCallable<
      { organisationId: string; workspaceId: string; leadIds: string[]; force: boolean },
      { updated?: number; warnings?: string[] }
    >(getFunctions(auth.app, "europe-west3"), "refreshLeadOutreachMessages", {
      timeout: 130_000,
    });

    setRegeneratingAll(true);
    setMessageRefreshError("");

    let done = 0;
    const warnings: string[] = [];
    setRegenerateAllNotice(`Rewriting messages… 0/${total}`);

    try {
      for (const ids of chunk(redditIds, 25)) {
        const { data } = await redditCall({ ...workspaceArgs, leadIds: ids, force: true });
        if (Array.isArray(data?.warnings)) warnings.push(...data.warnings);
        done += ids.length;
        setRegenerateAllNotice(`Rewriting messages… ${done}/${total}`);
      }

      for (const ids of chunk(otherIds, 50)) {
        const { data } = await otherCall({ ...workspaceArgs, leadIds: ids, force: true });
        if (Array.isArray(data?.warnings)) warnings.push(...data.warnings);
        done += ids.length;
        setRegenerateAllNotice(`Rewriting messages… ${done}/${total}`);
      }

      setRegenerateAllNotice(`Rewrote messages for ${total} lead${total === 1 ? "" : "s"}.`);

      if (warnings.length) {
        setMessageRefreshError(
          `Some messages couldn't be written: ${Array.from(new Set(warnings)).slice(0, 3).join(" · ")}`,
        );
      }
    } catch (error) {
      setRegenerateAllNotice("");
      setMessageRefreshError(
        `Stopped after ${done}/${total}: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
    } finally {
      setRegeneratingAll(false);
    }
  };

  // "Clean up list": removes uncontacted LinkedIn leads that don't match the
  // Knowledge targeting (cities/regions, countries, excluded industries,
  // company size). Dry run first so the admin sees what goes before confirming.
  const [cleaningList, setCleaningList] = useState(false);
  const [cleanListNotice, setCleanListNotice] = useState("");
  const [cleanListError, setCleanListError] = useState("");

  // Re-check the already cached LinkedIn candidates against the customer's
  // explicit exclusions. This DOES NOT run a new Apify search.
  const [verifyingExclusions, setVerifyingExclusions] = useState(false);
  const [verifyExclusionsNotice, setVerifyExclusionsNotice] = useState("");
  const [verifyExclusionsError, setVerifyExclusionsError] = useState("");

  const cleanUpOffTargetLeads = async () => {
    if (!workspaceContext || cleaningList) return;

    type CleanResult = {
      removed?: number;
      wouldRemove?: number;
      byReason?: Record<string, number>;
      samples?: Array<{ name?: string; reason?: string; location?: string; company?: string }>;
    };

    const call = httpsCallable<
      { organisationId: string; workspaceId: string; dryRun?: boolean },
      CleanResult
    >(getFunctions(auth.app, "europe-west3"), "removeOffTargetLinkedInLeads", {
      timeout: 130_000,
    });

    const args = {
      organisationId: workspaceContext.organisationId,
      workspaceId: workspaceContext.workspaceId,
    };

    const reasonLabels: Record<string, string> = {
      location: "wrong city/region",
      country: "wrong country",
      industry: "excluded industry",
      size: "wrong company size",
    };
    const describeReasons = (byReason?: Record<string, number>) =>
      Object.entries(byReason || {})
        .filter(([, count]) => Number(count) > 0)
        .map(([reason, count]) => `${count} ${reasonLabels[reason] || reason}`)
        .join(", ");

    setCleaningList(true);
    setCleanListError("");
    setCleanListNotice("Checking leads against your Knowledge targeting…");

    try {
      const { data: preview } = await call({ ...args, dryRun: true });
      const count = Number(preview?.wouldRemove || 0);

      if (!count) {
        setCleanListNotice("List is clean. Every uncontacted LinkedIn lead matches the targeting.");
        return;
      }

      const sampleLines = (preview?.samples || [])
        .slice(0, 8)
        .map((sample) =>
          `• ${[sample.name, sample.company].filter(Boolean).join(" · ")}${
            sample.location ? ` (${sample.location})` : ""
          }${sample.reason ? ` → ${reasonLabels[sample.reason] || sample.reason}` : ""}`,
        )
        .join("\n");

      const confirmed = window.confirm(
        `Remove ${count} uncontacted LinkedIn lead${count === 1 ? "" : "s"} that don't match the targeting?\n\n${
          describeReasons(preview?.byReason)
        }${sampleLines ? `\n\nExamples:\n${sampleLines}` : ""}\n\nLeads you already contacted are never touched.`,
      );

      if (!confirmed) {
        setCleanListNotice("");
        return;
      }

      setCleanListNotice(`Removing ${count} off-target lead${count === 1 ? "" : "s"}…`);
      const { data } = await call(args);
      const removed = Number(data?.removed || 0);
      const reasons = describeReasons(data?.byReason);
      setCleanListNotice(
        `Removed ${removed} off-target lead${removed === 1 ? "" : "s"}${reasons ? ` (${reasons})` : ""}.`,
      );
    } catch (error) {
      setCleanListNotice("");
      const code = (error as { code?: string })?.code || "";
      const message = error instanceof Error ? error.message : "";
      setCleanListError(
        code === "functions/internal" || code === "functions/not-found" || message === "internal"
          ? "Clean up failed: the backend function removeOffTargetLinkedInLeads isn't reachable. Deploy it with: firebase deploy --only functions:removeOffTargetLinkedInLeads"
          : `Clean up failed: ${message || "unknown error"}`,
      );
    } finally {
      setCleaningList(false);
    }
  };

  const verifyCachedLinkedInExclusions = async () => {
    if (!workspaceContext || verifyingExclusions) return;

    const confirmed = window.confirm(
      "Verify the existing cached LinkedIn candidates against this customer's exclusions?\n\n" +
        "This checks exclusions such as internal HR, People, Talent or Recruiting employees using web search. " +
        "It reuses the already saved LinkedIn profiles and does NOT start another lead search.",
    );

    if (!confirmed) return;

    type VerificationResult = {
      success?: boolean;
      rawResultCount?: number;
      resultCount?: number;
      newResultCount?: number;
      existingQualifiedUpdated?: number;
      diagnosis?: string;
      stats?: {
        agentCalls?: number;
        aiApproved?: number;
        rejected_ai?: number;
        needsReview?: number;
        qualifiedCount?: number;
        rejectedCount?: number;
        needsReviewCount?: number;
        agentTechnicalFailures?: number;
      };
    };

    setVerifyingExclusions(true);
    setVerifyExclusionsError("");
    setVerifyExclusionsNotice(
      "Checking every cached LinkedIn candidate against the customer's exclusions…",
    );

    try {
      const call = httpsCallable<
        { organisationId: string; workspaceId: string; maxResults: number },
        VerificationResult
      >(
        getFunctions(auth.app, "europe-west3"),
        "requalifyCachedApifyLeads",
        { timeout: 600_000 },
      );

      const { data } = await call({
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        maxResults: 100,
      });

      const stats = data?.stats || {};
      const checked = Number(stats.agentCalls || data?.rawResultCount || 0);
      const qualified = Number(stats.qualifiedCount ?? stats.aiApproved ?? 0);
      const rejected = Number(stats.rejectedCount ?? stats.rejected_ai ?? 0);
      const review = Number(stats.needsReviewCount ?? stats.needsReview ?? 0);
      const failures = Number(stats.agentTechnicalFailures || 0);

      setVerifyExclusionsNotice(
        `Exclusion check finished. Checked ${checked}, qualified ${qualified}, rejected ${rejected}, needs review ${review}` +
          (failures ? `, technical failures ${failures}` : "") +
          ". No new lead search was run.",
      );
    } catch (error) {
      console.error("[Bantico Leads] Exclusion verification failed:", error);
      setVerifyExclusionsNotice("");

      const firebaseError = error as {
        code?: string;
        message?: string;
        details?: unknown;
        name?: string;
      };

      const code = firebaseError?.code || "";
      const message =
        firebaseError?.message ||
        (error instanceof Error ? error.message : "") ||
        "unknown error";

      let detailsText = "";
      const details = firebaseError?.details;

      if (details && typeof details === "object") {
        const detailObject = details as {
          stage?: string;
          originalCode?: string | null;
          originalName?: string | null;
          qualificationVersion?: string;
        };

        const parts = [
          detailObject.stage ? `stage: ${detailObject.stage}` : "",
          detailObject.originalCode
            ? `backend code: ${detailObject.originalCode}`
            : "",
          detailObject.originalName
            ? `backend error: ${detailObject.originalName}`
            : "",
          detailObject.qualificationVersion
            ? `version: ${detailObject.qualificationVersion}`
            : "",
        ].filter(Boolean);

        if (parts.length) {
          detailsText = ` [${parts.join(" | ")}]`;
        } else {
          try {
            detailsText = ` [details: ${JSON.stringify(details)}]`;
          } catch {
            detailsText = "";
          }
        }
      } else if (details != null) {
        detailsText = ` [details: ${String(details)}]`;
      }

      setVerifyExclusionsError(
        code.includes("not-found")
          ? "Verification is currently unavailable. Check that the lead-verification backend function is deployed."
          : `Verification failed${code ? ` (${code})` : ""}: ${message}${detailsText}`,
      );
    } finally {
      setVerifyingExclusions(false);
    }
  };

  // "Delete all leads": hard-deletes the workspace's lead documents so an
  // admin can start a completely fresh discovery test. It also resets the
  // LinkedIn rejection cache so previously rejected people can be re-evaluated
  // under newly deployed qualification rules. Historical discovery-run docs
  // are intentionally kept for debugging/audit.
  const [deletingAllLeads, setDeletingAllLeads] = useState(false);
  const [deleteAllLeadsNotice, setDeleteAllLeadsNotice] = useState("");
  const [deleteAllLeadsError, setDeleteAllLeadsError] = useState("");

  const deleteAllLeads = async () => {
    if (!workspaceContext || deletingAllLeads || leadDiscoverySaving) {
      return;
    }

    const confirmed = window.confirm(
      `Permanently delete every lead in this customer base and reset the LinkedIn rejection cache?\n\nThis is for starting discovery from a completely clean list. Discovery-run history will stay available for debugging.`,
    );

    if (!confirmed) {
      return;
    }

    setDeletingAllLeads(true);
    setDeleteAllLeadsError("");
    setDeleteAllLeadsNotice("Deleting leads…");
    setCleanListError("");
    setCleanListNotice("");
    setLeadDiscoveryError("");
    setLeadDiscoveryNotice("");

    const workspaceReference = getWorkspaceRef(workspaceContext);

    const deleteCollectionInBatches = async (collectionName: string) => {
      const snapshot = await getDocs(
        collection(workspaceReference, collectionName),
      );

      for (let index = 0; index < snapshot.docs.length; index += 400) {
        const batch = writeBatch(db);

        snapshot.docs
          .slice(index, index + 400)
          .forEach((documentSnapshot) => {
            batch.delete(documentSnapshot.ref);
          });

        await batch.commit();
      }

      return snapshot.size;
    };

    try {
      const deletedLeadCount = await deleteCollectionInBatches("Leads");

      const warnings: string[] = [];
      let clearedRejectedCount = 0;

      try {
        clearedRejectedCount =
          await deleteCollectionInBatches("LinkedInRejected");
      } catch (error) {
        console.warn(
          "[Bantico Leads] Leads deleted, but LinkedInRejected could not be reset:",
          error,
        );
        warnings.push("rejection cache could not be reset");
      }

      // Nothing should remain queued against leads that no longer exist.
      try {
        const queueBatch = writeBatch(db);
        queueBatch.delete(
          doc(
            db,
            "LinkedInRequestQueue",
            `${workspaceContext.organisationId}_${workspaceContext.workspaceId}`,
          ),
        );
        await queueBatch.commit();
      } catch (error) {
        console.warn(
          "[Bantico Leads] Leads deleted, but LinkedIn request queue could not be cleared:",
          error,
        );
        warnings.push("LinkedIn request queue could not be cleared");
      }

      setSelectedLeadId(null);
      setLinkedinRequestNotice("");
      setExcludeLeadError("");

      setDeleteAllLeadsNotice(
        `Deleted ${deletedLeadCount} lead${deletedLeadCount === 1 ? "" : "s"}${
          clearedRejectedCount
            ? ` and reset ${clearedRejectedCount} cached rejection${
                clearedRejectedCount === 1 ? "" : "s"
              }`
            : ""
        }.${warnings.length ? ` Warning: ${warnings.join(" · ")}.` : ""}`,
      );
    } catch (error) {
      console.error("[Bantico Leads] Could not delete all leads:", error);

      setDeleteAllLeadsNotice("");
      setDeleteAllLeadsError(
        error instanceof Error
          ? `Delete all leads failed: ${error.message}`
          : "Delete all leads failed.",
      );
    } finally {
      setDeletingAllLeads(false);
    }
  };

  // "Remove inactive": checks every uncontacted LinkedIn lead and removes the
  // ones who haven't posted / commented / reacted on LinkedIn in the last week.
  const [removingInactive, setRemovingInactive] = useState(false);
  const [removeInactiveNotice, setRemoveInactiveNotice] = useState("");
  const [removeInactiveError, setRemoveInactiveError] = useState("");

  const removeInactiveLinkedInLeads = async () => {
    if (!workspaceContext || removingInactive) return;

    const uncontacted = redditLeads.filter((lead) => {
      if ((lead.platform || "").toLowerCase() !== "linkedin") return false;
      if (lead.excluded) return false;
      const status = (lead.outreachStatus || "").toLowerCase();
      return !status || status === "not_started" || status === "found" || status === "queued";
    }).length;

    const confirmed = window.confirm(
      `Check ${uncontacted || "all"} uncontacted LinkedIn lead${uncontacted === 1 ? "" : "s"} and remove everyone with no LinkedIn activity (post, comment or reaction) in the last 7 days? Removed leads won't be contacted.`,
    );
    if (!confirmed) return;

    type SweepResult = {
      totalUncontacted?: number;
      checked?: number;
      removed?: number;
      kept?: number;
      failed?: number;
      remaining?: number;
      blocked?: boolean;
      message?: string;
    };

    const call = httpsCallable<
      { organisationId: string; workspaceId: string; sweepStartedAtMs: number },
      SweepResult
    >(getFunctions(auth.app, "europe-west3"), "removeInactiveLinkedInLeads", {
      timeout: 310_000,
    });

    const sweepStartedAtMs = Date.now();
    const totals = { checked: 0, removed: 0, kept: 0, failed: 0 };

    setRemovingInactive(true);
    setRemoveInactiveError("");
    setRemoveInactiveNotice("Checking LinkedIn activity…");

    try {
      for (let round = 0; round < 50; round += 1) {
        const { data } = await call({
          organisationId: workspaceContext.organisationId,
          workspaceId: workspaceContext.workspaceId,
          sweepStartedAtMs,
        });

        totals.checked += Number(data?.checked || 0);
        totals.removed += Number(data?.removed || 0);
        totals.kept += Number(data?.kept || 0);
        totals.failed += Number(data?.failed || 0);

        const remaining = Number(data?.remaining || 0);

        setRemoveInactiveNotice(
          `Checked ${totals.checked} · removed ${totals.removed} inactive · kept ${totals.kept} active${
            remaining ? ` · ${remaining} left…` : ""
          }`,
        );

        if (data?.blocked) {
          setRemoveInactiveError(data.message || "LinkedIn stopped returning activity data. Try again later.");
          break;
        }

        if (!remaining || !data?.checked) break;
      }

      setRemoveInactiveNotice(
        `Done: removed ${totals.removed} inactive lead${totals.removed === 1 ? "" : "s"}, kept ${totals.kept} active${
          totals.failed ? `, ${totals.failed} couldn't be checked (kept)` : ""
        }.`,
      );
    } catch (error) {
      setRemoveInactiveError(
        `Stopped after ${totals.checked} checked: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
    } finally {
      setRemovingInactive(false);
    }
  };

  useEffect(() => {
    if (!workspaceContext) return;

    const key = `${workspaceContext.organisationId}/${workspaceContext.workspaceId}`;
    const last = lastMessageRefreshRef.current;
    const firstForWorkspace = last.key !== key;

    if (!firstForWorkspace && leadsMissingMessageCount === 0) return;

    const waitMs = firstForWorkspace
      ? 0
      : Math.max(0, 20_000 - (Date.now() - last.atMs));

    const timer = window.setTimeout(() => {
      lastMessageRefreshRef.current = { key, atMs: Date.now() };

      const refreshLeadOutreachMessages = httpsCallable<
        { organisationId: string; workspaceId: string },
        { updated?: number; topicsSaved?: number; warnings?: string[] }
      >(
        getFunctions(auth.app, "europe-west3"),
        "refreshLeadOutreachMessages",
        { timeout: 130_000 },
      );

      const workspaceArgs = {
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
      };

      // LinkedIn / X messages.
      const linkedInAndX = refreshLeadOutreachMessages(workspaceArgs)
        .then(({ data }) => (Array.isArray(data?.warnings) ? data.warnings : []));

      // Reddit openers come from the Reddit backend (same rules as the
      // sender). It writes up to 25 per call, so keep going while some remain.
      const refreshRedditLeadOutreachMessages = httpsCallable<
        { organisationId: string; workspaceId: string },
        { updated?: number; remaining?: number; warnings?: string[] }
      >(
        getFunctions(auth.app, "europe-west1"),
        "refreshRedditLeadOutreachMessages",
        { timeout: 310_000 },
      );

      const reddit = (async () => {
        const redditWarnings: string[] = [];
        for (let round = 0; round < 4; round += 1) {
          const { data } = await refreshRedditLeadOutreachMessages(workspaceArgs);
          if (Array.isArray(data?.warnings)) redditWarnings.push(...data.warnings);
          if (!data?.remaining || !data?.updated) break;
        }
        return redditWarnings;
      })();

      Promise.all([linkedInAndX, reddit])
        .then((results) => {
          const warnings = results.flat();
          setMessageRefreshError(
            warnings.length
              ? `Messages were written, but some couldn't be personalised: ${warnings.join(" · ")}`
              : "",
          );
        })
        .catch((error) => {
          console.warn("[Bantico Leads] Could not refresh lead messages:", error);
          setMessageRefreshError(
            `Messages could not be generated: ${
              error instanceof Error ? error.message : "unknown error"
            }`,
          );
        });
    }, waitMs);

    return () => window.clearTimeout(timer);
  }, [workspaceContext, leadsMissingMessageCount]);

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
          lead.whyTheyMatch,
          lead.facilityName,
          lead.address,
          lead.emailAddress,
          lead.website,
          lead.phoneNumber,
          lead.importListName,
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
            "request",
            "requested",
            "connection_requested",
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

        if (stageFilter === "In progress" && serusLeadBucket(lead) !== "in_progress") return false;
        if (stageFilter === "Contacted" && serusLeadBucket(lead) !== "contacted") return false;
        if (stageFilter === "Not sent" && serusLeadBucket(lead) !== "not_sent") return false;
        if (stageFilter === "Needs verification" && serusLeadBucket(lead) !== "needs_verification") return false;
        if (!["All stages", "In progress", "Contacted", "Not sent", "Needs verification"].includes(stageFilter) &&
            displayStage(lead.stage) !== stageFilter) return false;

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

  // Admin-only export of the *entire current list*, not just the visible rows.
  // Include information helpful for human review, not private conversation
  // content, contact email/phone, Firebase account data, or auth tokens.
  const copyLeadsAsJson = async () => {
    if (!showAdminTools || routePrefix !== "/admin" || !workspaceContext || !filteredLeads.length) return;

    const data = {
      type: "bantico_lead_review",
      exportedAt: new Date().toISOString(),
      filters: {
        channel: leadSource,
        view,
        stage: stageFilter,
        search: query.trim(),
      },
      count: filteredLeads.length,
      leads: filteredLeads.map((lead) => ({
        id: lead.id,
        name: lead.displayName || lead.username,
        firstName: lead.firstName || null,
        lastName: lead.lastName || null,
        jobTitle: lead.jobTitle || null,
        headline: lead.headline || null,
        company: lead.companyName || lead.facilityName || null,
        companyIndustry: lead.companyIndustry || null,
        companyLocation: lead.companyLocation || null,
        companySize: lead.companySize || null,
        companyLinkedInUrl: lead.companyLinkedInUrl || null,
        companyWebsite: lead.website || lead.websites?.[0] || null,
        location: lead.location || lead.address || null,
        linkedinProfileUrl: lead.linkedinProfileUrl || (lead.platform === "linkedin" ? lead.profileUrl || null : null),
        profileUrl: lead.profileUrl || null,
        about: lead.about || lead.summary || null,
        currentRole: lead.currentRole || null,
        workExperience: lead.workExperience || [],
        platform: lead.platform || null,
        stage: lead.stage || null,
        outreachStatus: lead.outreachStatus || null,
        campaignId: lead.campaignId || null,
        foundAt: lead.foundAtMs ? new Date(lead.foundAtMs).toISOString() : null,
        whyTheyMatch: lead.whyTheyMatch || null,
      })),
    };

    const json = JSON.stringify(data, null, 2);
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard API unavailable");
      await navigator.clipboard.writeText(json);
      setLeadJsonExportNotice(`Copied ${data.count} lead${data.count === 1 ? "" : "s"} as JSON. Paste into ChatGPT.`);
    } catch {
      // Fallback for browsers that block clipboard access: same JSON as a file.
      try {
        const blob = new Blob([json], { type: "application/json;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = `bantico-leads-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        setLeadJsonExportNotice(`Downloaded ${data.count} leads as JSON. Attach the file in ChatGPT.`);
      } catch {
        setLeadJsonExportNotice("Could not copy or download the leads. Check browser permissions.");
      }
    }
  };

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

  // Reddit / X buttons are hidden when that platform isn't connected
  // (unknown = still shown), so the pill follows the visible buttons.
  const visibleLeadSources = (
    ["all", "reddit", "linkedin", "x"] as LeadSource[]
  ).filter(
    // Only show platforms this customer base has actually connected.
    (source) =>
      source === "all" ||
      (source === "reddit" && platformConnections.reddit === true) ||
      (source === "x" && platformConnections.x === true) ||
      (source === "linkedin" && platformConnections.linkedin === true),
  );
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


  const manualPeople = useMemo(() => parseManualLeadList(importText), [importText]);

  const parsedImport = useMemo(
    () => parseImportedProspects(importText),
    [importText],
  );

  const linkedInImportUrls = useMemo(
    () => extractLinkedInProfileUrls(importText),
    [importText],
  );

  const importInputCount =
    importMode === "manual" ? manualPeople.length : importMode === "linkedin_profiles"
      ? linkedInImportUrls.length
      : parsedImport.rows.length;

  const handleImportFile = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];

    if (!file) return;

    setImportError("");

    try {
      const content = await file.text();
      setImportText(content);
      setImportFileName(file.name);
      setImportEnrichment(null);

      if (
        importListName === "Imported prospects"
      ) {
        setImportListName(
          file.name.replace(
            /\.(csv|tsv|txt)$/i,
            "",
          ) || "Imported prospects",
        );
      }
    } catch (error) {
      console.error(
        "[Bantico Leads] Could not read import file:",
        error,
      );

      setImportError(
        "Bantico could not read this file.",
      );
    }
  };

  const enrichImportProspects = async () => {
    if (
      !workspaceContext ||
      importEnriching ||
      importSaving
    ) {
      return;
    }

    setImportError("");

    if (importMode === "manual") {
      const urls = Array.from(new Set(manualPeople.map((row) => row.linkedinUrl).filter(Boolean)));
      if (!urls.length) {
        setImportError("No LinkedIn /in/ URLs supplied. You can still import every prospect without enrichment.");
        return;
      }
      setImportEnriching(true);
      try {
        const result = await runLinkedInProfileUrlEnrichment({
          organisationId: workspaceContext.organisationId,
          workspaceId: workspaceContext.workspaceId,
          profileUrls: urls,
        });
        setImportEnrichment(result);
        if (result.failedProfiles) setImportError(`${result.failedProfiles} profiles could not be fetched. Import still works.`);
      } catch (error) {
        setImportError(`LinkedIn lookup unavailable: ${error instanceof Error ? error.message : String(error)}. You can still import.`);
      } finally { setImportEnriching(false); }
      return;
    }

    if (importMode === "linkedin_profiles") {
      if (!linkedInImportUrls.length) {
        setImportError(
          "Paste one or more LinkedIn profile links. Bantico only needs the exact /in/ URLs.",
        );
        return;
      }

      setImportEnriching(true);
      setImportEnrichment(null);
      setImportEnrichmentProgress({
        processed: 0,
        total: linkedInImportUrls.length,
        peopleFound: 0,
        failed: 0,
      });

      try {
        const result = await runLinkedInProfileUrlEnrichment({
          organisationId: workspaceContext.organisationId,
          workspaceId: workspaceContext.workspaceId,
          profileUrls: linkedInImportUrls,
        });

        setImportEnrichment(result);
        setImportEnrichmentProgress({
          processed: linkedInImportUrls.length,
          total: linkedInImportUrls.length,
          peopleFound: result.people?.length || 0,
          failed: result.failedProfiles || 0,
        });

        if (!(result.people?.length || 0)) {
          setImportError(
            "Bantico could not fetch any of these exact LinkedIn profiles. The customer’s monthly LinkedIn search allowance was not used.",
          );
        } else if (result.failedProfiles) {
          setImportError(
            `${result.failedProfiles} profile${result.failedProfiles === 1 ? "" : "s"} could not be fetched, but the successful profiles below are ready to import.`,
          );
        }
      } catch (error) {
        console.error(
          "[Bantico Leads] LinkedIn profile URL enrichment failed:",
          error,
        );
        setImportError(
          error instanceof Error
            ? error.message
            : "Bantico could not fetch these LinkedIn profiles.",
        );
      } finally {
        setImportEnriching(false);
      }
      return;
    }

    const rows = parsedImport.rows;

    if (!rows.length) {
      setImportError(
        "Paste rows from Google Sheets or upload a CSV/TSV file first.",
      );
      return;
    }

    const organisations = rows
      .map((row, sourceRowIndex) => {
        const organisationName =
          importedRowValue(row, [
            "facility name",
            "facility",
            "school name",
            "company name",
            "company",
            "organization",
            "organisation",
          ]);

        const location =
          importedRowValue(row, [
            "address city and state included",
            "address",
            "location",
            "city state",
          ]);

        const website =
          importedRowValue(row, [
            "website",
            "website url",
            "url",
            "company website",
          ]);

        return {
          sourceRowIndex,
          organisationName,
          location,
          website,
        };
      })
      .filter(
        (organisation) =>
          Boolean(
            organisation.organisationName,
          ),
      );

    if (!organisations.length) {
      setImportError(
        "Bantico could not find a facility/company/organisation name column in this file.",
      );
      return;
    }

    setImportEnriching(true);
    setImportEnrichment(null);
    setImportEnrichmentProgress({
      processed: 0,
      total: organisations.length,
      peopleFound: 0,
      failed: 0,
    });

    try {
      const result =
        await runLinkedInImportEnrichment({
          organisationId:
            workspaceContext.organisationId,
          workspaceId:
            workspaceContext.workspaceId,
          organisations,
          onProgress: (progress) => {
            setImportEnrichmentProgress(
              progress,
            );
          },
        });

      setImportEnrichment(result);

      if (!(result.people?.length || 0)) {
        setImportError(
          "Enrichment finished, but Bantico did not find a verified decision-maker on the organisations’ websites or LinkedIn for this list.",
        );
      } else if (result.failedFacilities) {
        setImportError(
          `${result.failedFacilities} facilit${result.failedFacilities === 1 ? "y" : "ies"} could not be enriched, but the successful people below are ready to import.`,
        );
      }
    } catch (error) {
      console.error(
        "[Bantico Leads] Import enrichment failed:",
        error,
      );

      setImportError(
        error instanceof Error
          ? error.message
          : "Bantico could not enrich this import.",
      );
    } finally {
      setImportEnriching(false);
    }
  };

  const importProspects = async () => {
    if (
      !workspaceContext ||
      !currentUserId ||
      importSaving
    ) {
      return;
    }

    setImportError("");

    if (importMode === "manual") {
      if (!manualPeople.length) {
        setImportError("Paste a numbered list or a CSV/TSV file with a Name column.");
        return;
      }
      setImportSaving(true);
      try {
        const workspaceReference = getWorkspaceRef(workspaceContext);
        const enrichedByUrl = new Map((importEnrichment?.people || []).map((item) => [
          (item.linkedinProfileUrl || item.profileUrl || "").toLowerCase().replace(/\/$/, ""), item,
        ]));
        for (let offset = 0; offset < manualPeople.length; offset += 400) {
          const batch = writeBatch(db);
          const chunk = manualPeople.slice(offset, offset + 400);
          const existing = await Promise.all(chunk.map((person) => {
            const id = importedLeadId(`manual|${(person.linkedinUrl || `${person.name}|${person.company}`).toLowerCase()}`);
            return getDoc(doc(workspaceReference, "Leads", id));
          }));
          chunk.forEach((person, index) => {
            // Re-imports must not reset outreach progress or overwrite SDR edits.
            if (existing[index].exists()) return;
            const enriched = enrichedByUrl.get(person.linkedinUrl.toLowerCase().replace(/\/$/, ""));
            const leadId = importedLeadId(`manual|${(person.linkedinUrl || `${person.name}|${person.company}`).toLowerCase()}`);
            batch.set(doc(workspaceReference, "Leads", leadId), {
              platform: person.linkedinUrl ? "linkedin" : "imported",
              source: "manual_import", imported: true, importedSource: "SDR manual import", sourceFileName: importFileName || null,
              importListName: importListName.trim() || "Imported prospects",
              importedBy: currentUserId, importedAt: serverTimestamp(),
              displayName: enriched?.displayName || person.name,
              username: enriched?.displayName || person.name,
              firstName: enriched?.firstName || person.name.split(" ")[0] || null,
              lastName: enriched?.lastName || person.name.split(" ").slice(1).join(" ") || null,
              jobTitle: enriched?.jobTitle || person.jobTitle || null,
              headline: enriched?.headline || [person.jobTitle,person.company].filter(Boolean).join(" at ") || null,
              companyName: enriched?.companyName || person.company || null,
              location: enriched?.location || person.location || null,
              linkedinProfileUrl: person.linkedinUrl || enriched?.linkedinProfileUrl || null,
              linkedinPublicIdentifier: enriched?.linkedinPublicIdentifier || null,
              profileUrl: person.linkedinUrl || person.website || null,
              avatarUrl: enriched?.avatarUrl || null,
              companySize: enriched?.companySize || null,
              companyIndustry: enriched?.companyIndustry || null,
              companyEmployeeRange: enriched?.companyEmployeeRange || null,
              website: person.website || null, emailAddress: person.email || null,
              summary: person.notes || enriched?.summary || null,
              about: person.notes || enriched?.about || null,
              importedData: {name:person.name, jobTitle:person.jobTitle, company:person.company,
                location:person.location, notes:person.notes, linkedinUrl:person.linkedinUrl,
                website:person.website, email:person.email},
              status:"found", outreachStatus: importPreviouslyContacted ? "already_contacted" : "not_started",
              stage:"Not sent", excluded:false, excludedFromOutreach: false,
              reviewRequired: false, needsVerification: false,
              profileEnriched: Boolean(enriched), foundAt:serverTimestamp(),
              updatedAt:serverTimestamp(),
            }, {merge:true});
          });
          await batch.commit();
        }
        setImportOpen(false); setImportText(""); setImportFileName("");
        setImportEnrichment(null); setImportError("");
        setLeadSource("all"); setView("all");
      } catch(error) {
        setImportError(`Import failed: ${error instanceof Error ? error.message : String(error)}`);
      } finally { setImportSaving(false); }
      return;
    }

    const people = importEnrichment?.people || [];

    if (!people.length) {
      setImportError(
        importMode === "linkedin_profiles"
          ? "Click Fetch profiles first. Bantico will open the exact LinkedIn URLs and load their profile/company information before importing."
          : "Click Enrich first. Bantico will find the key decision-makers for these organisations, with LinkedIn when available, before anything is imported.",
      );
      return;
    }

    setImportSaving(true);

    try {
      const workspaceReference =
        getWorkspaceRef(workspaceContext);

      // Keep the exact LinkedIn lead ids we create so their messages can be
      // generated immediately after the import instead of waiting for the
      // background refresh effect.
      const importedLinkedInLeadIds: string[] = [];

      const chunks: ImportLinkedInPerson[][] = [];

      for (
        let index = 0;
        index < people.length;
        index += 400
      ) {
        chunks.push(
          people.slice(index, index + 400),
        );
      }

      for (const chunk of chunks) {
        const batch = writeBatch(db);

        chunk.forEach((person, personIndex) => {
          const originalRow =
            importMode === "linkedin_profiles"
              ? {}
              : parsedImport.rows[
                  person.sourceRowIndex
                ] || {};

          const facilityName =
            person.sourceFacilityName ||
            importedRowValue(originalRow, [
              "facility name",
              "facility",
              "school name",
              "company name",
              "company",
              "organization",
              "organisation",
            ]);

          const sourceAddress =
            person.sourceOrganisationLocation ||
            importedRowValue(originalRow, [
              "address city and state included",
              "address",
              "location",
              "city state",
            ]);

          const sourceWebsite =
            person.sourceOrganisationWebsite ||
            importedRowValue(originalRow, [
              "website",
              "website url",
              "url",
              "company website",
            ]);

          const sourceEmail =
            importedRowValue(originalRow, [
              "email address",
              "email",
              "contact email",
            ]);

          const sourcePhone =
            importedRowValue(originalRow, [
              "phone number",
              "phone",
              "telephone",
            ]);

          const hasLinkedIn = Boolean(
            person.hasLinkedIn ||
            person.linkedinProfileUrl ||
            person.linkedinId,
          );

          const contactPlatform = hasLinkedIn
            ? "linkedin"
            : "imported";

          const contactSource = hasLinkedIn
            ? "linkedin"
            : "website";

          const contactProfileUrl =
            person.linkedinProfileUrl ||
            person.profileUrl ||
            person.sourceUrl ||
            sourceWebsite ||
            null;

          const identitySeed =
            person.linkedinProfileUrl ||
            person.linkedinId ||
            person.profileUrl ||
            person.sourceUrl ||
            [
              person.displayName,
              facilityName,
              person.jobTitle,
              person.sourceRowIndex,
              personIndex,
            ]
              .filter(
                (value) =>
                  value !== undefined &&
                  value !== null &&
                  String(value).trim(),
              )
              .join("|");

          const leadId = importedLeadId(
            `key-person-enriched|${identitySeed}`,
          );

          if (contactPlatform === "linkedin") {
            importedLinkedInLeadIds.push(leadId);
          }

          const leadReference = doc(
            workspaceReference,
            "Leads",
            leadId,
          );

          batch.set(
            leadReference,
            {
              source: contactSource,
              platform: contactPlatform,
              imported: true,
              importedSource:
                importMode === "linkedin_profiles"
                  ? "LinkedIn profile paste"
                  : importFileName ||
                    "Google Sheets / pasted data",
              importListName:
                importListName.trim() ||
                "Imported prospects",
              importedData: originalRow,
              sourceRowIndex:
                person.sourceRowIndex,
              priorContacted:
                importPreviouslyContacted,

              facilityName:
                facilityName || null,
              sourceFacilityName:
                facilityName || null,
              sourceOrganisationLocation:
                sourceAddress || null,
              sourceOrganisationWebsite:
                sourceWebsite || null,

              firstName:
                person.firstName || null,
              lastName:
                person.lastName || null,
              displayName:
                person.displayName ||
                `Key contact ${personIndex + 1}`,
              username:
                person.displayName ||
                "Key contact",
              headline:
                person.headline || null,
              jobTitle:
                person.jobTitle || null,
              companyName:
                person.companyName ||
                facilityName ||
                null,
              companyId:
                person.companyId || null,
              companyLogoUrl:
                person.companyLogoUrl || null,
              companyIndustry:
                person.companyIndustry || null,
              companyLocation:
                person.companyLocation || null,
              companyLinkedInUrl:
                person.companyLinkedInUrl || null,
              companySize:
                person.companySize || null,
              companyEmployeeRange:
                person.companyEmployeeRange || null,

              linkedinId:
                person.linkedinId || null,
              linkedinPublicIdentifier:
                person.linkedinPublicIdentifier ||
                null,
              linkedinProfileUrl:
                person.linkedinProfileUrl ||
                null,
              profileUrl:
                contactProfileUrl,
              avatarUrl:
                person.avatarUrl ||
                person.profilePictureUrl ||
                person.publicPictureUrl ||
                null,

              location:
                person.location ||
                sourceAddress ||
                null,
              address:
                sourceAddress || null,
              website:
                sourceWebsite || null,
              emailAddress:
                person.emailAddress ||
                sourceEmail ||
                null,
              phoneNumber:
                person.phoneNumber ||
                sourcePhone ||
                null,
              summary:
                person.summary || null,
              about:
                person.about ||
                person.summary ||
                null,
              websites:
                person.websites || [],
              currentRole:
                person.currentRole || null,
              workExperience:
                person.workExperience || [],
              education:
                person.education || [],
              followerCount:
                person.followerCount ?? null,
              connectionsCount:
                person.connectionsCount ?? null,
              networkDistance:
                person.networkDistance || null,

              matchScore:
                person.matchScore || 0,
              whyTheyMatch:
                person.whyTheyMatch ||
                (importMode === "linkedin_profiles"
                  ? "Manually selected LinkedIn prospect."
                  : `Key person found for ${facilityName || "the imported organisation"}.`),
              matchedSearchQuery:
                person.matchedSearchQuery || null,
              enrichmentType:
                person.enrichmentType ||
                "import_modal_key_person",
              contactSource:
                person.contactSource ||
                contactSource,
              sourceType:
                person.sourceType ||
                contactSource,
              sourceUrl:
                person.sourceUrl ||
                contactProfileUrl ||
                null,
              profileEnriched: hasLinkedIn,
              needsVerification: false,
              qualityGatePassed: hasLinkedIn,

              status: "found",
              outreachStatus:
                "not_started",
              excluded: false,
              excludedFromOutreach: false,
              bestSourceType:
                hasLinkedIn
                  ? importMode === "linkedin_profiles"
                    ? "linkedin_manual_profile_import"
                    : "linkedin_import_enrichment"
                  : "official_website_key_person",

              importedBy:
                currentUserId,
              importedAt:
                serverTimestamp(),
              foundAt:
                serverTimestamp(),
              lastFoundAt:
                serverTimestamp(),
              updatedAt:
                serverTimestamp(),
              createdAt:
                serverTimestamp(),
            },
            {
              merge: true,
            },
          );
        });

        await batch.commit();
      }

      // Imported LinkedIn leads should behave exactly like discovered LinkedIn
      // leads. Generate their step-2 message immediately after they are saved.
      if (importedLinkedInLeadIds.length) {
        try {
          const refreshLeadOutreachMessages = httpsCallable<
            {
              organisationId: string;
              workspaceId: string;
              leadIds: string[];
              force: boolean;
            },
            {
              updated?: number;
              warnings?: string[];
            }
          >(
            getFunctions(auth.app, "europe-west3"),
            "refreshLeadOutreachMessages",
            { timeout: 130_000 },
          );

          const { data } = await refreshLeadOutreachMessages({
            organisationId: workspaceContext.organisationId,
            workspaceId: workspaceContext.workspaceId,
            leadIds: Array.from(new Set(importedLinkedInLeadIds)).slice(0, 50),
            force: false,
          });

          if (Array.isArray(data?.warnings) && data.warnings.length) {
            setMessageRefreshError(data.warnings.join(" · "));
          } else {
            setMessageRefreshError("");
          }
        } catch (error) {
          console.warn(
            "[Bantico Leads] Imported leads were saved, but their LinkedIn messages could not be generated:",
            error,
          );
          setMessageRefreshError(
            `Imported leads were saved, but messages could not be generated: ${
              error instanceof Error ? error.message : "unknown error"
            }`,
          );
        }
      }

      setImportOpen(false);
      setImportText("");
      setImportFileName("");
      setImportEnrichment(null);
      setImportError("");
    } catch (error) {
      console.error(
        "[Bantico Leads] Import failed:",
        error,
      );

      setImportError(
        error instanceof Error
          ? error.message
          : "Bantico could not import these prospects.",
      );
    } finally {
      setImportSaving(false);
    }
  };

  const exportProspects = () => {
    if (!enrichedLeads.length) {
      return;
    }

    const exportRows =
      enrichedLeads.map((lead) => ({
        Name:
          lead.displayName ||
          lead.username,
        Source:
          lead.imported
            ? "Imported"
            : lead.platform || "",
        "Facility name":
          lead.facilityName ||
          lead.companyName ||
          "",
        "First name":
          lead.firstName || "",
        "Last name":
          lead.lastName || "",
        "Job title":
          lead.jobTitle || "",
        Address:
          lead.address ||
          lead.location ||
          "",
        Email:
          lead.emailAddress || "",
        Website:
          lead.website || "",
        "Phone number":
          lead.phoneNumber || "",
        LinkedIn:
          lead.linkedinProfileUrl ||
          "",
        Status:
          lead.stage || "",
        "Outreach status":
          lead.outreachStatus || "",
        "Previously contacted":
          lead.priorContacted === true
            ? "Yes"
            : lead.priorContacted === false
              ? "No"
              : "",
        "Import list":
          lead.importListName || "",
        ...Object.fromEntries(
          Object.entries(
            lead.importedData || {},
          ).map(([key, value]) => [
            `Original: ${key}`,
            value,
          ]),
        ),
      }));

    downloadCsv(
      `bantico-prospects-${new Date()
        .toISOString()
        .slice(0, 10)}.csv`,
      exportRows,
    );
  };

  // Customer X: exclude at any stage (existing sent invitations cannot be recalled).
  const customerRemoveLead = async (lead: RedditLead) => {
    if (!workspaceContext || excludingLeadId) return;

    setExcludeLeadError("");
    setExcludingLeadId(lead.id);
    try {
      const remove = httpsCallable<
        { organisationId: string; workspaceId: string; leadId: string },
        { success?: boolean }
      >(getFunctions(auth.app, "europe-west3"), "removeLeadFromOutreach");
      await remove({
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        leadId: lead.id,
      });
      setSelectedLeadId((current) => (current === lead.id ? null : current));
    } catch (error) {
      setExcludeLeadError(error instanceof Error ? error.message : "Could not remove this person.");
    } finally {
      setExcludingLeadId("");
    }
  };

  const excludeLeadFromOutreach = async (lead: RedditLead) => {
    if (!workspaceContext || excludingLeadId) {
      return;
    }

    setExcludeLeadError("");
    setExcludingLeadId(lead.id);

    try {
      await updateDoc(
        doc(
          getWorkspaceRef(workspaceContext),
          "Leads",
          lead.id,
        ),
        {
          excluded: true,
          excludedFromOutreach: true,
          outreachStatus: "excluded",
          excludedAt: serverTimestamp(),
          excludedBy: currentUserId || null,
        },
      );

      setSelectedLeadId((current) =>
        current === lead.id ? null : current,
      );
    } catch (error) {
      console.error(
        "[Bantico Leads] Could not exclude lead:",
        error,
      );

      setExcludeLeadError(
        error instanceof Error
          ? error.message
          : "Could not exclude this lead.",
      );
    } finally {
      setExcludingLeadId("");
    }
  };

  // Reddit / X leads that fail the (new) quality rules: low score, the AI's
  // own reason says they don't match, or they're promoting their own thing.
  const weakLeads = useMemo(() => {
    const selfPromo =
      /\b(?:i|we)\s+(?:built|made|created|launched|released|developed|shipped)\b|\b(?:sharing|introducing|announcing|presenting|happy to announce)\b|\b(?:test build|beta build|early access|open beta|beta testers?|looking for (?:beta )?testers|feedback and bug reports|download (?:it|the app|here|link)|apk|product hunt|for hire|hire me|my services|dm me)\b|\bv\d+\.\d+/i;
    const saysNoMatch =
      /\b(?:does not|doesn't|do not|don't|no evidence|not (?:asking|looking|seeking|related|relevant))\b/i;

    return redditLeads.filter((lead) => {
      const platform = (lead.platform || "reddit").toLowerCase();
      if (platform !== "reddit" && platform !== "x") return false;
      if (lead.excluded) return false;
      if (displayStage(lead.stage) !== "Not sent") return false;

      const postText = `${lead.sourceTitle || ""} ${lead.sourceText || ""}`;

      return (
        (lead.matchScore || 0) < 60 ||
        saysNoMatch.test(lead.whyTheyMatch || "") ||
        selfPromo.test(postText)
      );
    });
  }, [redditLeads]);

  const [removingWeakLeads, setRemovingWeakLeads] = useState(false);

  const removeWeakLeads = async () => {
    if (!workspaceContext || removingWeakLeads || !weakLeads.length) return;

    const confirmed = window.confirm(
      `Remove ${weakLeads.length} weak lead${weakLeads.length === 1 ? "" : "s"}?\n\nThese are Reddit/X people with a match score under 60, where Bantico's own reason says they don't match, or who are promoting their own product. They'll be excluded so nobody DMs them.`,
    );
    if (!confirmed) return;

    setRemovingWeakLeads(true);
    setExcludeLeadError("");

    try {
      const workspaceReference = getWorkspaceRef(workspaceContext);

      for (let index = 0; index < weakLeads.length; index += 400) {
        const batch = writeBatch(db);
        weakLeads.slice(index, index + 400).forEach((lead) => {
          batch.update(doc(workspaceReference, "Leads", lead.id), {
            excluded: true,
            excludedFromOutreach: true,
            outreachStatus: "excluded",
            excludedAt: serverTimestamp(),
            excludedBy: currentUserId || null,
            excludedReason: "weak_match_cleanup",
          });
        });
        await batch.commit();
      }

      setSelectedLeadId(null);
      setLinkedinRequestNotice(
        `Removed ${weakLeads.length} weak lead${weakLeads.length === 1 ? "" : "s"}.`,
      );
    } catch (error) {
      setExcludeLeadError(
        error instanceof Error ? error.message : "Could not remove weak leads.",
      );
    } finally {
      setRemovingWeakLeads(false);
    }
  };

  // The invitation note is unique to each lead. Never substitute an opener,
  // a hardcoded template, or the message saved for after acceptance.
  const getLinkedInInviteOptions = async (lead: RedditLead) => {
    if (linkedInInviteMode === "without_note") {
      return { requestNoteMode: "without_note" as const, requestNoteTemplate: "" };
    }
    if (!workspaceContext) throw new Error("Select a customer workspace first.");

    // Fetch the latest SAVED draft so an unsaved/old panel value cannot be sent.
    const snapshot = await getDoc(doc(
      db, "Organisation", workspaceContext.organisationId,
      "WorkSpace", workspaceContext.workspaceId, "Leads", lead.id,
    ));
    if (!snapshot.exists()) throw new Error("This lead no longer exists.");
    const note = readString(snapshot.data()?.linkedinConnectionRequestNote) || workspaceInviteTemplate;
    if (!note) {
      throw new Error("Save a workspace invitation template first, or save an individual note in Lead details.");
    }
    if (Array.from(note).length > LINKEDIN_INVITE_NOTE_LIMIT) {
      throw new Error(`The saved invitation message for ${lead.displayName || lead.username} exceeds ${LINKEDIN_INVITE_NOTE_LIMIT} characters.`);
    }
    return { requestNoteMode: "with_note" as const, requestNoteTemplate: note };
  };

  const sendRequestToLead = async (lead: RedditLead) => {
    if (
      !workspaceContext ||
      requestingLeadId ||
      sendingAllLinkedInRequests ||
      lead.platform !== "linkedin" ||
      lead.excluded
    ) {
      return;
    }

    setLinkedinRequestError("");
    setLinkedinRequestNotice("");
    try {
      setRequestingLeadId(lead.id);
      const inviteOptions = await getLinkedInInviteOptions(lead);
      const result =
        await sendLinkedInConnectionRequestsFromProspects({
          ...inviteOptions,
          organisationId:
            workspaceContext.organisationId,
          workspaceId:
            workspaceContext.workspaceId,
          leadIds: [lead.id],
        });

      if ((result.failedCount || 0) > 0) {
        const firstError =
          result.results?.find((item) => item.error)?.error;

        throw new Error(
          firstError ||
          "Could not send this LinkedIn request.",
        );
      }

      if ((result.sentCount || 0) > 0) {
        setLinkedinRequestNotice("LinkedIn request sent.");
      } else if ((result.alreadyPendingCount || 0) > 0) {
        setLinkedinRequestNotice("This LinkedIn request was already pending.");
      } else {
        setLinkedinRequestNotice(
          result.message ||
          "No LinkedIn request was sent.",
        );
      }
    } catch (error) {
      // No saved personal note? Take the SDR directly to the lead editor.
      if (linkedInInviteMode === "with_note" &&
          error instanceof Error &&
          error.message.startsWith("Write and save a connection request message")) {
        setSelectedLeadId(lead.id);
      }
      console.error(
        "[Bantico Leads] Could not send LinkedIn request:",
        error,
      );

      setLinkedinRequestError(
        error instanceof Error
          ? error.message
          : "Could not send this LinkedIn request.",
      );
    } finally {
      setRequestingLeadId("");
    }
  };

  // LinkedIn leads in the current (filtered) list that haven't been sent a
  // request or contacted yet.
  const linkedInLeadsReadyForRequest = useMemo(
    () =>
      filteredLeads.filter(
        (lead) =>
          (lead.platform || "").toLowerCase() === "linkedin" &&
          !lead.excluded &&
          !lead.linkedinRequestQueued &&
          (displayStage(lead.stage) === "Not sent" ||
            displayStage(lead.stage) === "Paused" ||
            // A confirmed failed attempt can be explicitly retried.
            // Never requeue ambiguous deliveries or in-flight requests.
            displayStage(lead.stage) === "Failed"),
      ),
    [filteredLeads],
  );

  const queuedLinkedInLeadCount = useMemo(
    () =>
      enrichedLeads.filter(
        (lead) =>
          (lead.platform || "").toLowerCase() === "linkedin" &&
          displayStage(lead.stage) === "Queued",
      ).length,
    [enrichedLeads],
  );

  // Reddit DM queue ("Send DM to all"): same rhythm as LinkedIn requests.
  const redditLeadsReadyForDm = useMemo(
    () =>
      filteredLeads.filter(
        (lead) =>
          (lead.platform || "reddit").toLowerCase() === "reddit" &&
          !lead.excluded &&
          !lead.reviewRequired &&
          displayStage(lead.stage) === "Not sent",
      ),
    [filteredLeads],
  );

  const queuedRedditDmCount = useMemo(
    () =>
      enrichedLeads.filter(
        (lead) =>
          (lead.platform || "reddit").toLowerCase() === "reddit" &&
          displayStage(lead.stage) === "Queued",
      ).length,
    [enrichedLeads],
  );

  const [sendingAllRedditDms, setSendingAllRedditDms] = useState(false);

  const sendDmToAllRedditLeads = async () => {
    if (!workspaceContext || sendingAllRedditDms) return;

    const leadIds = redditLeadsReadyForDm.map((lead) => lead.id);

    if (!leadIds.length) {
      setLinkedinRequestNotice("Everyone on Reddit in this list was already messaged.");
      return;
    }

    const hours = Math.max(1, Math.round((leadIds.length - 1) * 0.5));

    const confirmed = window.confirm(
      `Send a Reddit DM to ${leadIds.length} ${leadIds.length === 1 ? "person" : "people"}?\n\nThe first one goes out now, then one every ~30 minutes (about ${hours}h in total, max 48 per day). Each person gets the message shown in their panel. This runs in the background, so you can close the page.`,
    );
    if (!confirmed) return;

    setLinkedinRequestError("");
    setLinkedinRequestNotice("");
    setSendingAllRedditDms(true);

    try {
      const queueRedditDirectMessages = httpsCallable<
        { organisationId: string; workspaceId: string; leadIds: string[] },
        {
          queuedCount?: number;
          sentNow?: number;
          remainingCount?: number;
          firstError?: string | null;
          message?: string;
        }
      >(
        getFunctions(auth.app, "europe-west1"),
        "queueRedditDirectMessages",
        { timeout: 130_000 },
      );

      const { data } = await queueRedditDirectMessages({
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        leadIds,
      });

      if (data?.message) {
        setLinkedinRequestNotice(data.message);
      } else if (data?.sentNow) {
        setLinkedinRequestNotice(
          `First DM sent. ${data.remainingCount || 0} more will go out one every ~30 minutes.`,
        );
      } else {
        setLinkedinRequestNotice(
          data?.firstError
            ? `Reddit DMs queued, but the first send failed: ${data.firstError}. Check the Reddit sender status before retrying.`
            : `Queued ${data?.queuedCount || 0} Reddit DMs. The next scheduled worker will check the queue.`,
        );
      }
    } catch (error) {
      console.error("[Bantico Leads] Could not queue Reddit DMs:", error);
      setLinkedinRequestError(
        error instanceof Error ? error.message : "Could not queue Reddit DMs.",
      );
    } finally {
      setSendingAllRedditDms(false);
    }
  };

  const cancelRedditDmQueueClick = async () => {
    if (!workspaceContext || sendingAllRedditDms) return;

    if (!window.confirm("Stop sending the queued Reddit DMs? DMs already sent stay sent.")) {
      return;
    }

    setSendingAllRedditDms(true);

    try {
      const cancelQueue = httpsCallable<
        { organisationId: string; workspaceId: string },
        { cancelledCount?: number }
      >(getFunctions(auth.app, "europe-west1"), "cancelRedditDmQueue");

      const { data } = await cancelQueue({
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
      });

      setLinkedinRequestNotice(
        `Stopped. ${data?.cancelledCount || 0} queued DMs were cancelled.`,
      );
    } catch (error) {
      setLinkedinRequestError(
        error instanceof Error ? error.message : "Could not stop the DM queue.",
      );
    } finally {
      setSendingAllRedditDms(false);
    }
  };

  const sendRequestsToAllLinkedInLeads = async () => {
    if (
      !workspaceContext ||
      sendingAllLinkedInRequests ||
      requestingLeadId
    ) {
      return;
    }

    const leadIds = linkedInLeadsReadyForRequest.map((lead) => lead.id);

    // The user may arm this workspace for future imports even when all
    // current leads have already been contacted.
    if (!leadIds.length && autoRequestQueueActive) {
      setLinkedinRequestNotice("Automatic sending is already active. New leads will be picked up.");
      return;
    }

    // Queue uses the shared customer template, with any individually saved
    // lead-specific note taking precedence when each invitation is sent.
    const inviteOptions = {
      requestNoteMode: linkedInInviteMode,
      requestNoteTemplate: linkedInInviteMode === "with_note"
        ? (workspaceInviteTemplate || DEFAULT_LINKEDIN_INVITE_NOTE) : "",
    };

    const hours = Math.max(1, Math.round((leadIds.length - 1) * 0.5));
    const requestType = inviteOptions.requestNoteMode === "with_note"
      ? "with a short note"
      : "without a note";

    const confirmed = window.confirm(
      `Start automatic LinkedIn requests for this customer base?\n\n${leadIds.length} unsent leads from this list will be queued. A maximum of one request will be sent every 30 minutes, and newly added leads will be picked up automatically until you press Stop.\n\nInvitations will be sent ${requestType}. The post-acceptance message remains separate.`,
    );

    if (!confirmed) {
      return;
    }

    setLinkedinRequestError("");
    setLinkedinRequestNotice("");
    setSendingAllLinkedInRequests(true);

    try {
      const queueLinkedInConnectionRequests = httpsCallable<
        { organisationId: string; workspaceId: string; leadIds: string[]; requestNoteMode: LinkedInInviteMode; requestNoteTemplate: string; autoRefill: boolean },
        {
          queuedCount?: number;
          sentNow?: number;
          remainingCount?: number;
          stoppedByLimit?: boolean;
          message?: string;
          skippedReasons?: Record<string, number>;
        }
      >(
        getFunctions(auth.app, "europe-west3"),
        "queueLinkedInConnectionRequests",
        { timeout: 130_000 },
      );

      const { data } = await queueLinkedInConnectionRequests({
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        leadIds,
        ...inviteOptions,
        autoRefill: true,
      });

      if (data?.message) {
        setLinkedinRequestNotice(data.message);
      } else if (data?.stoppedByLimit) {
        setLinkedinRequestNotice(
          `LinkedIn's invite limit is reached. ${data.remainingCount || 0} requests are queued and will continue automatically in about a day.`,
        );
      } else {
        setLinkedinRequestNotice(
          !data?.queuedCount && !data?.sentNow && !data?.remainingCount
            ? `No leads were queued. Skipped: ${Object.entries(data?.skippedReasons || {}).map(([k, v]) => `${v} ${k.replace(/_/g, " ")}`).join(", ") || "none eligible"}.`
            : `${data?.sentNow ? "First request sent." : "Queue started."} ${data?.queuedCount || 0} queued, ${data?.remainingCount || 0} pending. One request every 30 minutes.`,
        );
      }
    } catch (error) {
      console.error(
        "[Bantico Leads] Could not queue LinkedIn requests:",
        error,
      );

      setLinkedinRequestError(
        error instanceof Error
          ? error.message
          : "Could not queue LinkedIn requests.",
      );
    } finally {
      setSendingAllLinkedInRequests(false);
      setQueueHealthRefreshKey((key) => key + 1);
    }
  };

  const cancelLinkedInRequestQueue = async () => {
    if (!workspaceContext || sendingAllLinkedInRequests) return;

    if (!window.confirm("Stop automatic LinkedIn requests for this customer base? Requests already sent stay sent. New leads will no longer be queued.")) {
      return;
    }

    setSendingAllLinkedInRequests(true);

    try {
      const cancelQueue = httpsCallable<
        { organisationId: string; workspaceId: string },
        { cancelledCount?: number }
      >(
        getFunctions(auth.app, "europe-west3"),
        "cancelLinkedInConnectionRequestQueue",
      );

      const { data } = await cancelQueue({
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
      });

      setLinkedinRequestError("");
      setLinkedinRequestNotice(
        `Stopped. ${data?.cancelledCount || 0} unsent LinkedIn requests were removed from the queue.`,
      );
    } catch (error) {
      setLinkedinRequestError(
        error instanceof Error ? error.message : "Could not stop the queue.",
      );
    } finally {
      setSendingAllLinkedInRequests(false);
      setQueueHealthRefreshKey((key) => key + 1);
    }
  };

  // Load Reddit / X connection status (same callables as Integrations).
  // LinkedIn is not checked here: in Admin mode it falls back to the Bantico
  // admin LinkedIn account, and the backend reports its own errors.
  useEffect(() => {
    if (!workspaceContext) return;

    let cancelled = false;
    const ids = {
      organisationId: workspaceContext.organisationId,
      workspaceId: workspaceContext.workspaceId,
    };

    setPlatformConnections({ reddit: null, x: null, linkedin: null });

    const check = async (name: string) => {
      try {
        const callable = httpsCallable<
          typeof ids,
          { connected?: boolean }
        >(defaultFunctions, name);
        const result = await callable(ids);
        return result.data?.connected === true;
      } catch (error) {
        console.warn(`[Bantico Leads] ${name} failed:`, error);
        return null; // unknown: don't block or delete anything
      }
    };

    void Promise.all([
      check("getMyZernioRedditConnection"),
      check("getMyZernioXConnection"),
      check("getLinkedInAccountConnection"),
    ]).then(([reddit, x, linkedin]) => {
      if (!cancelled) setPlatformConnections({ reddit, x, linkedin });
    });

    return () => {
      cancelled = true;
    };
  }, [workspaceContext?.organisationId, workspaceContext?.workspaceId]);

  // If the selected source got hidden (not connected), fall back to All.
  useEffect(() => {
    if (
      (leadSource === "reddit" && platformConnections.reddit === false) ||
      (leadSource === "x" && platformConnections.x === false) ||
      (leadSource === "linkedin" && platformConnections.linkedin === false)
    ) {
      setLeadSource("all");
    }
  }, [leadSource, platformConnections.reddit, platformConnections.x, platformConnections.linkedin]);

  // Remove uncontacted Reddit / X leads when that platform isn't connected.
  // Leads someone already messaged stay, so the history is kept.
  const removedDisconnectedLeadIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!workspaceContext || !showAdminTools) return;

    const disconnected = new Set<string>();
    if (platformConnections.reddit === false) disconnected.add("reddit");
    if (platformConnections.x === false) disconnected.add("x");
    if (disconnected.size === 0) return;

    const toRemove = redditLeads.filter((lead) => {
      const platform = (lead.platform || "reddit").toLowerCase();
      if (!disconnected.has(platform)) return false;
      if (lead.imported) return false;
      if (removedDisconnectedLeadIdsRef.current.has(lead.id)) return false;
      const status = (lead.outreachStatus || "").toLowerCase();
      const contacted =
        (lead.messageCount || 0) > 0 ||
        (lead.outreachSentAtMs || 0) > 0 ||
        Boolean(status && status !== "not_started" && status !== "found");
      return !contacted;
    });

    if (toRemove.length === 0) return;

    toRemove.forEach((lead) =>
      removedDisconnectedLeadIdsRef.current.add(lead.id),
    );

    const workspaceReference = getWorkspaceRef(workspaceContext);

    void (async () => {
      for (let index = 0; index < toRemove.length; index += 400) {
        const batch = writeBatch(db);
        toRemove.slice(index, index + 400).forEach((lead) => {
          batch.delete(doc(workspaceReference, "Leads", lead.id));
        });
        try {
          await batch.commit();
        } catch (error) {
          console.error(
            "[Bantico Leads] Could not remove leads from disconnected platforms:",
            error,
          );
          return;
        }
      }
      console.info(
        `[Bantico Leads] Removed ${toRemove.length} uncontacted lead(s) from platforms that aren't connected.`,
      );
    })();
  }, [
    redditLeads,
    platformConnections.reddit,
    platformConnections.x,
    showAdminTools,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  const setCustomerLeadDiscoveryRunning =
    async (
      nextRunning: boolean,
    ) => {
      if (
        !workspaceContext ||
        // A run can be stopped while it's in progress; everything else waits.
        (leadDiscoverySaving && (nextRunning || !leadDiscoveryRunning))
      ) {
        return;
      }

      setLeadDiscoveryError("");

      // Starting only searches platforms that are connected ("All" skips
      // Reddit / X when they aren't). Stopping still stops everything.
      const shouldUseReddit =
        (leadSource === "all" ||
          leadSource === "reddit") &&
        (!nextRunning || platformConnections.reddit !== false);

      const shouldUseLinkedIn =
        leadSource === "all" ||
        leadSource === "linkedin";

      const shouldUseX =
        (leadSource === "all" ||
          leadSource === "x") &&
        (!nextRunning || platformConnections.x !== false);

      if (
        nextRunning &&
        !shouldUseReddit &&
        !shouldUseLinkedIn &&
        !shouldUseX
      ) {
        setLeadDiscoveryError(
          leadSource === "x"
            ? "X isn't connected for this customer base. Connect it in Integrations first."
            : "Reddit isn't connected for this customer base. Connect it in Integrations first.",
        );
        return;
      }

      if (!nextRunning) {
        setLeadDiscoveryRunning(false);
        setLeadDiscoverySaving(true);

        try {
          const stopTasks: Promise<unknown>[] = [];

          if (shouldUseReddit) {
            stopTasks.push(
              setAdminLeadDiscoveryEnabled({
                organisationId:
                  workspaceContext.organisationId,
                workspaceId:
                  workspaceContext.workspaceId,
                enabled: false,
                runNow: false,
              }),
            );
          }

          if (shouldUseLinkedIn) {
            stopTasks.push(
              setLinkedInAcquisitionEngine({
                organisationId:
                  workspaceContext.organisationId,
                workspaceId:
                  workspaceContext.workspaceId,
                running: false,
              }),
            );
          }

          if (shouldUseX) {
            const functions = getFunctions(
              auth.app,
              "europe-west3",
            );

            const stopXLeadDiscovery = httpsCallable<
              {
                organisationId: string;
                workspaceId: string;
              },
              {
                success?: boolean;
                running?: boolean;
              }
            >(
              functions,
              "stopXLeadDiscovery",
              {
                timeout: 30_000,
              },
            );

            stopTasks.push(
              stopXLeadDiscovery({
                organisationId:
                  workspaceContext.organisationId,
                workspaceId:
                  workspaceContext.workspaceId,
              }),
            );
          }

          if (stopTasks.length > 0) {
            const stopResults =
              await Promise.allSettled(stopTasks);

            const realStopFailure =
              stopResults.find(
                (result) =>
                  result.status === "rejected" &&
                  !isExpectedLeadDiscoveryStoppedMessage(
                    result.reason instanceof Error
                      ? result.reason.message
                      : result.reason,
                  ),
              );

            if (
              realStopFailure &&
              realStopFailure.status === "rejected"
            ) {
              throw realStopFailure.reason;
            }
          }
        } catch (error) {
          console.error(
            "[Bantico Leads] Could not stop lead discovery:",
            error,
          );

          setLeadDiscoveryError(
            error instanceof Error
              ? error.message
              : "Could not stop lead discovery.",
          );
        } finally {
          setLeadDiscoveryRunning(false);
          setLeadDiscoverySaving(false);
        }

        return;
      }

      setLeadDiscoveryRunning(true);
      setLeadDiscoverySaving(true);

      const errors: string[] = [];
      let linkedInResult:
        | DiscoverLinkedInLeadsResponse
        | null = null;

      let xResult:
        | DiscoverXLeadsResponse
        | null = null;

      let redditResult:
        | SetLeadDiscoveryEnabledResponse
        | null = null;

      setLeadDiscoveryNotice("");

      try {
        const tasks: Array<{
          source: "reddit" | "linkedin" | "x";
          promise: Promise<unknown>;
        }> = [];

        if (shouldUseReddit) {
          tasks.push({
            source: "reddit",
            promise:
              setAdminLeadDiscoveryEnabled({
                organisationId:
                  workspaceContext.organisationId,
                workspaceId:
                  workspaceContext.workspaceId,
                enabled: true,
                runNow: true,
              }),
          });
        }

        if (shouldUseLinkedIn) {
          tasks.push({
            source: "linkedin",
            promise:
              runLinkedInLeadDiscovery({
                organisationId:
                  workspaceContext.organisationId,
                workspaceId:
                  workspaceContext.workspaceId,
              }),
          });
        }

        if (shouldUseX) {
          tasks.push({
            source: "x",
            promise:
              runXLeadDiscovery({
                organisationId:
                  workspaceContext.organisationId,
                workspaceId:
                  workspaceContext.workspaceId,
              }),
          });
        }

        const results =
          await Promise.allSettled(
            tasks.map(
              (task) => task.promise,
            ),
          );

        let successfulChannels = 0;
        const unavailableChannels: string[] = [];

        // Use a normal loop instead of forEach. TypeScript does not reliably
        // track assignments to linkedInResult that happen inside a callback,
        // which caused linkedInResult to narrow to `never` below.
        for (let index = 0; index < results.length; index += 1) {
          const result = results[index];
          const source = tasks[index]?.source || "reddit";

          if (!result) continue;

          if (result.status === "fulfilled") {
            successfulChannels += 1;

            if (source === "linkedin") {
              linkedInResult = (
                result.value || {}
              ) as DiscoverLinkedInLeadsResponse;
            }

            if (source === "x") {
              xResult = (
                result.value || {}
              ) as DiscoverXLeadsResponse;
            }

            if (source === "reddit") {
              redditResult = (
                result.value || {}
              ) as SetLeadDiscoveryEnabledResponse;
            }

            continue;
          }

          const reason = result.reason;
          const rawMessage =
            reason instanceof Error
              ? reason.message
              : String(
                  reason ||
                    "Lead discovery failed.",
                );

          const message =
            source === "linkedin" &&
            rawMessage.trim().toLowerCase() === "internal"
              ? "LinkedIn discovery could not complete. Please try again."
              : rawMessage;

          if (
            isExpectedLeadDiscoveryStoppedMessage(
              message,
            )
          ) {
            console.debug(
              `[Bantico Leads] ${source} discovery is idle/stopped; not showing an error banner.`,
              message,
            );
            continue;
          }

          if (
            leadSource === "all" &&
            isUnavailableLeadDiscoveryChannelError(
              message,
            )
          ) {
            unavailableChannels.push(source);

            console.debug(
              `[Bantico Leads] Skipping unavailable ${source} discovery channel:`,
              message,
            );

            continue;
          }

          errors.push(message);
        }

        if (
          leadSource === "all" &&
          successfulChannels === 0 &&
          unavailableChannels.length > 0 &&
          errors.length === 0
        ) {
          errors.push(
            "No connected lead discovery channel is available for this customer base.",
          );
        }

        /*
         * LinkedIn and X discovery both persist people in:
         * Organisation/{org}/WorkSpace/{workspace}/Leads.
         * Refresh immediately after the callables resolve so a successful run
         * cannot leave the Prospects table visually stale.
         */
        if (
          (shouldUseLinkedIn && linkedInResult) ||
          (shouldUseX && xResult)
        ) {
          try {
            const freshLeads =
              await loadWorkspaceLeadsNow(
                workspaceContext,
              );

            setRedditLeads(
              freshLeads,
            );

            if (
              shouldUseLinkedIn &&
              linkedInResult
            ) {
              const linkedInLeads =
                freshLeads.filter(
                  (lead) =>
                    (
                      lead.platform ||
                      ""
                    ).toLowerCase() ===
                    "linkedin",
                );

              const reportedCount =
                Number(
                  linkedInResult.resultCount ??
                    linkedInResult.broadLinkedInLeadCount ??
                    0,
                );

              if (
                reportedCount > 0 &&
                linkedInLeads.length ===
                  0
              ) {
                errors.push(
                  `LinkedIn discovery reported ${reportedCount} lead${reportedCount === 1 ? "" : "s"}, but no LinkedIn documents were found in this workspace Leads collection.`,
                );
              } else if (
                leadSource === "linkedin" &&
                reportedCount === 0 &&
                linkedInLeads.length ===
                  0
              ) {
                errors.push(
                  "LinkedIn discovery completed but returned 0 leads for this workspace Knowledge.",
                );
              }
            }

            if (
              shouldUseX &&
              xResult
            ) {
              const xLeads =
                freshLeads.filter(
                  (lead) =>
                    (
                      lead.platform ||
                      ""
                    ).toLowerCase() ===
                    "x",
                );

              const reportedCount =
                Number(
                  xResult.resultCount ??
                    xResult.newResultCount ??
                    0,
                );

              if (
                reportedCount > 0 &&
                xLeads.length ===
                  0
              ) {
                errors.push(
                  `X discovery reported ${reportedCount} lead${reportedCount === 1 ? "" : "s"}, but no X documents were found in this workspace Leads collection.`,
                );
              } else if (
                leadSource === "x" &&
                reportedCount === 0 &&
                xLeads.length ===
                  0
              ) {
                errors.push(
                  "X discovery completed but returned 0 qualified people for this workspace Knowledge.",
                );
              }
            }
          } catch (refreshError) {
            console.error(
              "[Bantico Leads] Discovery finished, but refreshing Leads failed:",
              refreshError,
            );

            errors.push(
              refreshError instanceof Error
                ? `Discovery ran, but Bantico could not refresh the Leads list: ${refreshError.message}`
                : "Discovery ran, but Bantico could not refresh the Leads list.",
            );
          }
        }
      } finally {
        // Run is a one-shot: once this discovery batch is done, switch every
        // channel that was started back to Stop so nothing keeps running in
        // the background.
        const stopAfterRunTasks: Promise<unknown>[] = [];

        if (shouldUseReddit) {
          stopAfterRunTasks.push(
            setAdminLeadDiscoveryEnabled({
              organisationId:
                workspaceContext.organisationId,
              workspaceId:
                workspaceContext.workspaceId,
              enabled: false,
              runNow: false,
            }),
          );
        }

        if (shouldUseLinkedIn) {
          stopAfterRunTasks.push(
            setLinkedInAcquisitionEngine({
              organisationId:
                workspaceContext.organisationId,
              workspaceId:
                workspaceContext.workspaceId,
              running: false,
            }),
          );
        }

        if (shouldUseX) {
          const stopXLeadDiscovery = httpsCallable<
            {
              organisationId: string;
              workspaceId: string;
            },
            {
              success?: boolean;
              running?: boolean;
            }
          >(
            getFunctions(
              auth.app,
              "europe-west3",
            ),
            "stopXLeadDiscovery",
            {
              timeout: 30_000,
            },
          );

          stopAfterRunTasks.push(
            stopXLeadDiscovery({
              organisationId:
                workspaceContext.organisationId,
              workspaceId:
                workspaceContext.workspaceId,
            }),
          );
        }

        const stopAfterRunResults =
          await Promise.allSettled(
            stopAfterRunTasks,
          );

        stopAfterRunResults.forEach((result) => {
          if (
            result.status === "rejected" &&
            !isExpectedLeadDiscoveryStoppedMessage(
              result.reason instanceof Error
                ? result.reason.message
                : result.reason,
            )
          ) {
            console.warn(
              "[Bantico Leads] Could not switch discovery back to Stop after the run:",
              result.reason,
            );
          }
        });

        setLeadDiscoveryRunning(false);
        setLeadDiscoverySaving(false);
      }

      const visibleErrors =
        errors.filter(
          (message) =>
            !isExpectedLeadDiscoveryStoppedMessage(
              message,
            ),
        );

      if (visibleErrors.length) {
        setLeadDiscoveryError(
          visibleErrors.join(" "),
        );
      } else {
        setLeadDiscoveryError("");
      }

      // Always say what the run did, so "it switched back" is never a mystery.
      const summary: string[] = [];

      if (shouldUseReddit && redditResult) {
        const count = Number(redditResult.runResult?.resultCount ?? 0);
        summary.push(
          count > 0
            ? `Reddit: ${count} new lead${count === 1 ? "" : "s"}`
            : "Reddit: no new leads this run (everyone found was already in your list or didn't match well enough)",
        );
      }

      if (shouldUseLinkedIn && linkedInResult) {
        const count = Number(
          (linkedInResult as DiscoverLinkedInLeadsResponse).resultCount ?? 0,
        );
        let breakdown = "";
        const st = (linkedInResult as DiscoverLinkedInLeadsResponse).stats;
        if (showAdminTools && st) {
          // Admin only: where the people LinkedIn returned went.
          const n = (key: string) => Number(st[key] || 0);
          const parts = [
            [`${n("totalSearchItems")} found on LinkedIn`, n("totalSearchItems")],
            [`${n("existingSkipped") || 0} already in list`, n("existingSkipped")],
            [`${n("rejectedSkipped")} rejected earlier`, n("rejectedSkipped")],
            [`${n("skippedBeforeProfileView")} wrong headline`, n("skippedBeforeProfileView")],
            [`${n("profileViews")} profiles checked`, n("profileViews")],
            [`${n("rejected_inactive")} not active`, n("rejected_inactive")],
            [`${n("rejected_role")} wrong role`, n("rejected_role")],
            [`${n("rejected_target")} not a target company`, n("rejected_target")],
            [`${n("rejected_size")} wrong size`, n("rejected_size")],
            [`${n("rejected_location")} wrong location`, n("rejected_location")],
            [`${n("rejected_industry")} excluded industry`, n("rejected_industry")],
            [`${n("profileFailed")} profile lookups failed`, n("profileFailed")],
          ]
            .filter(([, value]) => Number(value) > 0)
            .map(([label]) => label);
          if (st.dailyProfileViewCapReached) {
            parts.push("daily profile-view limit reached");
          }
          if (st.profileLookupsBlocked) {
            parts.push("LinkedIn is blocking profile views");
          }
          if (st.stoppedByTimeBudget) {
            parts.push("stopped at 4 min");
          }
          breakdown = parts.length ? ` (${parts.join(", ")})` : "";
        }
        summary.push(
          `LinkedIn: ${count} new lead${count === 1 ? "" : "s"}${breakdown}`,
        );
      }

      if (shouldUseX && xResult) {
        const count = Number(
          (xResult as DiscoverXLeadsResponse).resultCount ??
            (xResult as DiscoverXLeadsResponse).newResultCount ??
            0,
        );
        summary.push(`X: ${count} new lead${count === 1 ? "" : "s"}`);
      }

      setLeadDiscoveryNotice(
        summary.length ? `Run finished. ${summary.join(" · ")}.` : "",
      );
    };

  // A manual Reddit search must NOT turn on the Reddit automation engine or
  // start an outreach queue. The separate callable only researches and saves
  // newly found leads for human review.
  const runRedditDiscoveryFromKnowledge = async () => {
    if (!workspaceContext || leadDiscoverySaving) return;

    if (platformConnections.reddit === false) {
      setLeadDiscoveryError("Connect Reddit for this customer before finding Reddit leads.");
      return;
    }

    const ids = {
      organisationId: workspaceContext.organisationId,
      workspaceId: workspaceContext.workspaceId,
    };

    setLeadDiscoveryError("");
    setLeadDiscoveryNotice("Finding Reddit leads from this customer's Knowledge…");
    setLeadDiscoveryRunning(true);
    setLeadDiscoverySaving(true);

    try {
      const findRedditLeads = httpsCallable<
        typeof ids,
        FindLeadsAutomaticallyResponse & { success?: boolean }
      >(
        getFunctions(auth.app, "europe-west1"),
        "findLeadsAutomatically",
        { timeout: 330_000 },
      );

      const response = await findRedditLeads(ids);
      const result = response.data || {};

      if (result.skipped || result.success === false) {
        throw new Error(leadDiscoveryErrorMessage(String(result.reason || "unknown_error")));
      }

      const freshLeads = await loadWorkspaceLeadsNow(workspaceContext);
      setRedditLeads(freshLeads);
      setLeadSource("reddit");
      setView("all");

      const count = Number(result.resultCount || 0);
      setLeadDiscoveryNotice(
        count > 0
          ? `Done. ${count} new Reddit lead${count === 1 ? "" : "s"} added for review.`
          : "Reddit search finished. No new qualified Reddit leads were found this run.",
      );
    } catch (error) {
      setLeadDiscoveryNotice("");
      setLeadDiscoveryError(getLeadDiscoveryCallableErrorMessage(error));
    } finally {
      // Don't touch Reddit automation switches: discovery is a one-shot read.
      setLeadDiscoveryRunning(false);
      setLeadDiscoverySaving(false);
    }
  };

  // Explicit Unipile search from Knowledge. No AI qualification and no
  // outreach state changes. New people need manual approval.
  const runLinkedInDiscoveryFromKnowledge = async () => {
    if (!workspaceContext || leadDiscoverySaving || autopilotBusy) return;
    if (!window.confirm(
      "Find LinkedIn leads now?\n\nThis makes live Unipile API searches (target: 100 new leads; up to 30 pages). People will be saved for approval. No outreach will be sent by this search.",
    )) return;

    const ids = {
      organisationId: workspaceContext.organisationId,
      workspaceId: workspaceContext.workspaceId,
    };

    setLeadDiscoveryError("");
    setLeadDiscoveryNotice("Finding leads on LinkedIn from this customer's Knowledge…");
    setLeadDiscoveryRunning(true);
    setLeadDiscoverySaving(true);

    try {
      const result = await runLinkedInLeadDiscovery(ids);
      const count = Number(result.newResultCount ?? result.resultCount ?? 0);
      const stats = (result.stats || {}) as Record<string, unknown>;
      const returned = Number(stats.returned || result.rawResultCount || 0);
      const existing = Number(stats.existing || 0);
      const rejected = Object.entries(stats)
        .filter(([key]) => key.startsWith("rejected_"))
        .reduce((sum, [, value]) => sum + Number(value || 0), 0);

      setRedditLeads(await loadWorkspaceLeadsNow(workspaceContext));
      setLeadSource("linkedin");
      setView("all");
      setLeadDiscoveryNotice(
        `Done. ${count} new LinkedIn lead${count === 1 ? "" : "s"} to review` +
          (returned ? ` (${returned} found, ${existing} already in list, ${rejected} filtered out).` : ".") +
          (result.diagnosis ? ` ${result.diagnosis}` : ""),
      );
    } catch (error) {
      setLeadDiscoveryNotice("");
      setLeadDiscoveryError(getLeadDiscoveryCallableErrorMessage(error));
    } finally {
      // Finding leads must NEVER change the customer's outreach state.
      setLeadDiscoveryRunning(false);
      setLeadDiscoverySaving(false);
    }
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
        placeholder="Search by name, company or title"
        aria-label="Search leads"
      />
    </div>
  );

  const serusActiveLeads = enrichedLeads.filter((lead) => !lead.excluded);
  const serusTotal = serusActiveLeads.length;
  const serusNotSent = serusActiveLeads.filter((lead) => serusLeadBucket(lead) === "not_sent").length;
  const serusInProgress = serusActiveLeads.filter((lead) => serusLeadBucket(lead) === "in_progress").length;
  const serusNeedsVerification = serusActiveLeads.filter((lead) => serusLeadBucket(lead) === "needs_verification").length;
  const serusReached = serusActiveLeads.filter((lead) => serusLeadBucket(lead) === "contacted").length;
  const serusIsRunning = !outreachAutopilot.emergencyStopped && (engineRunning || autopilotOn || Boolean(linkedInQueueHealth?.hasQueue) || queuedRedditDmCount > 0);
  // Counts are based on actual lead documents; no illustrative figures are shown.
  const serusChart = (() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const first = today.getTime() - 13 * 86400000;
    const days = Array.from({length: 14}, (_, i) => {
      const dateMs = first + i * 86400000;
      const cutoff = dateMs + 86400000;
      const count = serusActiveLeads.filter((lead) => lead.foundAtMs >= first && lead.foundAtMs < cutoff).length;
      return {dateMs, count};
    });
    return {total: days[days.length - 1]?.count ?? 0, days};
  })();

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

              {showAdminTools ? (
                <div className="serus-admin-actions">
                  {routePrefix === "/admin" ? (
                    <>
                      <button
                        type="button"
                        className="serus-copy-leads-button"
                        onClick={() => void copyLeadsAsJson()}
                        disabled={!workspaceContext || filteredLeads.length === 0}
                        title="Copy every lead matching the current list filters as JSON, to paste into ChatGPT"
                      >
                        <ClipboardCopy size={15} strokeWidth={1.8} aria-hidden="true" />
                        Copy leads JSON ({filteredLeads.length})
                      </button>
                      {leadJsonExportNotice ? (
                        <span className="serus-copy-leads-notice" role="status">{leadJsonExportNotice}</span>
                      ) : null}
                    </>
                  ) : null}
                  <button
                    type="button"
                    className="serus-quality-check-button"
                    onClick={() => setQualityReviewOpen(true)}
                    disabled={!workspaceContext}
                    title="Admin only: review the existing LinkedIn leads against customer requirements"
                    aria-label="Open lead quality check"
                  >
                    <Layers3 size={15} strokeWidth={1.8} />
                    Quality check
                  </button>
                  <details className="serus-top-tools">
                    <summary>Manage leads</summary>
                    <div className="leads-header-actions">
                {/* Discovery is separate from outbound sending. Keep Find leads
                    visible even when the emergency outreach stop is active. */}
                <button
                  type="button"
                  className="leads-action-button import"
                  onClick={() => {
                    if (leadSource === "reddit") {
                      void runRedditDiscoveryFromKnowledge();
                    } else if (leadSource === "x") {
                      setLeadDiscoveryNotice("");
                      setLeadDiscoveryError("X discovery is not available from this button yet. Select Reddit or LinkedIn.");
                    } else {
                      // Preserve the existing LinkedIn action for LinkedIn and All.
                      void runLinkedInDiscoveryFromKnowledge();
                    }
                  }}
                  disabled={!workspaceContext || leadDiscoverySaving || autopilotBusy}
                  title={
                    leadSource === "reddit"
                      ? "Search Reddit using the customer's Knowledge. Save leads for review; no DMs are sent."
                      : leadSource === "x"
                        ? "X manual discovery is not available from this button yet."
                        : "Search LinkedIn now using Unipile. Save results for manual approval; never send outreach from this button."
                  }
                >
                  {leadDiscoverySaving ? (
                    <RefreshCw size={14} strokeWidth={1.8} className="animate-spin" />
                  ) : (
                    <Play size={14} strokeWidth={1.8} />
                  )}
                  {leadDiscoverySaving ? "Finding leads…" : "Find leads"}
                </button>
                {SHOW_MANUAL_OUTREACH_CONTROLS ? (<>
                {!outreachAutopilot.emergencyStopped ? (
                  <button
                    type="button"
                    className="leads-action-button import"
                    onClick={() => void toggleAutopilot()}
                    disabled={autopilotBusy || !workspaceContext}
                    title={autopilotOn
                      ? "Pause new Reddit autopilot cycles; existing queues may keep sending. Use Stop all outreach to stop queued DMs."
                      : "Start Reddit-only automatic discovery, message preparation and paced DM outreach; LinkedIn remains off."}
                  >
                    {autopilotBusy ? "Working…" : autopilotOn ? "Pause autopilot" : "Start Reddit autopilot"}
                  </button>
                ) : null}
                </>) : null}
                {leadSource === "reddit" ? (
                  <button
                    type="button"
                    className="leads-action-button import"
                    onClick={() => void sendDmToAllRedditLeads()}
                    disabled={
                      autopilotBusy ||
                      leadDiscoverySaving ||
                      !workspaceContext ||
                      sendingAllRedditDms ||
                      outreachAutopilot.emergencyStopped === true ||
                      redditLeadsReadyForDm.length === 0
                    }
                    title="Start Reddit DMs for reviewed leads: first now, then about one every 30 minutes. LinkedIn remains unchanged."
                  >
                    <Play size={14} strokeWidth={1.8} />
                    {sendingAllRedditDms ? "Starting…" : "Start outreach"}
                  </button>
                ) : outreachAutopilot.emergencyStopped || !linkedInQueueHealth?.hasQueue ? (
                  <button
                    type="button"
                    className="leads-action-button import"
                    onClick={() => void resumeOutreach()}
                    disabled={autopilotBusy || leadDiscoverySaving || !workspaceContext}
                    title="Start one approved LinkedIn invitation queue: first request now, then one every 30 minutes"
                  >
                    <Play size={14} strokeWidth={1.8} />
                    {autopilotBusy
                      ? "Starting…"
                      : outreachAutopilot.emergencyStopped
                        ? "Resume outreach"
                        : "Start outreach"}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="leads-action-button export"
                    onClick={() => void stopAllOutreach()}
                    disabled={autopilotBusy || !workspaceContext}
                    style={{ color: "#c84a4a", borderColor: "rgba(200,74,74,.35)" }}
                    title="Emergency stop: pause every campaign and empty every queue on all platforms"
                  >
                    <X size={14} strokeWidth={2} />
                    Stop all outreach
                  </button>
                )}

                <button
                  type="button"
                  className="leads-action-button export"
                  onClick={() => {
                    setImportMode("manual");
                    setImportText("");
                    setImportFileName("");
                    setImportEnrichment(null);
                    setImportError("");
                    setImportListName("Manual LinkedIn leads");
                    setImportOpen(true);
                  }}
                  disabled={!workspaceContext}
                  title="Import SDR-created lead lists or paste founder profiles"
                >
                  <Layers3 size={14} strokeWidth={1.8} />
                  Import leads
                </button>

                

                

                

                
                    </div>
                  </details>
                </div>
              ) : null}
            </header>

            {(() => {
              // Show this customer banner only while the live sending queue
              // explicitly reports an active LinkedIn invitation-limit pause.
              // Historical on-hold leads and stale lastResultStatus/lastError
              // fields are not proof that today's sending is limited.
              const h = linkedInQueueHealth;
              const limitHit = h?.pausedForLimit === true;
              if (!limitHit) return null;
              const retryAt = limitHit && h?.nextAtMs && h.nextAtMs > Date.now()
                ? new Date(h.nextAtMs).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })
                : "";
              return (
                <div data-slot="notice-banner" data-tone="warning" className="notice-banner" role="status">
                  <div className="notice-banner-tile" aria-hidden="true">
                    <svg stroke="currentColor" fill="currentColor" strokeWidth="0" viewBox="0 -960 960 960" xmlns="http://www.w3.org/2000/svg">
                      <path d="m393-165 279-335H492l36-286-253 366h154l-36 255Zm-73 85 40-280H160l360-520h80l-40 320h240L400-80h-80Zm154-396Z" />
                    </svg>
                  </div>
                  <div className="notice-banner-body">
                    <p className="notice-banner-title">
                      {limitHit ? "LinkedIn invitations are temporarily paused" : "LinkedIn invitations may be temporarily limited"}
                    </p>
                    <p className="notice-banner-text">
                      {limitHit ? (
                        <>
                          LinkedIn may have reached its invitation limit. Bantico has paused sending to protect your account and will retry after the cooldown.
                          {retryAt ? ` The next retry is scheduled for ${retryAt}.` : ""}
                          {" Your prospects are saved."}
                        </>
                      ) : (
                        <>
                          Some connection requests could not be confirmed. They are safely on hold to prevent duplicate invitations. Other queued outreach continues at your normal pace when LinkedIn allows it.
                        </>
                      )}
                    </p>
                  </div>
                  {showAdminTools ? <div className="notice-banner-actions">
                    <button
                      type="button"
                      className="notice-banner-button"
                      onClick={() => {
                        setDiagnosticsExpanded(true);
                        const el = outreachControlsRef.current;
                        if (el) { el.open = true; el.scrollIntoView({ behavior: "smooth", block: "start" }); }
                      }}
                    >
                      View queue
                    </button>
                  </div> : null}
                </div>
              );
            })()}


            {!introDismissed ? (
              <section className="leads-intro" aria-label="About this page">
                <svg
                  className="leads-intro-lines"
                  viewBox="0 0 1200 320"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <path d="M830 0 L800 60" stroke="currentColor" strokeWidth="1.2" fill="none" />
                  <path d="M1100 0 L1140 50" stroke="currentColor" strokeWidth="1.2" fill="none" />
                  <path d="M1180 0 L1200 40" stroke="currentColor" strokeWidth="1.2" fill="none" />
                  <path d="M1000 320 L960 270" stroke="currentColor" strokeWidth="1.2" fill="none" />
                  <path d="M1160 320 L1168 270" stroke="currentColor" strokeWidth="1.2" fill="none" />
                </svg>

                <div className="leads-intro-card">
                  <button
                    type="button"
                    className="leads-intro-close"
                    onClick={dismissIntro}
                    aria-label="Dismiss"
                  >
                    <X size={16} strokeWidth={1.8} />
                  </button>

                  <img
                    src="/Bantico_Logo.svg"
                    alt=""
                    className="leads-intro-logo"
                  />

                  <h2 className="leads-intro-title">
                    Welcome to Leads, your outreach pipeline
                  </h2>

                  <p className="leads-intro-text">
                    Every person we find for you lands here, from LinkedIn, Reddit and X. You can see who we reached out to, when we did it, and on which platform.
                  </p>

                  <p className="leads-intro-text">
                    Click any lead to see their profile, why we picked them and the exact message we sent. When someone replies, the conversation shows up in your Inbox, and the results add up in Insights. You don&apos;t need to do anything here, we run the outreach for you.
                  </p>

                  <div className="leads-intro-actions">
                    <a
                      href={`${routePrefix}/connections`}
                      className="leads-intro-button primary"
                    >
                      Open Inbox
                    </a>
                    <a
                      href={`${routePrefix}/insights`}
                      className="leads-intro-button secondary"
                    >
                      See Insights
                    </a>
                    <button
                      type="button"
                      onClick={dismissIntro}
                      className="leads-intro-button secondary"
                    >
                      Got it
                    </button>
                  </div>
                </div>
              </section>
            ) : null}

            <div className="serus-main-grid vl-main">
            <section className="leads-list-panel vl-panel">
              {/* Header, like the Visitors People page */}
              <div className="vl-head">
                <h1 className="vl-h1">Leads</h1>
              </div>

              {/* Toolbar, like Mixpanel Users: count left, actions right */}
              <div className="vl-bar">
                <p className="vl-count">
                  <b>{serusTotal.toLocaleString()}</b> Leads
                  <span> · {serusInProgress.toLocaleString()} in progress · {serusReached.toLocaleString()} contacted</span>
                </p>
                <div className="vl-menuWrap" ref={stageMenuRef}>
                  <button type="button" className="vl-pill" aria-haspopup="menu" aria-expanded={stageMenuOpen} onClick={() => setStageMenuOpen((v) => !v)}>
                    {view === "sent" ? "Sent" : view === "replied" ? "Replied" : stageFilter === "All stages" ? "All leads" : stageFilter === "Needs verification" ? "On hold" : stageFilter}
                    <VlUpDown />
                  </button>
                  {stageMenuOpen ? (
                    <div className="vl-menu" role="menu">
                      <div className="vl-menuGroup">
                        <div className="vl-menuLabel">Show</div>
                        {([["all", "All stages", "All leads"], ["all", "Not sent", "Not sent"], ["sent", "All stages", "Sent"], ["replied", "All stages", "Replied"]] as Array<[LeadView, string, string]>).map(([v, st, label]) => {
                          const on = view === v && stageFilter === st;
                          return (
                            <button key={label} type="button" role="menuitem" className="vl-menuItem" onClick={() => { setView(v); setStageFilter(st); setStageMenuOpen(false); }}>
                              <span>{label}</span>{on ? <span className="vl-menuDot" /> : null}
                            </button>
                          );
                        })}
                      </div>
                      <div className="vl-menuGroup">
                        <div className="vl-menuLabel">Stage</div>
                        {["Needs verification", "Request sent", "Already contacted", "Queued", "Failed", "In progress", "Contacted", "Replied", "Interested", "Meeting"].map((stage) => (
                          <button key={stage} type="button" role="menuitem" className="vl-menuItem" onClick={() => { setStageFilter(stage); setView("all"); setStageMenuOpen(false); }}>
                            <span>{stage === "Needs verification" ? "On hold" : stage}</span>{view === "all" && stageFilter === stage ? <span className="vl-menuDot" /> : null}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>

                <div className="vl-barRight">
                  {showAdminTools ? (
                    <button type="button" className="vl-pill" disabled={!workspaceContext || autopilotBusy}
                      onClick={() => { if (serusIsRunning) void stopAllOutreach(); else void resumeOutreach(); }}>
                      {autopilotBusy ? "Working…" : serusIsRunning ? "Stop outreach" : "Resume outreach"}
                    </button>
                  ) : null}
                  <div className="vl-menuWrap"
                    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setSerusSourceMenuOpen(false); }}>
                    <button type="button" className="vl-pill" aria-haspopup="menu" aria-expanded={serusSourceMenuOpen} onClick={() => setSerusSourceMenuOpen((v) => !v)}>
                      {leadSource === "all" ? "All channels" : leadSource === "linkedin" ? "LinkedIn" : leadSource === "reddit" ? "Reddit" : "X"}
                      <VlUpDown />
                    </button>
                    {serusSourceMenuOpen ? (
                      <div className="vl-menu vl-menuRight" role="menu">
                        <div className="vl-menuGroup">
                          {(["all", "linkedin", "reddit", "x"] as const).filter((source) => source === "all" || visibleLeadSources.includes(source)).map((source) => (
                            <button type="button" key={source} role="menuitem" className="vl-menuItem"
                              onClick={() => { setLeadSource(source); setView("all"); setStageFilter("All stages"); setSerusSourceMenuOpen(false); }}>
                              <span>{source === "all" ? "All channels" : source === "linkedin" ? "LinkedIn" : source === "reddit" ? "Reddit" : "X"}</span>
                              {leadSource === source ? <span className="vl-menuDot" /> : null}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                  <button type="button" className="vl-pill" onClick={() => setLeadSort((v) => (v === "latest" ? "oldest" : "latest"))}>
                    {leadSort === "latest" ? "Newest" : "Oldest"}
                    <VlUpDown />
                  </button>
                  <div className="vl-menuWrap">
                    <button type="button" className={`vl-round ${leadSearchOpen || query ? "is-on" : ""}`} aria-label="Search leads" aria-expanded={leadSearchOpen}
                      onClick={() => setLeadSearchOpen((v) => !v)}>
                      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#999" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M1 3H15M3 8H13M5 13H11" /></svg>
                    </button>
                    {leadSearchOpen ? (
                      <div className="vl-menu vl-menuRight vl-searchMenu">
                        <div className="vl-menuGroup">{searchInput}</div>
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>

              {excludeLeadError ? (
                <div className="leads-exclude-error">
                  {excludeLeadError}
                </div>
              ) : null}

              <div className="list-root vl-table">
                {filteredLeads.length ? (
                  <div className="vl-thead" aria-hidden="true">
                    <span>Name</span>
                    <span className="vl-cTitle">Title</span>
                    <span className="vl-cCompany">Company</span>
                    <span className="vl-cLoc">Location</span>
                    <span className="vl-c2">Channel</span>
                    <span className="vl-c3">Status</span>
                    <span className="vl-c4">Found</span>
                  </div>
                ) : null}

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
                  onExclude={(lead) =>
                    void excludeLeadFromOutreach(lead)
                  }
                  onSendRequest={(lead) =>
                    void sendRequestToLead(lead)
                  }
                  excludingLeadId={excludingLeadId}
                  requestingLeadId={requestingLeadId}
                  showActions={showAdminTools}
                  onCustomerRemove={showAdminTools ? undefined : (lead) => void customerRemoveLead(lead)}
                  automaticOutreach={leadApprovalState.mode === "automatic"}
                />

                <LeadSection
                  title="Earlier"
                  leads={earlier}
                  onOpen={(lead) =>
                    setSelectedLeadId(
                      lead.id,
                    )
                  }
                  onExclude={(lead) =>
                    void excludeLeadFromOutreach(lead)
                  }
                  onSendRequest={(lead) =>
                    void sendRequestToLead(lead)
                  }
                  excludingLeadId={excludingLeadId}
                  requestingLeadId={requestingLeadId}
                  showActions={showAdminTools}
                  onCustomerRemove={showAdminTools ? undefined : (lead) => void customerRemoveLead(lead)}
                  automaticOutreach={leadApprovalState.mode === "automatic"}
                />

                {filteredLeads.length ===
                0 ? (
                  <div className="empty-state">
                    No leads found
                  </div>
                ) : null}
              </div>
            </section>
            <aside className="serus-sidebar vl-aside" aria-label="Outreach controls">
              {showAdminTools ? <details className="serus-outreach-controls" ref={outreachControlsRef}>
                <summary>Outreach controls</summary>
                {platformConnections.linkedin === true ? (
                  <section className="serus-invite-settings" aria-label="LinkedIn invitation note setting">
                    <div className="serus-invite-settings-title">Connection request notes</div>
                    <p>{linkedInInviteMode === "with_note"
                      ? "Enabled for this customer base. Pending invitations will include the saved note."
                      : "Disabled for this customer base. Pending and future invitations will have no note."}</p>
                    {(() => {
                      if (linkedInInviteMode !== "with_note") return null;
                      const a = linkedInNoteAllowance;
                      const now = new Date();
                      const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
                      const suppressed = Boolean(a?.suppressedUntilMs && a.suppressedUntilMs > Date.now());
                      if (suppressed) {
                        const until = new Date(a!.suppressedUntilMs!).toLocaleDateString([], { month: "short", day: "numeric" });
                        return (
                          <p style={{ color: "#9a5700" }}>
                            LinkedIn&apos;s monthly note allowance is used up. Requests keep going out without a note until {until}, then the saved note is used again automatically.
                          </p>
                        );
                      }
                      if (a?.budget && a.month === month) {
                        return <p>Notes sent this month: {a.usedThisMonth ?? 0} of {a.budget}. After that, requests go out without a note until next month.</p>;
                      }
                      return null;
                    })()}
                    <button
                      type="button"
                      className="serus-invite-save"
                      disabled={!workspaceContext || updatingInviteMode}
                      onClick={() => void chooseLinkedInInviteMode(
                        linkedInInviteMode === "with_note" ? "without_note" : "with_note"
                      )}
                    >
                      {updatingInviteMode ? "Saving…" : linkedInInviteMode === "with_note"
                        ? "Disable invitation notes" : "Enable invitation notes"}
                    </button>
                    {linkedinRequestNotice ? <p className="serus-invite-success" role="status">{linkedinRequestNotice}</p> : null}
                    {linkedinRequestError ? <p className="serus-invite-error" role="alert">{linkedinRequestError}</p> : null}
                  </section>
                ) : null}
                {/* Keep the message editable when invitation notes are enabled. */}
                {showAdminTools && linkedInInviteMode === "with_note" && platformConnections.linkedin === true ? (
                  <section className="serus-invite-settings" aria-label="LinkedIn invitation template">
                    <div className="serus-invite-settings-title">Invitation template</div>
                    <p>Applies to new LinkedIn invitations sent with a message. Individual lead notes take precedence.</p>
                    <div className="serus-invite-settings-fields">
                      <input
                        id="workspace-invite-template"
                        value={displayedInviteTemplate}
                        onChange={(event) => { setTemplateDraft(event.target.value); setTemplateNotice(""); }}
                        placeholder="Hi {firstName}, would love to connect!"
                        maxLength={120}
                        aria-label="LinkedIn invitation message template"
                      />
                      <button type="button" className="serus-invite-save"
                        onClick={() => void saveWorkspaceInvitationTemplate()}
                        disabled={!templateDirty || savingTemplate || !displayedInviteTemplate.trim()}>
                        {savingTemplate ? "Saving…" : "Save template"}
                      </button>
                    </div>
                    {templateNotice ? <p className={templateNotice.startsWith("Saved") ? "serus-invite-success" : "serus-invite-error"}>{templateNotice}</p> : null}
                  </section>
                ) : null}
              <div
                className="leads-section-heading"
              >
                <div>
                  <h2 className="leads-list-title">
                    <Users size={16} strokeWidth={1.7} aria-hidden="true" style={{ color: "#71717a" }} />
                    All leads
                    <span className="leads-list-count">
                      {filteredLeads.length}
                    </span>
                  </h2>
                  <p className="leads-list-subtitle">
                    Imported prospects and outreach progress, newest first.
                  </p>
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 12,
                  }}
                >

                  {showAdminTools ? (
                  <>
                  {/* Request type only matters when LinkedIn is connected. */}
                  {platformConnections.linkedin === true ? (
                  <div className="linkedin-request-dropdown" ref={linkedinInviteDropdownRef}>
                    <button
                      type="button"
                      className="linkedin-request-dropdown-trigger"
                      aria-label="LinkedIn connection request type"
                      aria-haspopup="menu"
                      aria-expanded={linkedinInviteDropdownOpen}
                      aria-controls="linkedin-invitation-options"
                      disabled={sendingAllLinkedInRequests || Boolean(requestingLeadId) || updatingInviteMode}
                      onClick={() => setLinkedinInviteDropdownOpen((open) => !open)}
                    >
                      <span>{linkedInInviteMode === "with_note" ? "Request with message" : "Request without message"}</span>
                      <ChevronDown size={14} strokeWidth={1.8} aria-hidden="true" />
                    </button>
                    {linkedinInviteDropdownOpen ? (
                      <div
                        id="linkedin-invitation-options"
                        className="linkedin-request-dropdown-menu"
                        role="menu"
                        aria-label="Connection request type"
                      >
                        <button
                          type="button"
                          role="menuitemradio"
                          aria-checked={linkedInInviteMode === "without_note"}
                          className="linkedin-request-dropdown-option"
                          onClick={() => void chooseLinkedInInviteMode("without_note")}
                        >
                          Request without message
                          {linkedInInviteMode === "without_note" ? <Check size={15} strokeWidth={2} aria-hidden="true" /> : null}
                        </button>
                        <button
                          type="button"
                          role="menuitemradio"
                          aria-checked={linkedInInviteMode === "with_note"}
                          className="linkedin-request-dropdown-option"
                          onClick={() => void chooseLinkedInInviteMode("with_note")}
                        >
                          Request with message
                          {linkedInInviteMode === "with_note" ? <Check size={15} strokeWidth={2} aria-hidden="true" /> : null}
                        </button>
                      </div>
                    ) : null}
                  </div>
                  ) : null}

                  {SHOW_MANUAL_OUTREACH_CONTROLS ? (
                  <button
                    type="button"
                    className="lead-request-button"
                    style={{ height: 38, padding: "0 16px", fontSize: 13 }}
                    disabled={
                      !workspaceContext ||
                      sendingAllLinkedInRequests ||
                      Boolean(requestingLeadId) ||
                      linkedInLeadsReadyForRequest.length === 0 && autoRequestQueueActive
                    }
                    onClick={() => void sendRequestsToAllLinkedInLeads()}
                    title="Send a LinkedIn connection request to everyone in this list who hasn't been contacted yet"
                  >
                    {sendingAllLinkedInRequests
                      ? "Working…"
                      : autoRequestQueueActive
                        ? linkedInLeadsReadyForRequest.length > 0
                          ? `Add unsent leads (${linkedInLeadsReadyForRequest.length})`
                          : `Auto sending on (${queuedLinkedInLeadCount})`
                        : `Send request to all (${linkedInLeadsReadyForRequest.length})`}
                  </button>
                  ) : null}

                  {showAdminTools ? (
                  <button
                    type="button"
                    className="lead-request-button"
                    style={{ height: 38, padding: "0 16px", fontSize: 13 }}
                    disabled={
                      !workspaceContext ||
                      sendingAllRedditDms ||
                      outreachAutopilot.emergencyStopped === true ||
                      redditLeadsReadyForDm.length === 0
                    }
                    onClick={() => void sendDmToAllRedditLeads()}
                    title="DM everyone on Reddit in this list who hasn't been messaged yet: first now, then one every ~30 minutes"
                  >
                    {sendingAllRedditDms
                      ? "Working…"
                      : `Send DM to all (${redditLeadsReadyForDm.length})`}
                  </button>
                  ) : null}

                  {showAdminTools && queuedRedditDmCount > 0 ? (
                    <button
                      type="button"
                      className="lead-request-button"
                      style={{ height: 38, padding: "0 16px", fontSize: 13 }}
                      disabled={sendingAllRedditDms}
                      onClick={() => void cancelRedditDmQueueClick()}
                      title="Stop sending the queued Reddit DMs"
                    >
                      {queuedRedditDmCount} DMs queued · Stop
                    </button>
                  ) : null}

                  {showAdminTools && redditSenderState.lastError ? (
                    <span
                      style={{ color: "#b45309", fontSize: 12, alignSelf: "center", maxWidth: 410 }}
                      title={redditSenderState.lastError}
                    >
                      Reddit sender: {redditSenderState.lastReason || "error"}. {redditSenderState.lastError}
                    </span>
                  ) : null}

                  {autoRequestQueueActive && linkedInQueueHealth?.hasQueue === false ? (
                    <span style={{ color: "#b45309", fontSize: 12, alignSelf: "center" }}>
                      LinkedIn auto requests enabled, but no queue exists. Restart automatic requests.
                    </span>
                  ) : autoRequestQueueActive && linkedInQueueHealthError ? (
                    <span style={{ color: "#b45309", fontSize: 12, alignSelf: "center" }}
                      title={linkedInQueueHealthError}>
                      LinkedIn queue status unavailable. Check Firebase functions.
                    </span>
                  ) : linkedInQueueHealth?.overdue ? (
                    <span style={{ color: "#b45309", fontSize: 12, alignSelf: "center" }}
                      title={linkedInQueueHealth.lastError || "The queue is past its scheduled sending time. Check the Firebase scheduled worker."}>
                      LinkedIn queue overdue{linkedInQueueHealth.lastError ? `: ${linkedInQueueHealth.lastError}` : ". Check Firebase scheduler."}
                    </span>
                  ) : linkedInQueueHealth?.lastError ? (
                    <span style={{ color: "#b45309", fontSize: 12, alignSelf: "center" }}>
                      LinkedIn queue: {linkedInQueueHealth.lastError}
                    </span>
                  ) : null}
                  {!SHOW_MANUAL_OUTREACH_CONTROLS && linkedInQueueHealth?.hasQueue ? (
                    <span style={{ fontSize: 13, alignSelf: "center", color: "#555" }}>
                      Sending automatically · {linkedInQueueHealth.pendingCount ?? 0} queued
                      {linkedInQueueHealth.nextAtMs
                        ? ` · next ${new Date(linkedInQueueHealth.nextAtMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                        : ""}
                    </span>
                  ) : null}
                  {SHOW_MANUAL_OUTREACH_CONTROLS && (autoRequestQueueActive || queuedLinkedInLeadCount > 0 || linkedInQueueHealth?.hasQueue) ? (
                    <button
                      type="button"
                      className="lead-request-button"
                      style={{ height: 38, padding: "0 16px", fontSize: 13 }}
                      disabled={sendingAllLinkedInRequests}
                      onClick={() => void cancelLinkedInRequestQueue()}
                      title="Stop sending the queued requests"
                    >
                      {autoRequestQueueActive
                        ? `Auto requests on · ${linkedInQueueHealth?.pendingCount ?? queuedLinkedInLeadCount} queued · Stop`
                        : `${linkedInQueueHealth?.pendingCount ?? queuedLinkedInLeadCount} queued · Stop`}
                    </button>
                  ) : null}</>
                  ) : null}
                </div>
              </div>

              </details> : null}
            </aside>
          </div>
          <section className={`serus-diagnostics vl-diag${showAdminTools ? "" : " is-customer"}`} aria-label="Campaign diagnostics">
            <div className="serus-diagnostics-header">
              <div className="serus-diagnostics-title-area">
                <h2>Campaign diagnostics</h2>
                <p>{showAdminTools
                  ? "Monitor delivery, queue activity and customer approvals."
                  : "See how your outreach is progressing and review the results in Insights."}</p>
              </div>
              <div className="serus-diagnostics-actions">
                {showAdminTools ? (
                  <button type="button" className="serus-diagnostics-primary"
                    onClick={() => {
                      const controls = outreachControlsRef.current;
                      if (!controls) return;
                      controls.open = true;
                      controls.scrollIntoView({ behavior: "smooth", block: "center" });
                    }}>
                    Outreach controls
                  </button>
                ) : (
                  <a className="serus-diagnostics-primary" href={`${routePrefix}/insights`}>
                    View insights
                  </a>
                )}
                <button type="button" className="serus-diagnostics-secondary"
                  aria-expanded={diagnosticsExpanded}
                  aria-controls="campaign-technical-diagnostics"
                  onClick={() => setDiagnosticsExpanded((value) => !value)}>
                  <Layers3 size={16} strokeWidth={1.8} aria-hidden="true" />
                  {diagnosticsExpanded ? "Hide details" : "View details"}
                </button>
              </div>
            </div>
            <div className="serus-diagnostics-status-row">
              <span className="serus-diagnostics-platform-icon" aria-hidden="true">
                {showAdminTools
                  ? (leadSource === "reddit" ? <RedditIcon /> : <LinkedInIcon />)
                  : <Users size={21} strokeWidth={1.8} />}
              </span>
              <div className="serus-diagnostics-status-text">
                <b>{showAdminTools
                  ? (leadSource === "reddit" ? "Reddit message queue" : "LinkedIn invitation queue")
                  : "Outreach progress"}</b>
                <small>{showAdminTools
                  ? (leadSource === "reddit"
                    ? `${queuedRedditDmCount} messages queued`
                    : `${linkedInQueueHealth?.pendingCount ?? 0} requests queued · ${linkedInQueueHealth?.sentCount ?? 0} sent`)
                  : `${serusInProgress} in progress · ${serusReached} contacted`}</small>
              </div>
              <div className="serus-diagnostics-trailing">
                <span className="serus-diagnostics-channel-pill">{leadSource === "all" ? "All channels" : leadSource === "reddit" ? "Reddit" : leadSource === "x" ? "X" : "LinkedIn"}</span>
                {showAdminTools ? (
                  <span className={`serus-diagnostics-stage-pill ${outreachAutopilot.emergencyStopped ? "paused" : leadSource === "reddit" ? (redditSenderState.lastError ? "error" : redditQueueInfo.running ? "running" : "waiting") : (linkedInQueueHealthError || linkedInQueueHealth?.overdue || linkedInQueueHealth?.pausedForLimit ? "error" : linkedInQueueHealth?.hasQueue ? "running" : "waiting")}`}>
                    {outreachAutopilot.emergencyStopped ? "Paused" : leadSource === "reddit" ? (redditSenderState.lastError ? "Needs attention" : redditQueueInfo.running ? "Running" : "Waiting") : (linkedInQueueHealthError || linkedInQueueHealth?.overdue || linkedInQueueHealth?.pausedForLimit ? "Needs attention" : linkedInQueueHealth?.hasQueue ? "Running" : "Waiting")}
                  </span>
                ) : (
                  <span className={`serus-diagnostics-stage-pill ${serusInProgress > 0 || serusReached > 0 ? "running" : serusNotSent > 0 ? "waiting" : "paused"}`}>
                    {serusInProgress > 0 ? "In progress" : serusReached > 0 ? "Contacted" : serusNotSent > 0 ? "Not sent" : "No leads"}
                  </span>
                )}
              </div>
            </div>
            <div className="serus-diagnostics-next">
              <Clock3 size={15} strokeWidth={1.7} aria-hidden="true" />
              {!showAdminTools ? (
                <span>Leads tracked: <strong>{serusTotal} · {serusNotSent} not sent</strong></span>
              ) : outreachAutopilot.emergencyStopped ? (
                <span>Outreach paused. Resume from Outreach controls.</span>
              ) : leadSource === "reddit" ? (
                <span>Next Reddit message: <strong>{queuedRedditDmCount > 0 && redditQueueInfo.nextDmAtMs
                  ? new Date(redditQueueInfo.nextDmAtMs).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
                  : queuedRedditDmCount > 0 ? "Awaiting schedule" : "Not scheduled"}</strong></span>
              ) : (
                <span>Next LinkedIn request: <strong>{linkedInQueueHealth?.pendingCount && linkedInQueueHealth?.nextAtMs
                  ? new Date(linkedInQueueHealth.nextAtMs).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
                  : linkedInQueueHealth?.pendingCount ? "Awaiting schedule" : "Not scheduled"}</strong></span>
              )}
            </div>
            {diagnosticsExpanded ? <div className="serus-diagnostics-body" id="campaign-technical-diagnostics">
            {!showAdminTools ? (
              <div className="serus-customer-progress" aria-label="Outreach status breakdown">
                <div><span>Not sent</span><strong>{serusNotSent}</strong></div>
                <div><span>In progress</span><strong>{serusInProgress}</strong></div>
                <div><span>Contacted</span><strong>{serusReached}</strong></div>
                <p>Visit Insights to review results and responses from your outreach.</p>
              </div>
            ) : null}
            {showAdminTools ? <>
            {/* Admin: show the selected channel's actual outreach queue status. */}
            {showAdminTools && workspaceContext && leadSource === "reddit" ? (() => {
              const ago = (ms?: number) => {
                if (!ms) return "never";
                const mins = Math.max(0, Math.round((Date.now() - ms) / 60000));
                if (mins < 1) return "just now";
                if (mins < 60) return `${mins} min ago`;
                if (mins < 48 * 60) return `${Math.round(mins / 60)} h ago`;
                return `${Math.round(mins / 1440)} d ago`;
              };
              const at = (ms?: number) => ms
                ? new Date(ms).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
                : "—";
              // Use actual Reddit lead records, never the LinkedIn request queue.
              const redditSent = enrichedLeads.filter((lead) => {
                if ((lead.platform || "reddit").toLowerCase() !== "reddit") return false;
                const stage = displayStage(lead.stage);
                return lead.outreachSentAtMs > 0 ||
                  ["Sent", "Replied", "Interested", "Meeting"].includes(stage) ||
                  ["sent", "dm_sent", "message_sent", "replied", "interested", "qualified", "meeting"].includes(lead.outreachStatus);
              });
              const lastSentAtMs = redditSent.reduce(
                (latest, lead) => Math.max(latest, lead.outreachSentAtMs || 0), 0,
              );
              const queued = queuedRedditDmCount;
              const status = outreachAutopilot.emergencyStopped
                ? { color: "#6b6b6b", text: "Reddit outreach stopped." }
                : redditSenderState.lastError && queued && redditSenderState.lastSent === false &&
                  (redditSenderState.lastCheckedAtMs || 0) >= lastSentAtMs
                  ? { color: "#d98a00", text: `Reddit sender reported an error: ${redditSenderState.lastError}` }
                  : queued > 0 && redditQueueInfo.running
                    ? { color: "#2f9e5b", text: "Sending Reddit DMs" }
                    : queued > 0
                      ? { color: "#d98a00", text: "Reddit DMs queued. Waiting for the next sender check." }
                      : redditSent.length > 0
                        ? { color: "#2f9e5b", text: "No Reddit DMs currently queued." }
                        : { color: "#b5b5b5", text: "Reddit outreach not started. Press Start outreach to begin." };
              return (
                <div style={{ background: "#f6f6f6", borderRadius: 14, padding: "16px 20px", margin: "0 0 24px", fontSize: 13 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 600, fontSize: 15, color: "#000" }}>
                    <span style={{ width: 10, height: 10, borderRadius: 999, background: status.color, flexShrink: 0, boxShadow: `0 0 0 4px ${status.color}22` }} />
                    {status.text}
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 24px", marginTop: 10, color: "#5e5e5e" }}>
                    <span>Queued DMs: <b style={{ color: "#111" }}>{queued}</b></span>
                    <span>Next DM: <b style={{ color: "#111" }}>{queued ? at(redditQueueInfo.nextDmAtMs) : "—"}</b></span>
                    <span>Last sent: <b style={{ color: "#111" }}>{lastSentAtMs ? ago(lastSentAtMs) : redditSent.length ? "time unavailable" : "never"}</b></span>
                    <span>Total sent: <b style={{ color: "#111" }}>{redditSent.length}</b></span>
                    <span>Sender checked: <b style={{ color: "#111" }}>{ago(redditSenderState.lastCheckedAtMs)}</b></span>
                  </div>
                </div>
              );
            })() : null}

            {/* Preserve the existing LinkedIn status box when not viewing Reddit. */}
            {showAdminTools && workspaceContext && leadSource !== "reddit" ? (() => {
              const ago = (ms?: number) => {
                if (!ms) return "never";
                const mins = Math.round((Date.now() - ms) / 60000);
                if (mins < 1) return "just now";
                if (mins < 60) return `${mins} min ago`;
                if (mins < 48 * 60) return `${Math.round(mins / 60)} h ago`;
                return `${Math.round(mins / 1440)} d ago`;
              };
              const at = (ms?: number) => ms
                ? new Date(ms).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
                : "—";
              const h = linkedInQueueHealth || {};
              const status = outreachAutopilot.emergencyStopped
                ? { color: "#6b6b6b", text: "Stopped. Nothing is sent until you press Resume outreach." }
                : linkedInQueueHealthError
                  ? { color: "#d14343", text: `Can't read the queue: ${linkedInQueueHealthError}` }
                  : h.overdue
                      ? { color: "#d14343", text: `Queue overdue, the scheduler isn't sending.${h.lastError ? ` Last error: ${h.lastError}` : ""}` }
                      : h.pausedForLimit
                        ? { color: "#d98a00", text: "Paused: LinkedIn invitation limit reached. Retry scheduled automatically." }
                        : h.lastError && h.pendingCount
                          ? { color: "#d98a00", text: `Last attempt failed: ${h.lastError}` }
                          : h.hasQueue && h.pendingCount
                              ? { color: "#2f9e5b", text: "Sending" }
                              : h.hasQueue
                                ? { color: "#2f9e5b", text: "Outreach queue running" }
                                : { color: "#b5b5b5", text: "Not started. Press Start outreach to begin." };
              return (
                <div style={{ background: "#f6f6f6", borderRadius: 14, padding: "16px 20px", margin: "0 0 24px", fontSize: 13 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 600, fontSize: 15, color: "#000" }}>
                    <span style={{ width: 10, height: 10, borderRadius: 999, background: status.color, flexShrink: 0, boxShadow: `0 0 0 4px ${status.color}22` }} />
                    {status.text}
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 24px", marginTop: 10, color: "#5e5e5e" }}>
                    <span>Queued: <b style={{ color: "#111" }}>{h.pendingCount ?? 0}</b></span>
                    {h.hasQueue ? (
                      <span>Queued request type: <b style={{ color: "#111" }}>
                        {h.requestNoteMode === "with_note"
                          ? (linkedInNoteAllowance?.suppressedUntilMs && linkedInNoteAllowance.suppressedUntilMs > Date.now()
                            ? "With message (note allowance used, sending without until reset)"
                            : "With message")
                          : h.requestNoteMode === "without_note" ? "Without message" : "Unknown"}
                      </b></span>
                    ) : null}
                    <span>Next request: <b style={{ color: "#111" }}>{h.hasQueue && h.pendingCount ? at(h.nextAtMs) : "—"}</b></span>
                    <span>Last sent: <b style={{ color: "#111" }}>{ago(h.lastSuccessfulSentAtMs)}</b></span>
                    <span>Total sent: <b style={{ color: "#111" }}>{h.sentCount ?? 0}</b></span>
                    <span>Scheduler checked: <b style={{ color: "#111" }}>{ago(h.lastWorkerCheckAtMs)}</b></span>
                  </div>
                  {h.hasQueue && h.requestNoteMode && h.requestNoteMode !== linkedInInviteMode ? (
                    <div style={{ marginTop: 11, fontSize: 12, color: "#9a5700", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                      The existing queue still uses {h.requestNoteMode === "with_note" ? "messages" : "no messages"},
                      but your dropdown is set to {linkedInInviteMode === "with_note" ? "messages" : "no messages"}.
                      <button type="button" onClick={() => void chooseLinkedInInviteMode(linkedInInviteMode)}
                        disabled={updatingInviteMode}
                        style={{ border: "1px solid #e0b56b", borderRadius: 8, padding: "5px 9px", background: "#fff", fontWeight: 600, cursor: "pointer" }}>
                        {updatingInviteMode ? "Updating…" : "Apply dropdown setting to queued requests"}
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })() : null}

            {/* Customers don't see the autopilot status line. */}
            {/* The grey status box already shows "Stopped", so no red banner here. */}
            {!showAdminTools || outreachAutopilot.emergencyStopped ? null : autopilotOn && autopilotStatusLine ? (
              <div className="leads-request-notice">
                Autopilot: {autopilotStatusLine}
                {outreachAutopilot.platforms?.reddit?.status === "waiting_for_queue" &&
                redditSenderState.lastCheckedAtMs ? (
                  <div style={{ marginTop: 4, color: redditSenderState.lastSent ? undefined : "#b7791f" }}>
                    Reddit sender, last try{" "}
                    {Math.max(0, Math.round((Date.now() - redditSenderState.lastCheckedAtMs) / 60000))} min ago:{" "}
                    {redditSenderState.lastSent
                      ? "sent"
                      : `${redditSenderState.lastReason || "nothing sent"}${
                          redditSenderState.lastError
                            ? ` (${String(redditSenderState.lastError).slice(0, 160)})`
                            : ""
                        }`}
                  </div>
                ) : null}
              </div>
            ) : !autopilotOn && outreachAutopilot.finishReason === "30_days_finished" ? (
              <div className="leads-request-notice">
                Autopilot finished its 30 days. Already-queued people keep receiving messages.
              </div>
            ) : null}

            {/* Status / error lines are for the Bantico team only. Customers
                never see run diagnostics or errors. */}
            {showAdminTools ? (
              <>
            {autopilotError ? (
              <div className="leads-discovery-error">{autopilotError}</div>
            ) : null}

            {regenerateAllNotice ? (
              <div className="leads-request-notice">
                {regenerateAllNotice}
              </div>
            ) : null}

            {deleteAllLeadsError ? (
              <div className="leads-discovery-error">
                {deleteAllLeadsError}
              </div>
            ) : null}

            {deleteAllLeadsNotice ? (
              <div
                className="leads-request-notice"
                style={{ display: "flex", alignItems: "center", gap: 8 }}
              >
                {deletingAllLeads ? (
                  <RefreshCw
                    size={13}
                    strokeWidth={1.8}
                    className="animate-spin"
                    style={{ flexShrink: 0 }}
                  />
                ) : null}
                <span>{deleteAllLeadsNotice}</span>
              </div>
            ) : null}

            {verifyExclusionsError ? (
              <div className="leads-discovery-error">{verifyExclusionsError}</div>
            ) : null}

            {verifyExclusionsNotice ? (
              <div
                className="leads-request-notice"
                style={{ display: "flex", alignItems: "center", gap: 8 }}
              >
                {verifyingExclusions ? (
                  <RefreshCw
                    size={13}
                    strokeWidth={1.8}
                    className="animate-spin"
                    style={{ flexShrink: 0 }}
                  />
                ) : null}
                <span>{verifyExclusionsNotice}</span>
              </div>
            ) : null}

            {cleanListError ? (
              <div className="leads-discovery-error">{cleanListError}</div>
            ) : null}

            {cleanListNotice ? (
              <div
                className="leads-request-notice"
                style={{ display: "flex", alignItems: "center", gap: 8 }}
              >
                {cleaningList ? (
                  <RefreshCw size={13} strokeWidth={1.8} className="animate-spin" style={{ flexShrink: 0 }} />
                ) : null}
                <span>{cleanListNotice}</span>
              </div>
            ) : null}

            {removeInactiveError ? (
              <div className="leads-discovery-error">{removeInactiveError}</div>
            ) : null}

            {removeInactiveNotice ? (
              <div className="leads-request-notice">{removeInactiveNotice}</div>
            ) : null}

            {linkedinRequestError ? (
              <div className="leads-discovery-error">
                {linkedinRequestError}
              </div>
            ) : linkedinRequestNotice ? (
              <div className="leads-request-notice">
                {linkedinRequestNotice}
              </div>
            ) : null}

            {leadDiscoveryError ? (
              <div className="leads-discovery-error">
                {leadDiscoveryError}
              </div>
            ) : null}

            {leadDiscoveryNotice && !leadDiscoveryError ? (
              <div className="leads-request-notice">
                {leadDiscoveryNotice}
              </div>
            ) : null}

            {messageRefreshError ? (
              <div className="leads-discovery-error">
                {messageRefreshError}
              </div>
            ) : null}
              </>
            ) : null}

            </> : null}
            </div> : null}
          </section>
          </main>
        </div>
      </div>

      {importOpen ? (
        <div
          className="prospect-import-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (
              event.target ===
              event.currentTarget
            ) {
              setImportOpen(false);
            }
          }}
        >
          <div
            className="prospect-import-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="prospect-import-title"
          >
            <div className="prospect-import-header">
              <div>
                <h2
                  id="prospect-import-title"
                  className="prospect-import-title"
                >
                  Import prospects
                </h2>

                <p className="prospect-import-subtitle">
                  "Paste a list of people or upload a CSV. SDRs manage the list; Bantico tracks outreach."
                </p>
              </div>

              <button
                type="button"
                className="prospect-import-close"
                onClick={() =>
                  setImportOpen(false)
                }
                aria-label="Close import"
              >
                ×
              </button>
            </div>

            <div className="prospect-import-body">
              <div className="prospect-import-field">
                <label className="prospect-import-label">List name</label>
                <input className="prospect-import-input" value={importListName}
                  onChange={(event) => setImportListName(event.target.value)}
                  placeholder="New York founders" />
              </div>
              <div className="prospect-import-field">
                <label className="prospect-import-label">Upload CSV / TSV / TXT</label>
                <input className="prospect-import-file" type="file"
                  accept=".csv,.tsv,.txt,text/plain,text/csv,text/tab-separated-values"
                  onChange={(event) => void handleImportFile(event)} />
              </div>
              <div className="prospect-import-field">
                <label className="prospect-import-label">Or paste prospects</label>
                <textarea className="prospect-import-textarea" value={importText}
                  onChange={(event) => { setImportText(event.target.value); setImportEnrichment(null); setImportError(""); }}
                  placeholder={"1. Rob Cheung\nCo-founder, Zo Computer.\nBrooklyn, NY · AI software.\n\n2. Jason Miller\nFounder & CEO, Foresight.\nNew York, NY · B2B software.\n\nOr paste CSV: Name,Title,Company,Location,LinkedIn URL,Notes"} />
              </div>
              <div className="prospect-import-preview">
                {`${manualPeople.length} prospect${manualPeople.length === 1 ? "" : "s"} ready · ${manualPeople.filter((p) => p.linkedinUrl).length} supplied LinkedIn URLs`}
              </div>
              <p className="prospect-import-subtitle">
                Saving does not require automatic qualification. Optional profile lookup only fetches profiles when you supply exact LinkedIn /in/ links.
              </p>
              <label className="prospect-import-check">
                <input type="checkbox" checked={importPreviouslyContacted}
                  onChange={(event) => setImportPreviouslyContacted(event.target.checked)} />
                <span>Already contacted outside Bantico</span>
              </label>
              {!importEnriching && importEnrichment ? (
                <div className="prospect-import-preview">{`${importEnrichment.people?.length || 0} of ${importEnrichment.requestedProfiles || manualPeople.filter((p) => p.linkedinUrl).length} LinkedIn profiles fetched`}</div>
              ) : null}
              {importEnriching ? <div className="prospect-import-preview">Fetching supplied LinkedIn profiles… You can import the list without waiting.</div> : null}
              {importError ? <div className="prospect-import-error">{importError}</div> : null}
            </div>

            <div className="prospect-import-footer">
              <button type="button" className="prospect-import-secondary"
                disabled={importSaving} onClick={() => setImportOpen(false)}>Cancel</button>
              <button type="button" className="prospect-import-enrich"
                disabled={importSaving || importEnriching || !workspaceContext || !manualPeople.some((p) => p.linkedinUrl)}
                onClick={() => void enrichImportProspects()}>
                {importEnriching ? "Fetching…" : "Fetch supplied LinkedIn profiles (optional)"}
              </button>
              <button type="button" className="prospect-import-primary"
                disabled={importSaving || !workspaceContext || manualPeople.length === 0}
                onClick={() => void importProspects()}>
                {importSaving ? "Importing…" : `Import ${manualPeople.length} prospects`}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {workspaceContext && showAdminTools ? (
        <LeadQualityReview
          open={qualityReviewOpen}
          onClose={() => setQualityReviewOpen(false)}
          organisationId={workspaceContext.organisationId}
          workspaceId={workspaceContext.workspaceId}
          leads={redditLeads}
        />
      ) : null}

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
        inviteMode={linkedInInviteMode}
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


export default function LeadsPage() {
  return <CustomerLeadsPage />;
}