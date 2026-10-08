"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { getFunctions, httpsCallable } from "firebase/functions";
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";

import { auth, db, functions } from "@/lib/firebaseClient";
import { useWorkspace } from "../../../WorkspaceContext";

type PlatformId = "reddit" | "linkedin" | "x";

type ConnectionResponse = {
  connected: boolean;
  accountId?: string | null;
  username?: string | null;
  name?: string | null;
  status?: string | null;
};

type StartConnectionResponse = {
  authUrl: string;
  profileId?: string;
};

type DisconnectResponse = {
  success: boolean;
  connected: boolean;
};

type Capability = {
  id: string;
  label: string;
  description: string;
};

type PlatformConfig = {
  id: PlatformId;
  name: string;
  logo: string;
  description: string;
  startFunction?: string;
  statusFunction?: string;
  disconnectFunction?: string;
  connectionAvailable?: boolean;
  capabilities: Capability[];
};

const PLATFORMS: Record<PlatformId, PlatformConfig> = {
  reddit: {
    id: "reddit",
    name: "Reddit",
    logo: "https://cdn.brandfetch.io/domain/reddit.com/fallback/lettermark/theme/dark/h/96/w/96/icon?c=1bfwsmEH20zzEfSNTed",
    description:
      "Bantico finds people asking for what you offer and starts conversations with them on Reddit.",
    startFunction: "startZernioRedditConnect",
    statusFunction: "getMyZernioRedditConnection",
    disconnectFunction: "disconnectMyZernioReddit",
    connectionAvailable: true,
    capabilities: [
      {
        id: "leadDiscovery",
        label: "Discover leads",
        description:
          "Find posts, comments, and people that match your target market and buying signals.",
      },
      {
        id: "dmOutreach",
        label: "Automate DMs",
        description:
          "Reach out to relevant prospects and continue conversations from Bantico.",
      },
      {
        id: "posts",
        label: "Automate posts",
        description:
          "Draft and publish relevant Reddit posts for campaigns and awareness.",
      },
      {
        id: "comments",
        label: "Automate comments",
        description:
          "Engage with relevant conversations and reply where your business can genuinely help.",
      },
      {
        id: "replyMonitoring",
        label: "Monitor replies",
        description:
          "Bring replies and active conversations back into Bantico for follow-up.",
      },
    ],
  },
  linkedin: {
    id: "linkedin",
    name: "LinkedIn",
    logo: "https://cdn.brandfetch.io/domain/linkedin.com/fallback/lettermark/theme/dark/h/96/w/96/icon?c=1bfwsmEH20zzEfSNTed",
    description:
      "Bantico finds decision-makers, sends connection requests and first messages, and follows up on LinkedIn.",
    startFunction: "connectLinkedInAccount",
    statusFunction: "getLinkedInAccountConnection",
    disconnectFunction: "disconnectLinkedInAccount",
    connectionAvailable: true,
    capabilities: [
      {
        id: "leadDiscovery",
        label: "Discover leads",
        description:
          "Find people and companies that match your ICP and current campaign targeting.",
      },
      {
        id: "connectionOutreach",
        label: "Connection outreach",
        description:
          "Send targeted connection outreach to relevant prospects.",
      },
      {
        id: "dmOutreach",
        label: "Automate messages",
        description:
          "Start personalized conversations with connected prospects.",
      },
      {
        id: "followUps",
        label: "Automate follow-ups",
        description:
          "Continue outreach automatically when a prospect has not replied yet.",
      },
      {
        id: "replyMonitoring",
        label: "Monitor replies",
        description:
          "Bring replies and active LinkedIn conversations back into Bantico.",
      },
    ],
  },
  x: {
    id: "x",
    name: "X",
    logo: "https://cdn.brandfetch.io/domain/x.com/fallback/lettermark/theme/dark/h/96/w/96/icon?c=1bfwsmEH20zzEfSNTed",
    description:
      "Bantico finds prospects showing intent on X and runs outreach to them for you.",
    startFunction: "startZernioXConnect",
    statusFunction: "getMyZernioXConnection",
    disconnectFunction: "disconnectMyZernioX",
    connectionAvailable: true,
    capabilities: [
      {
        id: "leadDiscovery",
        label: "Discover leads",
        description:
          "Find people and conversations that match your target market and current campaign targeting.",
      },
      {
        id: "dmOutreach",
        label: "Automate messages",
        description:
          "Reach out to relevant prospects and start conversations from Bantico.",
      },
      {
        id: "followUps",
        label: "Automate follow-ups",
        description:
          "Continue outreach automatically when a prospect has not replied yet.",
      },
      {
        id: "replyMonitoring",
        label: "Monitor replies",
        description:
          "Bring replies and active X conversations back into Bantico.",
      },
    ],
  },
};

const STYLES = `
@import url("https://fonts.googleapis.com/css2?family=Inter:wght@400..600&display=swap");
:root {
  --bi-bg:#fff;
  --bi-text:#171717;
  --bi-muted:#666;
  --bi-light:#8a8a8a;
  --bi-border:rgba(0,0,0,.095);
  --bi-border-strong:rgba(0,0,0,.16);
  --bi-surface:#f7f7f7;
  --bi-green:#24b47e;
  --bi-green-soft:#effaf5;
  --bi-red:#c43a3a;
  --bi-red-soft:#fff1f1;
}

* { box-sizing:border-box; }

.bi-page {
  min-height:100vh;
  width:100%;
  display:grid;
  grid-template-columns:256px minmax(0,1fr);
  background:var(--bi-bg);
  color:var(--bi-text);
  font-family:Inter,"Inter Fallback",-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;
  font-size:13px;
  line-height:1.4;
}

.bi-page a { color:inherit; text-decoration:none; }
.bi-page button { font:inherit; color:inherit; }

.bi-sidebar {
  position:sticky;
  top:0;
  align-self:start;
  height:100vh;
  border-right:1px solid var(--bi-border);
  background:#fff;
  overflow:hidden;
  padding-top:52px;
}

.bi-sidebar-title {
  height:48px;
  display:flex;
  align-items:center;
  padding:0 16px;
  border-bottom:1px solid var(--bi-border);
  font-weight:500;
}

.bi-nav {
  padding:12px;
  display:flex;
  flex-direction:column;
  gap:2px;
}

.bi-nav-label {
  padding:12px 8px 5px;
  color:#8b8b8b;
  font-size:10px;
  font-family:"SFMono-Regular",Consolas,"Liberation Mono",Menlo,monospace;
  letter-spacing:.08em;
}

.bi-nav-item {
  min-height:28px;
  display:flex;
  align-items:center;
  gap:8px;
  border-radius:4px;
  padding:0 8px;
  color:#565656;
}

.bi-nav-item:hover,
.bi-nav-item.active {
  background:#F7F7F7;
  color:#202020;
}

.bi-mini-logo {
  width:18px;
  height:18px;
  border:1px solid var(--bi-border);
  background:#fff;
  border-radius:4px;
  display:grid;
  place-items:center;
  overflow:hidden;
  flex:0 0 18px;
}

.bi-mini-logo img {
  width:12px;
  height:12px;
  object-fit:contain;
}

.bi-main {
  min-width:0;
  min-height:100vh;
  padding-top:52px;
  background:#fff;
}

.bi-breadcrumb {
  position:sticky;
  top:52px;
  z-index:15;
  height:48px;
  min-height:48px;
  padding:0 36px;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:20px;
  border-bottom:1px solid var(--bi-border);
  background:rgba(255,255,255,.96);
  backdrop-filter:blur(8px);
}

.bi-breadcrumb-left {
  display:flex;
  align-items:center;
  gap:8px;
  min-width:0;
  color:#777;
  font-size:12px;
}

.bi-breadcrumb-left strong {
  color:#252525;
  font-weight:500;
}

.bi-chevron {
  color:#aaa;
  font-size:15px;
}

.bi-status-pill,
.bi-official {
  display:inline-flex;
  align-items:center;
  justify-content:center;
  height:17px;
  padding:0 6px;
  border-radius:999px;
  border:1px solid;
  white-space:nowrap;
  font-size:9px;
  line-height:1;
  letter-spacing:.07em;
  font-weight:500;
  text-transform:uppercase;
}

.bi-status-pill.connected {
  color:#169b61;
  background:#effaf5;
  border-color:#5fc99b;
}

.bi-status-pill.disconnected {
  color:#c43a3a;
  background:#fff1f1;
  border-color:#e98b8b;
}

.bi-official {
  color:#666;
  background:#fff;
  border-color:var(--bi-border-strong);
}

.bi-top-action {
  height:27px;
  padding:0 11px;
  border:1px solid var(--bi-border-strong);
  border-radius:6px;
  background:#fff;
  font-size:12px;
  cursor:pointer;
  box-shadow:0 1px 1px rgba(0,0,0,.02);
}

.bi-top-action:hover { background:#fafafa; }
.bi-top-action:disabled { opacity:.55; cursor:default; }

.bi-header {
  padding:24px 40px 0;
  border-bottom:1px solid var(--bi-border);
}

.bi-header-main {
  display:flex;
  align-items:center;
  gap:14px;
}

.bi-logo {
  width:56px;
  height:56px;
  flex:0 0 56px;
  border:1px solid var(--bi-border);
  border-radius:8px;
  display:grid;
  place-items:center;
  background:#fff;
}

.bi-logo img {
  width:30px;
  height:30px;
  object-fit:contain;
}

.bi-header-copy {
  min-width:0;
  display:flex;
  flex-direction:column;
  gap:3px;
}

.bi-title-row {
  display:flex;
  align-items:center;
  gap:8px;
}

.bi-title-row h1 {
  margin:0;
  font-family:Manrope,Inter,sans-serif;
  font-size:22px;
  line-height:1.2;
  letter-spacing:-.025em;
  font-weight:500;
}

.bi-header-copy p {
  margin:0;
  color:var(--bi-muted);
  font-size:13px;
}

.bi-tabs {
  display:flex;
  gap:20px;
  margin-top:20px;
}

.bi-tab {
  position:relative;
  height:36px;
  border:0;
  background:transparent;
  color:#777;
  font-size:12px;
  cursor:pointer;
  padding:0;
}

.bi-tab.active {
  color:#171717;
}

.bi-tab.active:after {
  content:"";
  position:absolute;
  left:0;
  right:0;
  bottom:-1px;
  height:2px;
  border-radius:2px 2px 0 0;
  background:#171717;
}

.bi-content {
  width:100%;
  max-width:1128px;
  margin:0 auto;
  padding:36px 40px 56px;
  display:grid;
  grid-template-columns:minmax(0,760px) 220px;
  gap:36px;
  align-items:start;
}

.bi-content-main {
  min-width:0;
}

.bi-intro {
  margin:0 0 28px;
  color:#555;
  font-size:13px;
  line-height:1.5;
}

.bi-section {
  margin-top:28px;
}

.bi-section:first-child { margin-top:0; }

.bi-section h2 {
  margin:0;
  font-size:15px;
  font-weight:500;
}

.bi-section-copy {
  margin:4px 0 12px;
  color:#6a6a6a;
  font-size:12px;
}

.bi-card {
  overflow:hidden;
  border:1px solid var(--bi-border);
  border-radius:8px;
  background:#fff;
  box-shadow:0 1px 2px rgba(0,0,0,.04);
}

.bi-card-row {
  min-height:76px;
  padding:16px;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:24px;
  border-bottom:1px solid var(--bi-border);
}

.bi-card-row:last-child { border-bottom:0; }

.bi-card-row-copy {
  min-width:0;
  max-width:560px;
}

.bi-card-row-title {
  color:#222;
  font-size:13px;
  font-weight:500;
}

.bi-card-row-description {
  margin-top:3px;
  color:#6b6b6b;
  font-size:12px;
  line-height:1.45;
}

.bi-switch {
  width:44px;
  height:24px;
  flex:0 0 44px;
  position:relative;
  border:1px solid rgba(0,0,0,.14);
  border-radius:999px;
  background:#e9e9e9;
  padding:0;
  cursor:pointer;
  transition:background .18s,border-color .18s;
}

.bi-switch span {
  position:absolute;
  top:2px;
  left:2px;
  width:18px;
  height:18px;
  border-radius:50%;
  background:#fff;
  box-shadow:0 1px 3px rgba(0,0,0,.18);
  transition:transform .18s;
}

.bi-switch.on {
  background:#6DCC93;
  border-color:#6DCC93;
}

.bi-switch.on span {
  transform:translateX(20px);
}

.bi-switch:disabled {
  opacity:.45;
  cursor:not-allowed;
}

.bi-card-footer {
  min-height:50px;
  padding:12px 16px;
  display:flex;
  align-items:center;
  justify-content:flex-end;
  gap:8px;
  background:#fff;
}

.bi-disabled-warning {
  margin:14px 16px;
  padding:12px 14px;
  display:flex;
  align-items:flex-start;
  gap:10px;
  border:1px solid #F1C66D;
  border-radius:7px;
  background:#FFFBF3;
}

.bi-disabled-warning-icon {
  width:20px;
  height:20px;
  flex:0 0 20px;
  display:grid;
  place-items:center;
  border-radius:4px;
  background:#D97706;
  color:#fff;
  font-size:12px;
  font-weight:700;
  line-height:1;
}

.bi-disabled-warning-copy {
  min-width:0;
}

.bi-disabled-warning-title {
  color:#262626;
  font-size:12px;
  font-weight:600;
  line-height:1.35;
}

.bi-disabled-warning-text {
  margin-top:2px;
  color:#575757;
  font-size:12px;
  line-height:1.45;
}

.bi-button {
  height:28px;
  padding:0 11px;
  border:1px solid var(--bi-border-strong);
  border-radius:6px;
  background:#fff;
  font-size:12px;
  cursor:pointer;
}

.bi-button.primary {
  color:#171717;
  background:#fff;
  border-color:var(--bi-border-strong);
  box-shadow:0 1px 1px rgba(0,0,0,.02);
}

.bi-button.danger {
  color:#b73b3b;
}

.bi-button:hover { filter:brightness(.98); }
.bi-button:disabled { opacity:.5; cursor:default; }

.bi-account-card {
  margin-top:12px;
  padding:14px 16px;
  border:1px solid var(--bi-border);
  border-radius:8px;
  background:#fafafa;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:16px;
}

.bi-account-info {
  display:flex;
  align-items:center;
  gap:10px;
  min-width:0;
}

.bi-account-avatar {
  width:34px;
  height:34px;
  border-radius:7px;
  border:1px solid var(--bi-border);
  background:#fff;
  display:grid;
  place-items:center;
}

.bi-account-avatar img {
  width:20px;
  height:20px;
  object-fit:contain;
}

.bi-account-name {
  font-size:12px;
  font-weight:500;
  color:#222;
}

.bi-account-sub {
  margin-top:2px;
  color:#888;
  font-size:11px;
}

.bi-aside {
  position:sticky;
  top:72px;
  display:flex;
  flex-direction:column;
  gap:18px;
  font-size:12px;
}

.bi-meta-group {
  padding-bottom:16px;
  border-bottom:1px solid var(--bi-border);
}

.bi-meta-group:last-child { border-bottom:0; }

.bi-meta-item + .bi-meta-item { margin-top:13px; }

.bi-meta-label {
  color:#8a8a8a;
  font-family:"SFMono-Regular",Consolas,"Liberation Mono",Menlo,monospace;
  font-size:10px;
  letter-spacing:.08em;
  text-transform:uppercase;
}

.bi-meta-value {
  margin-top:4px;
  color:#292929;
  font-size:12px;
}

.bi-error {
  margin:0 0 16px;
  padding:10px 12px;
  border:1px solid #f0b7b7;
  border-radius:7px;
  color:#a83a3a;
  background:#fff6f6;
  font-size:12px;
}

.bi-loading {
  color:#888;
  font-size:12px;
}

.bi-settings-note {
  margin-bottom:18px;
  padding:12px 14px;
  border:1px solid var(--bi-border);
  border-radius:8px;
  background:#fafafa;
  color:#666;
  font-size:12px;
  line-height:1.5;
}

@media (max-width: 950px) {
  .bi-page { grid-template-columns:1fr; }
  .bi-sidebar { display:none; }
  .bi-content { grid-template-columns:1fr; padding-left:24px; padding-right:24px; }
  .bi-aside { position:static; }
  .bi-header { padding-left:24px; padding-right:24px; }
  .bi-breadcrumb { padding-left:24px; padding-right:24px; }
}


/* Layout fix: the old 52px global header is gone */
.bi-page { min-height:100vh; color:#1f1f28; font-size:14px; letter-spacing:normal; font-feature-settings:"kern" 1; }
.bi-sidebar { padding-top:0; background:#f9f9fc; border-right-color:#e7e7ef; }
.bi-sidebar-title { height:52px; border-bottom-color:#e7e7ef; font-size:14px; font-weight:550; color:#1f1f28; }
.bi-nav-item { min-height:32px; border-radius:6px; color:#636370; font-size:14px; }
.bi-nav-item:hover { background:#f0f0f5; color:#1f1f28; }
.bi-nav-item.active { background:#e7e7ef; color:#1f1f28; font-weight:550; }
.bi-nav-label { font-family:inherit; font-size:11px; letter-spacing:.02em; color:#8e8e9c; font-weight:475; }
.bi-mini-logo { border-color:#e7e7ef; border-radius:5px; }
.bi-main { padding-top:0; }
.bi-breadcrumb { top:0; height:52px; min-height:52px; border-bottom-color:#e7e7ef; }
.bi-breadcrumb-left { font-size:13px; color:#636370; }
.bi-breadcrumb-left strong { color:#1f1f28; font-weight:550; }

/* Plain tokens */
.bi-header { border-bottom-color:#e7e7ef; }
.bi-title-row h1 { font-family:inherit; font-size:24px; font-weight:475; letter-spacing:-.01em; color:#1f1f28; }
.bi-header-copy p, .bi-intro { color:#636370; font-size:14px; }
.bi-logo, .bi-account-avatar { border-color:#e7e7ef; border-radius:10px; }
.bi-tab { font-size:14px; color:#636370; }
.bi-tab.active { color:#1f1f28; font-weight:550; }
.bi-tab.active:after { background:#1f1f28; }
.bi-section h2 { font-size:16px; font-weight:550; color:#1f1f28; }
.bi-section-copy { color:#636370; font-size:13px; }
.bi-card {
  border:0;
  border-radius:10px;
  box-shadow:0px 0px 0px 1px #20272c14, 0px 1px 1px 0px #20272c14;
}
.bi-card-row { border-bottom-color:#e7e7ef; }
.bi-card-row-title { font-size:14px; font-weight:550; color:#1f1f28; }
.bi-card-row-description { color:#636370; font-size:13px; }
.bi-account-card { border:0; background:#f9f9fc; box-shadow:0px 0px 0px 1px #20272c0f; border-radius:10px; }
.bi-account-name { font-size:14px; font-weight:550; color:#1f1f28; }
.bi-account-sub { color:#8e8e9c; font-size:12px; }
.bi-button, .bi-top-action {
  height:30px;
  border:0;
  border-radius:6px;
  font-size:13px;
  font-weight:475;
  color:#1f1f28;
  background:#fff;
  box-shadow:0px 0px 0px 1px #20272c14, 0px 1px 1px 0px #20272c14;
}
.bi-button:hover, .bi-top-action:hover { background:#f9f9fc; filter:none; }
.bi-button.danger { color:#d1282d; }
.bi-status-pill, .bi-official { border:0; border-radius:6px; height:20px; padding:0 7px; font-size:11px; letter-spacing:0; text-transform:none; font-weight:475; }
.bi-status-pill.connected { color:#008046; background:#e2f9e8; }
.bi-status-pill.disconnected { color:#636370; background:#f0f0f5; }
.bi-official { color:#636370; background:#f0f0f5; }
.bi-meta-label { font-family:inherit; font-size:12px; letter-spacing:0; text-transform:none; color:#8e8e9c; }
.bi-meta-value { font-size:13px; color:#1f1f28; }
.bi-meta-group { border-bottom-color:#e7e7ef; }
.bi-settings-note { border:0; background:#f9f9fc; box-shadow:0px 0px 0px 1px #20272c0f; color:#636370; font-size:13px; }
.bi-switch { border:0; background:#e0e0e9; }
.bi-switch.on { background:#6DCC93; }
.bi-aside { top:72px; }

/* Uber-style (matches Integrations / Dashboard / Leads / Inbox / Insights) */
.bi-page { color:#000; font-size:14px; }
.bi-sidebar, .bi-sidebar-title { background:#fff; border-color:#eee; }
.bi-sidebar-title { height:60px; font-size:16px; font-weight:700; color:#000; padding:0 20px; }
.bi-nav { padding:12px; gap:4px; }
.bi-nav-item { min-height:38px; border-radius:999px; padding:0 12px; color:#5e5e5e; font-weight:500; }
.bi-nav-item:hover { background:#f3f3f3; color:#000; }
.bi-nav-item.active { background:#f3f3f3; color:#000; font-weight:600; }
.bi-nav-label { color:#8a8a8a; font-size:12px; font-weight:600; letter-spacing:0; padding:16px 12px 6px; }
.bi-mini-logo { border-color:#eee; border-radius:6px; }

.bi-breadcrumb { height:60px; min-height:60px; padding:0 40px; border-bottom-color:#eee; background:rgba(255,255,255,.96); }
.bi-breadcrumb-left { font-size:14px; color:#5e5e5e; }
.bi-breadcrumb-left a:hover { color:#000; }
.bi-breadcrumb-left strong { color:#000; font-weight:700; }

.bi-header { border-bottom:0; padding:40px 40px 0; max-width:1200px; margin:0 auto; }
.bi-header-main { gap:18px; }
.bi-logo { width:64px; height:64px; flex-basis:64px; border:0; background:#f3f3f3; border-radius:16px; }
.bi-logo img { width:32px; height:32px; }
.bi-title-row h1 { font-size:34px; line-height:1.15; font-weight:700; letter-spacing:-.02em; color:#000; }
.bi-header-copy p { color:#5e5e5e; font-size:15px; }
.bi-tabs { gap:8px; margin-top:28px; padding-bottom:20px; border-bottom:1px solid #eee; }
.bi-tab { height:38px; padding:0 16px; border-radius:999px; font-size:14px; font-weight:600; color:#5e5e5e; }
.bi-tab:hover { color:#000; }
.bi-tab.active { background:#f3f3f3; color:#000; font-weight:600; }
.bi-tab.active:after { display:none; }

.bi-content { max-width:1200px; padding:32px 40px 120px; grid-template-columns:minmax(0,1fr) 240px; gap:48px; }
.bi-intro { color:#5e5e5e; font-size:15px; line-height:1.55; max-width:680px; }
.bi-section { margin-top:40px; }
.bi-section h2 { font-size:22px; font-weight:700; color:#000; letter-spacing:-.01em; }
.bi-section-copy { color:#5e5e5e; font-size:14px; margin:6px 0 16px; }

.bi-card { border:1px solid #eee; border-radius:16px; box-shadow:none; }
.bi-card-row { min-height:84px; padding:20px 22px; border-bottom-color:#eee; }
.bi-card-row-title { font-size:15px; font-weight:700; color:#000; }
.bi-card-row-description { color:#5e5e5e; font-size:14px; line-height:1.5; }
.bi-account-card { border:0; box-shadow:none; background:#f6f6f6; border-radius:16px; padding:18px 20px; }
.bi-account-avatar { width:44px; height:44px; border:0; background:#fff; border-radius:12px; }
.bi-account-avatar img { width:22px; height:22px; }
.bi-account-name { font-size:15px; font-weight:700; color:#000; }
.bi-account-sub { color:#8a8a8a; font-size:13px; }

.bi-button, .bi-top-action { height:38px; padding:0 18px; border:0; border-radius:999px; box-shadow:none; background:#f3f3f3; color:#000; font-size:14px; font-weight:600; }
.bi-button:hover, .bi-top-action:hover { background:#e8e8e8; }
.bi-button.primary { background:#000; color:#fff; border:0; box-shadow:none; }
.bi-button.primary:hover { background:#222; }
.bi-button.danger { color:#000; }

.bi-status-pill, .bi-official { height:26px; padding:0 12px; border:0; border-radius:999px; font-size:12px; font-weight:600; text-transform:none; letter-spacing:0; }
.bi-status-pill.connected { background:#e9f8ef; color:#1f8a4c; }
.bi-status-pill.disconnected, .bi-official { background:#f3f3f3; color:#5e5e5e; }

.bi-switch { width:48px; height:28px; flex-basis:48px; border:0; background:#e2e2e2; }
.bi-switch span { width:22px; height:22px; top:3px; left:3px; box-shadow:0 1px 2px rgba(0,0,0,.15); }
.bi-switch.on { background:#6DCC93; }
.bi-switch.on span { transform:translateX(20px); }

.bi-disabled-warning { margin:0; border:0; border-top:1px solid #eee; border-radius:0; background:#fafafa; padding:16px 22px; }
.bi-disabled-warning-icon { background:#000; border-radius:50%; }
.bi-disabled-warning-title { font-size:14px; font-weight:700; color:#000; }
.bi-disabled-warning-text { font-size:13px; color:#5e5e5e; }
.bi-settings-note { border:0; box-shadow:none; background:#f6f6f6; border-radius:16px; padding:16px 20px; color:#5e5e5e; font-size:14px; }
.bi-error { border:0; background:#f6f6f6; color:#000; border-radius:12px; padding:12px 16px; font-size:14px; }
.bi-loading { color:#8a8a8a; font-size:14px; }

.bi-aside { top:84px; padding:20px; background:#f6f6f6; border-radius:16px; gap:16px; }
.bi-meta-group { border-bottom-color:#e6e6e6; }
.bi-meta-label { color:#8a8a8a; font-size:13px; font-weight:500; }
.bi-meta-value { color:#000; font-size:14px; font-weight:600; }

@media (max-width: 950px) {
  .bi-header, .bi-content { padding-left:16px; padding-right:16px; }
  .bi-breadcrumb { padding:0 16px; }
  .bi-content { grid-template-columns:1fr; }
}
`;

function getPlatformFromParam(value: string | string[] | undefined): PlatformConfig | null {
  const raw = Array.isArray(value) ? value[0] : value;
  const normalized = (raw || "").toLowerCase();
  if (
    normalized === "reddit" ||
    normalized === "linkedin" ||
    normalized === "x"
  ) {
    return PLATFORMS[normalized];
  }
  return null;
}

// The backend (lead discovery, connection requests, messaging) reads the
// automation switches from this Firestore doc, NOT from the browser.
function integrationDocRef(
  organisationId: string,
  workspaceId: string,
  platform: PlatformId,
  collectionName: "integrations" | "Integrations" = "integrations",
) {
  return doc(
    db,
    "Organisation",
    organisationId,
    "WorkSpace",
    workspaceId,
    collectionName,
    platform,
  );
}

// Some older workspaces store the connection under "Integrations" (capital I),
// e.g. Reddit. Always write to the doc that already holds the connection, so
// we never create a second, half-empty integration doc.
async function resolveIntegrationDoc(
  organisationId: string,
  workspaceId: string,
  platform: PlatformId,
) {
  const lower = integrationDocRef(organisationId, workspaceId, platform, "integrations");
  const lowerSnap = await getDoc(lower).catch(() => null);
  if (lowerSnap?.exists()) return { ref: lower, snap: lowerSnap };

  const upper = integrationDocRef(organisationId, workspaceId, platform, "Integrations");
  const upperSnap = await getDoc(upper).catch(() => null);
  if (upperSnap?.exists()) return { ref: upper, snap: upperSnap };

  return { ref: lower, snap: null };
}

function storageKey(
  organisationId: string,
  workspaceId: string,
  platform: PlatformId,
) {
  return `bantico.integration.preferences.${organisationId}.${workspaceId}.${platform}`;
}

export default function IntegrationDetailPage() {
  const params = useParams<{ id: string }>();
  const config = getPlatformFromParam(params?.id);

  const {
    user,
    organisationId,
    workspaceId,
    loading: workspaceLoading,
  } = useWorkspace();

  const [tab, setTab] = useState<"overview" | "settings">("overview");
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState(false);
  const [accountLabel, setAccountLabel] = useState("");
  const [error, setError] = useState("");
  const [platformEnabled, setPlatformEnabled] = useState(false);
  const [capabilities, setCapabilities] = useState<Record<string, boolean>>({});
  // Only save to Firestore after the saved settings were loaded, so the empty
  // initial state never overwrites them.
  const settingsLoadedRef = useRef(false);
  const settingsDocRef = useRef<ReturnType<typeof integrationDocRef> | null>(null);

  const connectionAvailable = config?.connectionAvailable !== false;

  const callableNames = {
    start: config?.startFunction || "__banticoUnavailablePlatformConnect",
    status: config?.statusFunction || "__banticoUnavailablePlatformStatus",
    disconnect:
      config?.disconnectFunction || "__banticoUnavailablePlatformDisconnect",
  };

  const startConnection = useMemo(
    () =>
      httpsCallable<
        { organisationId: string; workspaceId: string; returnUrl: string },
        StartConnectionResponse
      >(functions, callableNames.start),
    [callableNames.start],
  );

  const getConnection = useMemo(
    () =>
      httpsCallable<
        { organisationId: string; workspaceId: string },
        ConnectionResponse
      >(functions, callableNames.status),
    [callableNames.status],
  );

  const disconnectConnection = useMemo(
    () =>
      httpsCallable<
        { organisationId: string; workspaceId: string },
        DisconnectResponse
      >(functions, callableNames.disconnect),
    [callableNames.disconnect],
  );

  useEffect(() => {
    if (!config || workspaceLoading || !user || !organisationId || !workspaceId) {
      if (!workspaceLoading) setChecking(false);
      return;
    }

    if (!connectionAvailable) {
      setChecking(false);
      setConnected(false);
      setPlatformEnabled(false);
      setAccountLabel("");
      setError("");
      return;
    }

    // Capture the narrowed config before entering the async function.
    // TypeScript does not preserve the outer null-check across this closure.
    const activeConfig = config;
    let cancelled = false;

    async function load() {
      setChecking(true);
      setError("");

      try {
        const result = await getConnection({
          organisationId,
          workspaceId,
        });

        if (cancelled) return;

        const isConnected = result.data.connected === true;
        setConnected(isConnected);
        setAccountLabel(
          isConnected
            ? result.data.username ||
                result.data.name ||
                result.data.accountId ||
                ""
            : "",
        );

        settingsLoadedRef.current = false;

        const resolved = await resolveIntegrationDoc(
          organisationId,
          workspaceId,
          activeConfig.id,
        );
        const savedSnapshot = resolved.snap;
        settingsDocRef.current = resolved.snap ? resolved.ref : null;

        if (cancelled) return;

        const saved = savedSnapshot?.exists() ? savedSnapshot.data() : null;

        const stored = window.localStorage.getItem(
          storageKey(organisationId, workspaceId, activeConfig.id),
        );

        if (
          saved &&
          (typeof saved.automationEnabled === "boolean" ||
            (saved.automationCapabilities &&
              typeof saved.automationCapabilities === "object"))
        ) {
          setPlatformEnabled(
            isConnected ? saved.automationEnabled === true : false,
          );
          setCapabilities(
            saved.automationCapabilities &&
              typeof saved.automationCapabilities === "object"
              ? (saved.automationCapabilities as Record<string, boolean>)
              : {},
          );
        } else if (stored) {
          try {
            const parsed = JSON.parse(stored) as {
              platformEnabled?: boolean;
              capabilities?: Record<string, boolean>;
            };
            setPlatformEnabled(
              isConnected ? parsed.platformEnabled !== false : false,
            );
            setCapabilities(parsed.capabilities || {});
          } catch {
            setPlatformEnabled(isConnected);
          }
        } else {
          setPlatformEnabled(isConnected);
        }

        // Integration permissions and runtime acquisition controls were
        // historically written separately. The backend prefers explicit
        // workspace overrides, so show the EFFECTIVE value, not a false ON.
        if (activeConfig.id === "reddit") {
          const workspaceSnapshot = await getDoc(
            doc(db, "Organisation", organisationId, "WorkSpace", workspaceId),
          );
          if (cancelled) return;
          const control = workspaceSnapshot.data()?.acquisitionControl as
            | { redditEngineRunning?: boolean; redditLeadDiscovery?: boolean }
            | undefined;
          if (typeof control?.redditEngineRunning === "boolean") {
            setPlatformEnabled(isConnected && control.redditEngineRunning);
          }
          if (typeof control?.redditLeadDiscovery === "boolean") {
            setCapabilities((current) => ({
              ...current,
              leadDiscovery: control.redditLeadDiscovery === true,
            }));
          }
        }

        settingsLoadedRef.current = true;
      } catch (err) {
        if (!cancelled) {
          setConnected(false);
          setPlatformEnabled(false);
          setError(
            err instanceof Error
              ? err.message
              : `Could not check the ${activeConfig.name} connection.`,
          );
        }
      } finally {
        if (!cancelled) setChecking(false);
      }
    }

    void load();

    return () => {
      cancelled = true;
    };
  }, [
    config,
    connectionAvailable,
    getConnection,
    organisationId,
    user,
    workspaceId,
    workspaceLoading,
  ]);

  useEffect(() => {
    if (
      !config ||
      !organisationId ||
      !workspaceId ||
      checking ||
      !settingsLoadedRef.current
    ) {
      return;
    }

    window.localStorage.setItem(
      storageKey(organisationId, workspaceId, config.id),
      JSON.stringify({
        platformEnabled,
        capabilities,
      }),
    );

    // Persist where the backend reads it: the existing integration doc.
    // Never create a new one (no doc = not connected, nothing to automate).
    if (!settingsDocRef.current) {
      return;
    }

    void setDoc(
      settingsDocRef.current,
      {
        automationEnabled: platformEnabled,
        automationCapabilities: capabilities,
        automationUpdatedAt: serverTimestamp(),
        automationUpdatedBy: auth.currentUser?.uid || null,
      },
      { merge: true },
    ).catch((saveError) => {
      console.error("[Integrations] Could not save automation settings:", saveError);
      setError(
        "Could not save these settings. Bantico's automation will not see the change.",
      );
    });
  }, [
    capabilities,
    checking,
    config,
    organisationId,
    platformEnabled,
    workspaceId,
  ]);

  async function connectAccount() {
    if (!connectionAvailable) return;

    if (
      !config ||
      busy ||
      checking ||
      !user ||
      !auth.currentUser ||
      !organisationId ||
      !workspaceId
    ) {
      return;
    }

    setBusy(true);
    setError("");

    try {
      const returnUrl = new URL(window.location.href);
      returnUrl.search = "";
      returnUrl.hash = "";

      const result = await startConnection({
        organisationId,
        workspaceId,
        returnUrl: returnUrl.toString(),
      });

      const authUrl = result.data.authUrl?.trim();

      if (!authUrl) {
        throw new Error(
          `${config.name} connection did not return an authorization URL.`,
        );
      }

      window.location.assign(authUrl);
    } catch (err) {
      setBusy(false);
      setError(
        err instanceof Error
          ? err.message
          : `Could not start the ${config.name} connection.`,
      );
    }
  }

  async function disconnectAccount() {
    if (!connectionAvailable) return;

    if (
      !config ||
      busy ||
      checking ||
      !user ||
      !organisationId ||
      !workspaceId
    ) {
      return;
    }

    setBusy(true);
    setError("");

    try {
      await disconnectConnection({
        organisationId,
        workspaceId,
      });

      setConnected(false);
      setAccountLabel("");
      setPlatformEnabled(false);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : `Could not disconnect ${config.name}.`,
      );
    } finally {
      setBusy(false);
    }
  }

  async function togglePlatform() {
    if (!config || !connectionAvailable || checking || busy || !organisationId || !workspaceId) return;

    if (!connected) {
      await connectAccount();
      return;
    }

    const next = !platformEnabled;
    if (config.id !== "reddit") {
      setPlatformEnabled(next);
      return;
    }
    // Keep the Reddit master runtime switch aligned with the integration UI.
    // Never clear or flip outreachAutopilot.emergencyStopped here.
    setBusy(true);
    setError("");
    try {
      await updateDoc(
        doc(db, "Organisation", organisationId, "WorkSpace", workspaceId),
        { "acquisitionControl.redditEngineRunning": next },
      );
      setPlatformEnabled(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change Reddit automation settings.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleCapability(id: string) {
    if (!config || !connectionAvailable || !connected || checking || busy || !organisationId || !workspaceId) return;
    const next = capabilities[id] !== true;

    if (config.id === "reddit" && id === "leadDiscovery") {
      // This callable persists BOTH integration permission and the workspace
      // acquisitionControl override, preventing contradictory ON/OFF states.
      // runNow:false does not launch an immediate search or message send.
      setBusy(true);
      setError("");
      try {
        const setDiscovery = httpsCallable<
          { organisationId: string; workspaceId: string; enabled: boolean; runNow: boolean },
          { success?: boolean; enabled?: boolean }
        >(getFunctions(auth.app, "europe-west1"), "setLeadDiscoveryEnabled");
        const response = await setDiscovery({
          organisationId, workspaceId, enabled: next, runNow: false,
        });
        if (response.data.success === false) {
          throw new Error("Firebase did not enable Reddit lead discovery.");
        }
        setCapabilities((current) => ({ ...current, leadDiscovery: next }));
        if (next) setPlatformEnabled(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not change Reddit lead discovery.");
      } finally {
        setBusy(false);
      }
      return;
    }

    if (next) setPlatformEnabled(true);
    setCapabilities((current) => ({ ...current, [id]: next }));
  }

  if (!config) {
    return (
      <div className="bi-page">
        <style>{STYLES}</style>
        <IntegrationSidebar active={null} />
        <main className="bi-main">
          <div className="bi-breadcrumb">
            <div className="bi-breadcrumb-left">
              <Link href="/admin/integrations">Integrations</Link>
              <span className="bi-chevron">›</span>
              <strong>Unknown integration</strong>
            </div>
          </div>
          <div className="bi-content" style={{ gridTemplateColumns: "1fr" }}>
            <div>
              <h1>Integration not found</h1>
              <p className="bi-intro">
                This integration does not exist yet.
              </p>
            </div>
          </div>
        </main>
      </div>
    );
  }

  const enabledCapabilityCount = config.capabilities.filter(
    (item) => capabilities[item.id] === true,
  ).length;

  return (
    <div className="bi-page">
      <style>{STYLES}</style>

      <IntegrationSidebar active={config.id} />

      <main className="bi-main">
        <div className="bi-breadcrumb">
          <div className="bi-breadcrumb-left">
            <Link href="/admin/integrations">Integrations</Link>
            <span className="bi-chevron">›</span>
            <strong>{config.name}</strong>
            <span
              className={`bi-status-pill ${
                connected ? "connected" : "disconnected"
              }`}
            >
              {connected ? "Connected" : "Not connected"}
            </span>
          </div>

          <button
            className="bi-top-action"
            type="button"
            onClick={connected ? disconnectAccount : connectAccount}
            disabled={busy || checking || !connectionAvailable}
          >
            {busy
              ? "Please wait..."
              : connected
                ? "Disconnect"
                : `Connect ${config.name}`}
          </button>
        </div>

        <header className="bi-header">
          <div className="bi-header-main">
            <div className="bi-logo">
              <img src={config.logo} alt="" />
            </div>

            <div className="bi-header-copy">
              <div className="bi-title-row">
                <h1>{config.name}</h1>
                <span className="bi-official">Official</span>
              </div>
              <p>{config.description}</p>
            </div>
          </div>

          <div className="bi-tabs">
            <button
              type="button"
              className={`bi-tab ${tab === "overview" ? "active" : ""}`}
              onClick={() => setTab("overview")}
            >
              Overview
            </button>
            <button
              type="button"
              className={`bi-tab ${tab === "settings" ? "active" : ""}`}
              onClick={() => setTab("settings")}
            >
              Settings
            </button>
          </div>
        </header>

        <div className="bi-content">
          <div className="bi-content-main">
            {error ? <div className="bi-error">{error}</div> : null}

            {checking ? (
              <div className="bi-loading">Checking connection...</div>
            ) : tab === "overview" ? (
              <>
                <p className="bi-intro">
                  {config.name} is one of the channels Bantico runs outbound on.
                  Connect your account once. Bantico finds the right people,
                  reaches out, follows up, and brings replies to your inbox.
                  Choose below what it is allowed to do.
                </p>

                <section className="bi-section">
                  <h2>{config.name} account</h2>
                  <p className="bi-section-copy">
                    Bantico uses your connected account to perform the
                    automation you enable below.
                  </p>

                  <div className="bi-account-card">
                    <div className="bi-account-info">
                      <div className="bi-account-avatar">
                        <img src={config.logo} alt="" />
                      </div>
                      <div>
                        <div className="bi-account-name">
                          {connected
                            ? accountLabel || `${config.name} connected`
                            : `No ${config.name} account connected`}
                        </div>
                        <div className="bi-account-sub">
                          {connected
                            ? "Authentication verified by Bantico"
                            : "Connect your account to enable automation"}
                        </div>
                      </div>
                    </div>

                    <button
                      className={`bi-button ${
                        connected ? "danger" : "primary"
                      }`}
                      type="button"
                      onClick={
                        connected ? disconnectAccount : connectAccount
                      }
                      disabled={busy || !connectionAvailable}
                    >
                      {connected
                        ? "Disconnect"
                        : "Connect account"}
                    </button>
                  </div>
                </section>

                <section className="bi-section">
                  <h2>Outbound on {config.name}</h2>
                  <p className="bi-section-copy">
                    Turn {config.name} on and Bantico starts running outbound
                    there for you.
                  </p>

                  <div className="bi-card">
                    <div className="bi-card-row">
                      <div className="bi-card-row-copy">
                        <div className="bi-card-row-title">
                          Enable {config.name}
                        </div>
                        <div className="bi-card-row-description">
                          {connected
                            ? `Allow Bantico to use your connected ${config.name} account for the automations you select.`
                            : `Turning this on starts ${config.name} authentication first. After authentication you return here automatically.`}
                        </div>
                      </div>

                      <button
                        className={`bi-switch ${
                          connected && platformEnabled ? "on" : ""
                        }`}
                        type="button"
                        role="switch"
                        aria-checked={connected && platformEnabled}
                        onClick={togglePlatform}
                        disabled={busy}
                      >
                        <span />
                      </button>
                    </div>

                    {!platformEnabled ? (
                      <div className="bi-disabled-warning">
                        <div className="bi-disabled-warning-icon">!</div>
                        <div className="bi-disabled-warning-copy">
                          <div className="bi-disabled-warning-title">
                            {config.name} automation is disabled
                          </div>
                          <div className="bi-disabled-warning-text">
                            Bantico will not find leads, reach out, follow up,
                            or monitor replies on{" "}
                            {config.name} until this platform is enabled.
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>
                </section>

                <section className="bi-section">
                  <h2>What Bantico runs for you</h2>
                  <p className="bi-section-copy">
                    Turn individual automations on or off for this platform.
                  </p>

                  <div className="bi-card">
                    {config.capabilities.map((item) => (
                      <div className="bi-card-row" key={item.id}>
                        <div className="bi-card-row-copy">
                          <div className="bi-card-row-title">
                            {item.label}
                          </div>
                          <div className="bi-card-row-description">
                            {item.description}
                          </div>
                        </div>

                        <button
                          className={`bi-switch ${
                            capabilities[item.id] ? "on" : ""
                          }`}
                          type="button"
                          role="switch"
                          aria-checked={capabilities[item.id] === true}
                          onClick={() => toggleCapability(item.id)}
                          disabled={!connected || checking || busy}
                        >
                          <span />
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              </>
            ) : (
              <>
                <div className="bi-settings-note">
                  These settings control how Bantico is allowed to use this
                  platform. A connected account and the main platform switch
                  must both be enabled before individual automations can run.
                </div>

                <section className="bi-section">
                  <h2>Connection</h2>
                  <p className="bi-section-copy">
                    Manage the account Bantico uses for {config.name}.
                  </p>

                  <div className="bi-card">
                    <div className="bi-card-row">
                      <div className="bi-card-row-copy">
                        <div className="bi-card-row-title">
                          Connected account
                        </div>
                        <div className="bi-card-row-description">
                          {connected
                            ? accountLabel || `${config.name} connected`
                            : `No ${config.name} account is connected.`}
                        </div>
                      </div>

                      <button
                        className={`bi-button ${
                          connected ? "danger" : "primary"
                        }`}
                        type="button"
                        onClick={
                          connected ? disconnectAccount : connectAccount
                        }
                        disabled={busy}
                      >
                        {connected ? "Disconnect" : "Connect"}
                      </button>
                    </div>

                    <div className="bi-card-row">
                      <div className="bi-card-row-copy">
                        <div className="bi-card-row-title">
                          Enable platform
                        </div>
                        <div className="bi-card-row-description">
                          Master switch for all {config.name} automations.
                        </div>
                      </div>

                      <button
                        className={`bi-switch ${
                          connected && platformEnabled ? "on" : ""
                        }`}
                        type="button"
                        role="switch"
                        aria-checked={connected && platformEnabled}
                        onClick={togglePlatform}
                        disabled={busy}
                      >
                        <span />
                      </button>
                    </div>
                  </div>
                </section>

                <section className="bi-section">
                  <h2>Automation permissions</h2>
                  <p className="bi-section-copy">
                    Choose exactly what Bantico can do on {config.name}.
                  </p>

                  <div className="bi-card">
                    {config.capabilities.map((item) => (
                      <div className="bi-card-row" key={item.id}>
                        <div className="bi-card-row-copy">
                          <div className="bi-card-row-title">
                            {item.label}
                          </div>
                          <div className="bi-card-row-description">
                            {item.description}
                          </div>
                        </div>

                        <button
                          className={`bi-switch ${
                            capabilities[item.id] ? "on" : ""
                          }`}
                          type="button"
                          role="switch"
                          aria-checked={capabilities[item.id] === true}
                          onClick={() => toggleCapability(item.id)}
                          disabled={!connected || checking || busy}
                        >
                          <span />
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              </>
            )}
          </div>

          <aside className="bi-aside">
            <div className="bi-meta-group">
              <div className="bi-meta-item">
                <div className="bi-meta-label">Type</div>
                <div className="bi-meta-value">Outbound channel</div>
              </div>

              <div className="bi-meta-item">
                <div className="bi-meta-label">Built by</div>
                <div className="bi-meta-value">Bantico</div>
              </div>

              <div className="bi-meta-item">
                <div className="bi-meta-label">Status</div>
                <div className="bi-meta-value">
                  {connected ? "Connected" : "Not connected"}
                </div>
              </div>

              <div className="bi-meta-item">
                <div className="bi-meta-label">Automation</div>
                <div className="bi-meta-value">
                  {platformEnabled
                    ? `${enabledCapabilityCount} enabled`
                    : "Disabled"}
                </div>
              </div>
            </div>

            {connected && accountLabel ? (
              <div className="bi-meta-group">
                <div className="bi-meta-label">Account</div>
                <div className="bi-meta-value">{accountLabel}</div>
              </div>
            ) : null}
          </aside>
        </div>
      </main>
    </div>
  );
}

function IntegrationSidebar({ active }: { active: PlatformId | null }) {
  return (
    <aside className="bi-sidebar">
      <div className="bi-sidebar-title">Integrations</div>

      <nav className="bi-nav">
        <Link
          className={`bi-nav-item ${active === null ? "active" : ""}`}
          href="/admin/integrations"
          prefetch
        >
          <span style={{ width: 18, textAlign: "center" }}>▦</span>
          <span>Explore all</span>
        </Link>

        <div className="bi-nav-label">CHANNELS · 3</div>

        <Link
          className={`bi-nav-item ${
            active === "linkedin" ? "active" : ""
          }`}
          href="/admin/integrations/linkedin"
          prefetch
        >
          <span className="bi-mini-logo">
            <img
              src="https://cdn.brandfetch.io/domain/linkedin.com/fallback/lettermark/theme/dark/h/32/w/32/icon?c=1bfwsmEH20zzEfSNTed"
              alt=""
            />
          </span>
          <span>LinkedIn</span>
        </Link>

        <Link
          className={`bi-nav-item ${active === "reddit" ? "active" : ""}`}
          href="/admin/integrations/reddit"
          prefetch
        >
          <span className="bi-mini-logo">
            <img
              src="https://cdn.brandfetch.io/domain/reddit.com/fallback/lettermark/theme/dark/h/32/w/32/icon?c=1bfwsmEH20zzEfSNTed"
              alt=""
            />
          </span>
          <span>Reddit</span>
        </Link>

        <Link
          className={`bi-nav-item ${active === "x" ? "active" : ""}`}
          href="/admin/integrations/x"
          prefetch
        >
          <span className="bi-mini-logo">
            <img
              src="https://cdn.brandfetch.io/domain/x.com/fallback/lettermark/theme/dark/h/32/w/32/icon?c=1bfwsmEH20zzEfSNTed"
              alt=""
            />
          </span>
          <span>X</span>
        </Link>

        <div className="bi-nav-label">RESOURCES</div>

        <a className="bi-nav-item" href="#">
          <span style={{ width: 18, textAlign: "center" }}>▤</span>
          <span>Integration docs</span>
        </a>

        <a className="bi-nav-item" href="#">
          <span style={{ width: 18, textAlign: "center" }}>＋</span>
          <span>Request a platform</span>
        </a>
      </nav>
    </aside>
  );
}