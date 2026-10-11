"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { type User } from "firebase/auth";
import {
  collection,
  doc,
  onSnapshot,
} from "firebase/firestore";

import { auth, db, functions as defaultFunctions } from "@/lib/firebaseClient";
import { getFunctions, httpsCallable } from "firebase/functions";
import { User as UserIcon } from "lucide-react";
import { useWorkspace } from "../../WorkspaceContext";
import { useViewMode } from "../../useViewMode";

type InboxTab = "primary" | "interested" | "requests";
type InboxPlatform = "reddit" | "linkedin";
type InboxSection = InboxPlatform | "status";
type LinkedInConnectionState = "requested" | "accepted" | "messaged";

type LinkedInConnectionLead = {
  id: string;
  name: string;
  avatar: string;
  headline: string;
  companyName: string;
  profileUrl: string;
  linkedinProviderId: string;
  publicIdentifier: string;
  state: LinkedInConnectionState;
  requestedAtMs: number;
  acceptedAtMs: number;
  messagedAtMs: number;
  conversationId: string;
  outreachStatus: string;
  connectionRequestMessage: string;
  connectionRequestNoteMode: "with_note" | "without_note" | "";
  hiddenFromCustomer: boolean;
};

/* Name of the agent customers see handling their conversations. */
const AGENT_NAME = "Elisabeth";

const BRANDFETCH_CLIENT_ID = "1bfwsmEH20zzEfSNTed";

function brandfetchIcon(domain: string) {
  return `https://cdn.brandfetch.io/domain/${domain}/fallback/lettermark/theme/dark/h/64/w/64/icon?c=${BRANDFETCH_CLIENT_ID}`;
}

const PLATFORM_LOGOS = {
  reddit: brandfetchIcon("reddit.com"),
  linkedin: brandfetchIcon("linkedin.com"),
  gmail: brandfetchIcon("gmail.com"),
} as const;

function PlatformLogo({ src }: { src: string }) {
  return (
    <img
      className="platform-logo"
      src={src}
      alt=""
      aria-hidden="true"
      width={18}
      height={18}
      loading="lazy"
      referrerPolicy="strict-origin-when-cross-origin"
    />
  );
}

function StatusGlyph() {
  return (
    <span className="platform-logo platform-logo-glyph" aria-hidden="true">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
      </svg>
    </span>
  );
}

const SYNC_REDDIT_CHATS_URL =
  "https://syncredditchatsfromzernio-d75swaux4a-ew.a.run.app";

/*
 * Firestore itself is realtime. The only latency is pulling fresh Reddit
 * replies from Zernio into Firestore. While Inbox is visible, refresh that
 * upstream source every 5 seconds. syncInFlight below prevents overlapping
 * requests if one sync takes longer than the interval.
 */
const INBOX_SYNC_INTERVAL_MS = 5_000;
const LINKEDIN_INBOX_SYNC_INTERVAL_MS = 15_000;

type Conversation = {
  id: string;
  platform: InboxPlatform;
  zernioConversationId: string;
  zernioAccountId: string;
  username: string;
  name: string;
  avatar: string;
  preview: string;
  time: string;
  updatedAtMs: number;
  unread?: boolean;
  tab: InboxTab;
  intent?: "Interested" | "Pricing" | "Demo" | "Follow up";
  profileUrl?: string;
  headline?: string;
  hiddenFromCustomer?: boolean;
};

type RedditReplyState = "replied" | "waiting" | "incoming" | "no-messages";

type Message = {
  id: string;
  direction: "incoming" | "outgoing";
  /* true only when Bantico (manual send, campaign, opener or follow-up) sent it */
  sentByBantico: boolean;
  text: string;
  time: string;
  createdAtMs: number;
};

/**
 * Use the synced message timeline, not a last-preview string or unread flag.
 * A reply requires an incoming message AFTER an outgoing one. Unsolicited
 * incoming conversations are labelled separately and never counted as replies.
 */
function redditReplyState(messages: Message[]): RedditReplyState {
  let sent = false;
  let incoming = false;
  for (const message of [...messages].sort((a, b) => a.createdAtMs - b.createdAtMs)) {
    if (message.direction === "outgoing") sent = true;
    if (message.direction === "incoming") {
      incoming = true;
      if (sent) return "replied";
    }
  }
  if (incoming) return "incoming";
  if (sent) return "waiting";
  return "no-messages";
}

const REDDIT_REPLY_LABELS: Record<RedditReplyState, string> = {
  replied: "Replied",
  waiting: "Waiting",
  incoming: "Incoming",
  "no-messages": "No messages",
};

function RedditReplyBadge({ state }: { state: RedditReplyState }) {
  return <span className={`reddit-reply-badge state-${state}`}>{REDDIT_REPLY_LABELS[state]}</span>;
}

const visitorsCss = `@import url("https://fonts.googleapis.com/css2?family=Inter:wght@400..600&display=swap");

:root {
  --font-mono: SF Mono,Menlo,"OpenRunde","Open Runde",sans-serif;
  --color-black: #000;
  --color-white: #fff;

  --text-xs: .75rem;
  --text-sm: .875rem;
  --text-base: 1rem;
  --text-lg: 1.125rem;
  --text-xl: 1.25rem;

  --font-weight-normal: 400;
  --font-weight-medium: 500;
  --font-weight-semibold: 600;

  --radius-1: .125rem;
  --radius-2: .25rem;
  --radius-3: .375rem;
  --radius-4: .5rem;
  --radius-5: .75rem;
  --radius-6: 1rem;
  --radius-2xl: 1rem;

  --ease-out: cubic-bezier(0,0,.2,1);

  --background: #fff;
  --background-subtle: #f9f9fc;

  --bg-1: #fff;
  --bg-2: #f0f0f5;
  --bg-3: #e7e7ef;
  --bg-4: #e0e0e9;

  --fg-1: #adadb7;
  --fg-2: #8e8e9c;
  --fg-3: #636370;
  --fg-4: #1f1f28;

  --bg-a1: rgba(31,31,40,.04);
  --bg-a2: rgba(31,31,40,.07);
  --bg-a3: rgba(31,31,40,.1);
  --bg-a4: rgba(31,31,40,.14);

  --green-1: #e2f9e8;
  --green-2: #c2efcd;
  --green-3: #71da8b;
  --green-4: #008046;

  --purple-1: #eef2ff;
  --purple-2: #dad9fc;
  --purple-3: #b5b3f9;
  --purple-4: #4a52d1;
  --purple-5: #5c67f4;

  --amber-1: #fff4c1;
  --amber-4: #987100;

  --red-1: #ffebe9;
  --red-4: #d1282d;

  --shadow-1: 0px 0px 0px 1px #20272c14, 0px 1px 1px 0px #20272c14;
  --shadow-2: 0px 0px 0px 1px #20272c14, 0px 1px 2px 0px #20272c1f;
  --shadow-3: 0px 1px 2px 0px #20272c3d, 0px 2px 6px 2px #20272c14, 0px 2px 8px 0px #20272c14;

  --default-font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --border: #e7e7ef;
  --border-strong: #e0e0e9;
}

*,
*::before,
*::after {
  box-sizing: border-box;
}

button,
input,
textarea {
  font: inherit;
}

button {
  border: 0;
}

.inbox-page {
  position: relative;
  width: 100%;
  height: 100dvh;
  min-height: 0;
  padding: 0;
  margin: 0;
  overflow: hidden;
  color: var(--fg-3);
  background: var(--background);
  font-family: var(--default-font-family, ui-sans-serif, system-ui, sans-serif);
  letter-spacing: normal;
  font-feature-settings: "kern" 1;
  -webkit-font-smoothing: antialiased;
}

.inbox-shell {
  width: 100%;
  max-width: none;
  height: 100%;
  min-height: 0;
  margin: 0;
  display: grid;
  grid-template-columns: 250px 390px minmax(0, 1fr);
  overflow: hidden;
  border-radius: 0;
  background: var(--background);
  box-shadow: none;
}

.platform-rail {
  min-width: 0;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--border);
  background: #fbfbfb;
}

.platform-rail-header {
  min-height: 52px;
  padding: 0 20px;
  display: flex;
  align-items: center;
  border-bottom: 1px solid var(--border);
  color: var(--fg-4);
  font-size: 13px;
  line-height: 18px;
  font-weight: 500;
}

.platform-rail-inner {
  min-height: 0;
  flex: 1;
  padding: 18px 12px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}

.platform-rail-group {
  display: flex;
  flex-direction: column;
}

.platform-rail-label {
  margin: 0 12px 8px;
  color: var(--fg-2);
  font-family: var(--font-mono);
  font-size: 10px;
  line-height: 14px;
  font-weight: 500;
  letter-spacing: .055em;
  text-transform: uppercase;
}

.platform-switch-button {
  width: 100%;
  min-height: 30px;
  padding: 5px 12px;
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  background: transparent;
  color: var(--fg-3);
  font-size: 13px;
  line-height: 18px;
  font-weight: 400;
  text-align: left;
  cursor: pointer;
  transition: background .12s var(--ease-out), color .12s var(--ease-out);
}

.platform-switch-button {
  gap: 10px;
  min-height: 34px;
}

.platform-logo {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  border-radius: 5px;
  object-fit: cover;
  background: var(--bg-2);
  box-shadow: 0 0 0 1px rgba(0,0,0,.06);
}

.platform-logo-glyph {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-2);
  color: var(--fg-3);
}

.platform-switch-label {
  min-width: 0;
  flex: 1;
}

.platform-switch-soon {
  flex-shrink: 0;
  padding: 0 6px;
  height: 18px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  background: rgba(109,204,147,.14);
  color: #2f8f58;
  font-size: 10px;
  line-height: 14px;
  font-weight: 500;
}

.platform-switch-button:hover {
  background: var(--bg-a1);
  color: var(--fg-4);
}

.platform-switch-button.active {
  background: var(--bg-a2);
  color: var(--fg-4);
  font-weight: 600;
}

.platform-rail-divider {
  height: 1px;
  margin: auto -12px 16px;
  background: var(--bg-a2);
}

.platform-custom-section {
  margin: 0 0 4px;
  flex-shrink: 0;
}

.platform-custom-card {
  margin: 0 8px;
  padding: 16px 18px;
  border: 1px solid var(--bg-a3);
  border-radius: 8px;
  background: var(--background);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  text-align: center;
}

.platform-custom-title {
  margin: 0;
  color: var(--fg-3);
  font-size: 12px;
  line-height: 17px;
  font-weight: 400;
}

.platform-custom-copy {
  margin: 0;
  color: var(--fg-2);
  font-size: 12px;
  line-height: 16px;
}

.platform-custom-button {
  height: 27px;
  margin-top: 8px;
  padding: 0 10px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  background: var(--background);
  color: var(--fg-4);
  box-shadow:
    0 0 0 1px rgba(0,0,0,.12),
    0 1px 1px rgba(0,0,0,.04);
  font-size: 12px;
  line-height: 16px;
  font-weight: 400;
  cursor: pointer;
  transition:
    background .12s var(--ease-out),
    box-shadow .12s var(--ease-out);
}

.platform-custom-button:hover {
  background: var(--bg-a1);
  box-shadow:
    0 0 0 1px rgba(0,0,0,.18),
    0 1px 1px rgba(0,0,0,.06);
}

.platform-custom-plus {
  font-size: 16px;
  line-height: 1;
  color: var(--fg-2);
}

/* LEFT: Instagram structure, Visitors visual system */

.thread-panel {
  min-width: 0;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--border);
  background: var(--background);
}

.icon-button {
  width: 32px;
  height: 32px;
  padding: 0;
  flex-shrink: 0;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--background);
  color: var(--fg-3);
  box-shadow: var(--shadow-1);
  cursor: pointer;
  transition: background .15s var(--ease-out), color .15s var(--ease-out);
}

.icon-button:hover {
  background: var(--bg-a1);
  color: var(--fg-4);
}

.search-area {
  padding: 12px 12px 8px;
}

.search-box {
  height: 36px;
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 11px;
  border-radius: 10px;
  background: var(--bg-2);
  color: var(--fg-2);
}

.search-box input {
  width: 100%;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--fg-4);
  font-size: 13px;
  line-height: 18px;
}

.search-box input::placeholder {
  color: var(--fg-2);
}

.thread-list {
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  padding: 4px 8px 10px;
  scrollbar-width: none;
}

.thread-list::-webkit-scrollbar {
  display: none;
}

@keyframes inboxSkeletonPulse {
  0%, 100% { opacity: .55; }
  50% { opacity: 1; }
}

.inbox-skeleton {
  background: var(--bg-2);
  animation: inboxSkeletonPulse 1.35s ease-in-out infinite;
}

.thread-skeleton-row {
  width: 100%;
  min-height: 64px;
  padding: 8px 10px;
  display: flex;
  align-items: center;
  gap: 10px;
}

.thread-skeleton-avatar {
  width: 42px;
  height: 42px;
  flex-shrink: 0;
  border-radius: 999px;
}

.thread-skeleton-copy {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.thread-skeleton-name {
  width: 42%;
  height: 11px;
  border-radius: 999px;
}

.thread-skeleton-preview {
  width: 76%;
  height: 9px;
  border-radius: 999px;
}

.chat-skeleton {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.chat-skeleton-header {
  height: 68px;
  flex-shrink: 0;
  padding: 0 18px;
  display: flex;
  align-items: center;
  gap: 10px;
  border-bottom: 1px solid var(--border);
}

.chat-skeleton-header-avatar {
  width: 44px;
  height: 44px;
  border-radius: 999px;
}

.chat-skeleton-header-copy {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.chat-skeleton-header-name {
  width: 126px;
  height: 11px;
  border-radius: 999px;
}

.chat-skeleton-header-sub {
  width: 86px;
  height: 9px;
  border-radius: 999px;
}

.chat-skeleton-body {
  min-height: 0;
  flex: 1;
  padding: 34px 28px 24px;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.chat-skeleton-profile {
  width: 96px;
  height: 96px;
  border-radius: 999px;
}

.chat-skeleton-profile-name {
  width: 150px;
  height: 12px;
  margin-top: 14px;
  border-radius: 999px;
}

.chat-skeleton-profile-sub {
  width: 112px;
  height: 9px;
  margin-top: 8px;
  border-radius: 999px;
}

.chat-skeleton-messages {
  width: 100%;
  margin-top: auto;
  padding-bottom: 8px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.chat-skeleton-bubble {
  height: 38px;
  border-radius: 16px;
}

.chat-skeleton-bubble.left {
  width: 44%;
  align-self: flex-start;
}

.chat-skeleton-bubble.right {
  width: 52%;
  align-self: flex-end;
}

.chat-skeleton-composer {
  height: 64px;
  flex-shrink: 0;
  padding: 8px 14px 12px;
}

.chat-skeleton-composer-inner {
  width: 100%;
  height: 44px;
  border-radius: 999px;
}

.thread-row {
  width: 100%;
  min-height: 64px;
  padding: 8px 10px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  gap: 10px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: background .12s var(--ease-out);
}

.thread-row:hover {
  background: var(--bg-a1);
}

.thread-row.selected {
  background: var(--bg-a2);
}

.thread-avatar-wrap {
  position: relative;
  width: 42px;
  height: 42px;
  flex-shrink: 0;
}

.thread-avatar {
  width: 42px;
  height: 42px;
  border-radius: 999px;
  object-fit: cover;
  background: var(--bg-3);
}

.linkedin-avatar-fallback {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  background: var(--bg-2);
  color: var(--fg-2);
}

.linkedin-avatar-fallback svg {
  width: 18px;
  height: 18px;
}

.unread-dot {
  position: absolute;
  right: -1px;
  bottom: 1px;
  width: 10px;
  height: 10px;
  border: 2px solid var(--background);
  border-radius: 999px;
  background: var(--purple-4);
}

.thread-copy {
  min-width: 0;
  flex: 1;
}

.thread-topline {
  display: flex;
  align-items: center;
  gap: 6px;
}

.thread-name {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--fg-4);
  font-size: 13px;
  line-height: 17px;
  font-weight: 500;
}

.thread-time {
  flex-shrink: 0;
  color: var(--fg-2);
  font-size: 11px;
  line-height: 16px;
}

.thread-bottomline {
  min-width: 0;
  margin-top: 2px;
  display: flex;
  align-items: center;
  gap: 6px;
}

.thread-preview {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--fg-2);
  font-size: 12px;
  line-height: 16px;
}

/* exact same badge language used around Visitors */

.intent-badge {
  height: 20px;
  min-width: 20px;
  width: fit-content;
  flex-shrink: 0;
  padding: 0 7px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  font-size: 11px;
  line-height: 16px;
  font-weight: 500;
}

.intent-badge.green {
  background: var(--green-1);
  color: var(--green-4);
}

.intent-badge.purple {
  background: var(--purple-1);
  color: var(--purple-4);
}

.intent-badge.neutral {
  background: var(--bg-a1);
  color: var(--fg-2);
}

.intent-badge.amber {
  background: var(--amber-1);
  color: var(--amber-4);
}

/* RIGHT: IG conversation pane, Visitors styling */

.chat-panel {
  min-width: 0;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--background);
}

.chat-header {
  height: 68px;
  flex-shrink: 0;
  padding: 0 18px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  border-bottom: 1px solid var(--border);
  background: var(--background);
}

.chat-profile {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
}

.chat-avatar {
  width: 44px;
  height: 44px;
  flex-shrink: 0;
  border-radius: 999px;
  object-fit: cover;
  background: var(--bg-3);
}

.chat-profile-copy {
  min-width: 0;
}

.chat-profile-name-row {
  display: flex;
  align-items: center;
  gap: 7px;
}

.chat-profile-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--fg-4);
  font-size: 14px;
  line-height: 19px;
  font-weight: 500;
}

.chat-profile-sub {
  margin-top: 1px;
  color: var(--fg-2);
  font-size: 12px;
  line-height: 16px;
}

.chat-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.soft-action {
  height: 32px;
  padding: 0 12px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-a1);
  color: var(--fg-3);
  font-size: 12px;
  line-height: 16px;
  font-weight: 500;
  cursor: pointer;
  transition: background .15s var(--ease-out), color .15s var(--ease-out);
}

.soft-action {
  flex-shrink: 0;
  white-space: nowrap;
}

.chat-header .chat-profile {
  flex: 1;
}

.chat-header .chat-profile-sub {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chat-actions {
  flex-shrink: 0;
}

.soft-action:hover {
  background: var(--bg-a2);
  color: var(--fg-4);
}

/* Existing three-dot action: only the small dropdown is new. */
.wrong-lead-menu-anchor { position: relative; }
.wrong-lead-menu {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 100;
  min-width: 186px;
  padding: 5px;
  background: #fff;
  border: 1px solid #e8e8e8;
  border-radius: 10px;
  box-shadow: 0 8px 25px #0000001a;
}
.wrong-lead-menu button {
  display: block;
  width: 100%;
  padding: 10px;
  border-radius: 6px;
  background: transparent;
  color: #b42318;
  text-align: left;
  font-size: 12px;
  cursor: pointer;
}
.wrong-lead-menu button:hover { background: #fff3f0; }
.wrong-lead-menu button:disabled { cursor: wait; opacity: .5; }
.wrong-lead-menu-error { margin: 5px; font-size: 11px; color: #b42318; }

.connection-status-badge {
  height: 20px;
  min-width: 20px;
  width: fit-content;
  flex-shrink: 0;
  padding: 0 7px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  font-size: 11px;
  line-height: 16px;
  font-weight: 500;
}

.connection-status-badge.requested {
  background: var(--bg-a1);
  color: var(--fg-2);
}

.connection-status-badge.accepted {
  background: var(--green-1);
  color: var(--green-4);
}

.connection-status-badge.messaged {
  background: var(--purple-1);
  color: var(--purple-4);
}

.connection-status-note {
  max-width: 620px;
  margin: 18px auto 0;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--bg-1);
  color: var(--fg-3);
  font-size: 12px;
  line-height: 17px;
  text-align: center;
}

.connection-status-note strong {
  color: var(--fg-4);
  font-weight: 500;
}

.connection-request-copy {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
  color: var(--fg-3);
}

.connection-request-copy-label {
  display: block;
  margin-bottom: 4px;
  color: var(--fg-2);
  font-size: 10px;
  line-height: 14px;
  font-weight: 500;
  letter-spacing: .04em;
  text-transform: uppercase;
}

.connection-request-copy-text {
  color: var(--fg-4);
  white-space: pre-wrap;
}

.connection-request-copy-empty {
  color: var(--fg-2);
  font-style: italic;
}

.connection-status-open-inbox {
  height: 32px;
  margin-top: 12px;
  padding: 0 12px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-2);
  color: var(--fg-4);
  font-size: 12px;
  line-height: 16px;
  font-weight: 500;
  cursor: pointer;
}

.connection-status-open-inbox:hover {
  background: var(--bg-3);
}

/*
 * Instagram-style right pane:
 * profile card at the top, conversation naturally sits at the bottom,
 * composer locked to the bottom edge.
 */
.message-area {
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  padding: 0 14px 8px;
  display: flex;
  flex-direction: column;
  scrollbar-width: none;
}

.message-area::-webkit-scrollbar {
  display: none;
}

.chat-intro {
  flex-shrink: 0;
  padding: 34px 24px 26px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

.chat-intro .chat-avatar {
  width: 96px;
  height: 96px;
}

.chat-intro .linkedin-avatar-fallback svg {
  width: 32px;
  height: 32px;
}

.chat-intro-name {
  max-width: 620px;
  margin-top: 12px;
  color: var(--fg-4);
  font-size: 16px;
  line-height: 21px;
  font-weight: 500;
  text-align: center;
}

.chat-intro-username {
  margin-top: 3px;
  color: var(--fg-2);
  font-size: 12px;
  line-height: 16px;
}

.chat-intro-action {
  height: 32px;
  margin-top: 14px;
  padding: 0 14px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-2);
  color: var(--fg-4);
  font-size: 12px;
  line-height: 16px;
  font-weight: 500;
  cursor: pointer;
}

.chat-intro-action:hover {
  background: var(--bg-3);
}

.message-thread {
  width: 100%;
  margin-top: auto;
  padding-top: 56px;
}

.conversation-context {
  max-width: 760px;
  margin: 0 auto 14px;
  padding: 0 18px;
  color: var(--fg-2);
  font-size: 11px;
  line-height: 16px;
  text-align: center;
  text-wrap: balance;
}

.message-date {
  margin: 0 0 14px;
  color: var(--fg-2);
  font-size: 11px;
  line-height: 16px;
  text-align: center;
}

.message-row {
  width: 100%;
  margin: 5px 0;
  display: flex;
}

.message-row.incoming {
  justify-content: flex-start;
}

.message-row.outgoing {
  justify-content: flex-end;
}

.message-wrap {
  max-width: min(72%, 560px);
}

.message-row.outgoing .message-wrap {
  text-align: right;
}

.message-bubble {
  width: fit-content;
  max-width: 100%;
  padding: 9px 12px;
  border-radius: 16px;
  font-size: 13px;
  line-height: 18px;
  white-space: pre-wrap;
  text-align: left;
}

.message-row.incoming .message-bubble {
  background: var(--bg-2);
  color: var(--fg-4);
  border-bottom-left-radius: 6px;
}

.message-row.outgoing .message-bubble {
  margin-left: auto;
  background: var(--purple-5);
  color: #fff;
  border-bottom-right-radius: 6px;
}

.message-meta {
  margin: 3px 3px 0;
  color: var(--fg-1);
  font-size: 10px;
  line-height: 14px;
}

.composer-wrap {
  position: relative;
  flex-shrink: 0;
  padding: 8px 14px 12px;
  background: var(--background);
}

.composer-error {
  margin: 0 8px 7px;
  color: var(--red-4);
  font-size: 11px;
  line-height: 16px;
}

.send-button:disabled {
  opacity: .45;
  cursor: default;
  transform: none;
}

.composer {
  min-height: 44px;
  width: 100%;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 5px 4px 6px;
  border-radius: 999px;
  background: var(--background);
  border: 1px solid #dbdfe5;
}

.composer:focus-within {
  border-color: #c9ced6;
}

.composer-icon-button {
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  padding: 0;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  color: var(--fg-4);
  cursor: pointer;
  transition: background .15s var(--ease-out), transform .15s var(--ease-out);
}

.composer-icon-button:hover {
  background: var(--bg-a1);
}

.composer-icon-button:active {
  transform: scale(.96);
}

.composer textarea {
  width: 100%;
  min-width: 0;
  min-height: 32px;
  max-height: 110px;
  padding: 7px 4px;
  border: 0;
  outline: none;
  resize: none;
  background: transparent;
  color: var(--fg-4);
  font-size: 13px;
  line-height: 18px;
}

.composer textarea::placeholder {
  color: var(--fg-2);
}

.send-button {
  width: 46px;
  height: 32px;
  flex-shrink: 0;
  padding: 0;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--purple-5);
  color: #fff;
  cursor: pointer;
  box-shadow: 0 1px 2px rgba(24,25,37,.12);
  transition:
    opacity .15s var(--ease-out),
    transform .15s var(--ease-out),
    background .15s var(--ease-out);
}

.send-button:hover {
  background: #6557ee;
}

.send-button:active {
  transform: scale(.97);
}

.emoji-popover {
  position: absolute;
  left: 18px;
  bottom: 62px;
  z-index: 50;
  width: 260px;
  padding: 10px;
  border-radius: 14px;
  background: var(--background);
  box-shadow: var(--shadow-3);
}

.emoji-popover-title {
  padding: 2px 4px 8px;
  color: var(--fg-2);
  font-size: 11px;
  line-height: 16px;
  font-weight: 500;
}

.emoji-grid {
  display: grid;
  grid-template-columns: repeat(8, 1fr);
  gap: 2px;
}

.emoji-option {
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  font-size: 18px;
  cursor: pointer;
}

.emoji-option:hover {
  background: var(--bg-a1);
}

.empty-chat {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 40px;
  text-align: center;
}

.empty-chat-inner {
  max-width: 320px;
}

.empty-chat-icon {
  width: 48px;
  height: 48px;
  margin: 0 auto;
  border-radius: 999px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-a1);
  color: var(--fg-2);
}

.empty-chat-title {
  margin-top: 12px;
  color: var(--fg-4);
  font-size: 16px;
  line-height: 20px;
  font-weight: 500;
}

.empty-chat-copy {
  margin-top: 5px;
  color: var(--fg-2);
  font-size: 13px;
  line-height: 18px;
}

@media (max-width: 980px) {
  .inbox-shell {
    grid-template-columns: 210px 340px minmax(0, 1fr);
  }
}

@media (max-width: 760px) {
  .inbox-shell {
    grid-template-columns: 170px minmax(0, 1fr);
  }

  .thread-panel {
    height: 100%;
    border-right: 0;
  }

  .chat-panel {
    display: none;
  }
}

/* ============================================================
 * Plain-style list mode
 * List mode:   [platform rail] [full-width conversation list]
 * Thread mode: [narrow thread list + back] [conversation]
 * ============================================================ */

.inbox-shell.is-list {
  grid-template-columns: 250px minmax(0, 1fr);
}

.inbox-shell.is-list .thread-panel,
.inbox-shell.is-list .chat-panel {
  display: none;
}

.inbox-shell.is-thread {
  grid-template-columns: 360px minmax(0, 1fr);
}

.inbox-shell.is-thread .platform-rail,
.inbox-shell.is-thread .inbox-list {
  display: none;
}

.thread-panel-header {
  min-height: 52px;
  padding: 0 12px;
  display: flex;
  align-items: center;
  gap: 8px;
  border-bottom: 1px solid var(--border);
  color: var(--fg-4);
  font-size: 13px;
  line-height: 18px;
  font-weight: 500;
}

.thread-back-button {
  width: 28px;
  height: 28px;
  padding: 0;
  flex-shrink: 0;
  border-radius: 7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  color: var(--fg-3);
  cursor: pointer;
  transition: background .12s var(--ease-out), color .12s var(--ease-out);
}

.thread-back-button:hover {
  background: var(--bg-a1);
  color: var(--fg-4);
}

.thread-panel-title {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
}

.thread-panel-title .platform-logo {
  width: 16px;
  height: 16px;
  border-radius: 4px;
}

.thread-panel-count {
  color: var(--fg-2);
  font-weight: 400;
}

.inbox-list {
  min-width: 0;
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  background: var(--background);
}

.inbox-list-inner {
  padding: 22px 28px 40px;
}

.inbox-list-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.inbox-list-title {
  min-width: 0;
  margin: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--fg-4);
  font-size: 22px;
  line-height: 28px;
  font-weight: 500;
  letter-spacing: -.025em;
}

.inbox-list-title .platform-logo {
  width: 22px;
  height: 22px;
  border-radius: 6px;
}

.inbox-list-search {
  width: 260px;
  height: 32px;
  flex-shrink: 0;
  padding: 0 10px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  gap: 7px;
  background: var(--background);
  color: var(--fg-2);
  box-shadow: 0 0 0 1px rgba(24,25,37,.09), 0 1px 2px rgba(24,25,37,.04);
}

.inbox-list-search input {
  width: 100%;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--fg-4);
  font-size: 13px;
  line-height: 18px;
}

.inbox-list-search input::placeholder {
  color: var(--fg-2);
}

.inbox-list-section {
  margin-top: 28px;
}

.inbox-list-heading {
  display: flex;
  align-items: baseline;
  gap: 8px;
  color: var(--fg-4);
  font-size: 14px;
  line-height: 20px;
  font-weight: 500;
}

.inbox-list-heading-count {
  color: var(--fg-2);
  font-weight: 400;
}

.inbox-list-subheading {
  margin: 2px 0 0;
  color: var(--fg-2);
  font-size: 12px;
  line-height: 17px;
}

.reddit-status-filters { display:flex; flex-wrap:wrap; gap:8px; margin:14px 0 12px; }
.reddit-status-filter { border:1px solid #e7e7e7; background:#fff; border-radius:999px; padding:6px 12px; font-size:12px; cursor:pointer; color:#525252; }
.reddit-status-filter.active { background:#171717; color:#fff; border-color:#171717; }
.reddit-reply-badge { display:inline-flex; align-items:center; white-space:nowrap; font-size:11px; font-weight:550; border-radius:999px; background:#f3f3f3; color:#555; padding:5px 9px; }
.reddit-reply-badge.state-replied { color:#167347; background:#e9f9ef; }
.reddit-reply-badge.state-incoming { color:#6454b8; background:#f1efff; }
.reddit-reply-badge.state-waiting { color:#8b6411; background:#fff6dc; }
.inbox-list-rows {
  margin: 12px -28px 0;
  border-top: 1px solid var(--border);
}

.inbox-list-row {
  width: 100%;
  min-height: 58px;
  padding: 0 28px;
  display: grid;
  grid-template-columns: minmax(150px, 220px) 84px minmax(0, 1fr) auto 104px;
  align-items: center;
  gap: 16px;
  border-bottom: 1px solid var(--border);
  background: transparent;
  color: var(--fg-3);
  text-align: left;
  cursor: pointer;
  transition: background .12s var(--ease-out);
}

.inbox-list-row:hover {
  background: #fafafa;
}

.inbox-list-person {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
}

.inbox-list-avatar-wrap {
  position: relative;
  width: 26px;
  height: 26px;
  flex-shrink: 0;
}

.inbox-list-avatar {
  width: 26px;
  height: 26px;
  border-radius: 7px;
  object-fit: cover;
  background: var(--bg-3);
}

.inbox-list-avatar.linkedin-avatar-fallback {
  border-radius: 7px;
}

.inbox-list-avatar.linkedin-avatar-fallback svg {
  width: 14px;
  height: 14px;
}

.inbox-list-avatar-wrap .unread-dot {
  right: -3px;
  bottom: -2px;
}

.inbox-list-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--fg-4);
  font-size: 14px;
  line-height: 19px;
  font-weight: 400;
}

.inbox-list-row.unread .inbox-list-name {
  font-weight: 600;
}

.inbox-list-badge {
  display: flex;
  align-items: center;
  min-width: 0;
}

.inbox-list-preview {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--fg-3);
  font-size: 13px;
  line-height: 18px;
}

.inbox-list-row.unread .inbox-list-preview {
  color: var(--fg-4);
}

.inbox-list-channel {
  height: 24px;
  padding: 0 8px 0 6px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--fg-3);
  font-size: 12px;
  line-height: 16px;
  white-space: nowrap;
  box-shadow: 0 0 0 1px rgba(24,25,37,.09);
}

.inbox-list-channel .platform-logo {
  width: 14px;
  height: 14px;
  border-radius: 4px;
  box-shadow: none;
}

.inbox-list-time {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  color: var(--fg-2);
  font-size: 12px;
  line-height: 16px;
  white-space: nowrap;
}

.inbox-list-empty {
  padding: 40px 28px;
  color: var(--fg-2);
  font-size: 13px;
  line-height: 18px;
  text-align: center;
}

.inbox-list-error {
  padding: 18px 28px;
  color: var(--red-4);
  font-size: 12px;
  line-height: 17px;
}

.inbox-list-skeleton {
  padding: 4px 20px;
}

@media (max-width: 980px) {
  .inbox-shell.is-list { grid-template-columns: 210px minmax(0, 1fr); }
  .inbox-shell.is-thread { grid-template-columns: 300px minmax(0, 1fr); }
  .inbox-list-row { grid-template-columns: minmax(120px, 180px) 84px minmax(0, 1fr) 90px; }
  .inbox-list-channel { display: none; }
}

@media (max-width: 760px) {
  .inbox-shell.is-list { grid-template-columns: minmax(0, 1fr); }
  .inbox-shell.is-list .platform-rail { display: none; }
  .inbox-shell.is-thread { grid-template-columns: minmax(0, 1fr); }
  .inbox-shell.is-thread .thread-panel { display: none; }
  .inbox-shell.is-thread .chat-panel { display: flex; }
  .inbox-list-search { width: 160px; }
  .inbox-list-row { grid-template-columns: minmax(0, 1fr) 84px 70px; }
  .inbox-list-preview { display: none; }
}

/* ============================================================
 * Detail page (Plain thread page): list | conversation | details
 * ============================================================ */

.inbox-shell.is-thread {
  grid-template-columns: 320px minmax(0, 1fr) 320px;
}

.inbox-shell.is-list .lead-details {
  display: none;
}

.lead-details {
  min-width: 0;
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  border-left: 1px solid var(--border);
  background: var(--background);
}

.lead-details-section {
  padding: 16px 18px 18px;
  border-bottom: 1px solid var(--border);
}

.lead-details-section-title {
  margin: 0 0 12px;
  color: var(--fg-4);
  font-size: 13px;
  line-height: 18px;
  font-weight: 500;
}

.lead-details-person {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 14px;
}

.lead-details-avatar {
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  border-radius: 9px;
  object-fit: cover;
  background: var(--bg-3);
}

.lead-details-avatar.linkedin-avatar-fallback {
  border-radius: 9px;
}

.lead-details-name {
  min-width: 0;
  color: var(--fg-4);
  font-size: 15px;
  line-height: 20px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lead-details-sub {
  margin-top: 1px;
  color: var(--fg-2);
  font-size: 12px;
  line-height: 16px;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.lead-details-grid {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  row-gap: 11px;
  column-gap: 12px;
  font-size: 13px;
  line-height: 18px;
}

.lead-details-label {
  color: var(--fg-3);
}

.lead-details-value {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--fg-4);
  overflow-wrap: anywhere;
}

.lead-details-value .platform-logo {
  width: 14px;
  height: 14px;
  border-radius: 4px;
}

.lead-details-muted {
  color: var(--fg-2);
}

.lead-timeline {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.lead-timeline-item {
  position: relative;
  padding-left: 20px;
  font-size: 13px;
  line-height: 18px;
  color: var(--fg-4);
}

.lead-timeline-item::before {
  content: "";
  position: absolute;
  left: 3px;
  top: 5px;
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #6DCC93;
}

.lead-timeline-item.pending {
  color: var(--fg-2);
}

.lead-timeline-item.pending::before {
  background: transparent;
  box-shadow: inset 0 0 0 1.5px var(--fg-1);
}

.lead-timeline-item:not(:last-child)::after {
  content: "";
  position: absolute;
  left: 6.5px;
  top: 16px;
  bottom: -10px;
  width: 1px;
  background: var(--bg-a3);
}

.lead-timeline-time {
  display: block;
  color: var(--fg-2);
  font-size: 12px;
  line-height: 16px;
}

.lead-details-link {
  height: 30px;
  padding: 0 11px;
  border-radius: 7px;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  background: var(--background);
  color: var(--fg-4);
  font-size: 13px;
  line-height: 18px;
  cursor: pointer;
  box-shadow: 0 0 0 1px rgba(24,25,37,.1), 0 1px 2px rgba(24,25,37,.05);
  transition: background .12s var(--ease-out);
}

.lead-details-link:hover {
  background: #fafafa;
}

.lead-details-link:disabled {
  opacity: .5;
  cursor: default;
}

.lead-details-link .platform-logo {
  width: 14px;
  height: 14px;
  border-radius: 4px;
  box-shadow: none;
}

@media (max-width: 1280px) {
  .inbox-shell.is-thread { grid-template-columns: 280px minmax(0, 1fr) 280px; }
}

@media (max-width: 1080px) {
  .inbox-shell.is-thread { grid-template-columns: 280px minmax(0, 1fr); }
  .inbox-shell.is-thread .lead-details { display: none; }
}

@media (max-width: 760px) {
  .inbox-shell.is-thread { grid-template-columns: minmax(0, 1fr); }
}


/* ============================================================
 * Plain design tokens: surfaces, type weights, controls
 * ============================================================ */

.platform-rail { background: #f9f9fc; }
.platform-rail-header,
.thread-panel-header { font-weight: 550; font-size: 14px; }
.platform-switch-button { font-size: 14px; min-height: 32px; color: #636370; }
.platform-switch-button:hover { background: #f0f0f5; color: #1f1f28; }
.platform-switch-button.active { background: #e7e7ef; color: #1f1f28; font-weight: 550; }
.platform-rail-label { color: #8e8e9c; font-family: inherit; letter-spacing: .02em; font-size: 11px; font-weight: 475; text-transform: none; }

.inbox-list-title { font-weight: 550; letter-spacing: -.01em; }
.inbox-list-heading { font-weight: 550; }
.inbox-list-subheading { color: #636370; }
.inbox-list-rows { border-top-color: #e7e7ef; }
.inbox-list-row { border-bottom-color: #e7e7ef; }
.inbox-list-row:hover { background: #f9f9fc; }
.inbox-list-name { color: #1f1f28; font-weight: 475; }
.inbox-list-row.unread .inbox-list-name { font-weight: 550; }
.inbox-list-preview { font-size: 14px; color: #636370; }
.inbox-list-row.unread .inbox-list-preview { color: #1f1f28; }
.inbox-list-search,
.inbox-list-channel,
.lead-details-link,
.platform-custom-button { box-shadow: 0px 0px 0px 1px #20272c14, 0px 1px 1px 0px #20272c14; }
.inbox-list-time { color: #8e8e9c; }

.search-box { background: #f0f0f5; border-radius: 8px; }
.thread-row:hover { background: #f9f9fc; }
.thread-row.selected { background: #f0f0f5; }
.thread-name, .chat-profile-name, .chat-intro-name { font-weight: 475; }

.soft-action,
.chat-intro-action,
.connection-status-open-inbox {
  background: #fff;
  color: #1f1f28;
  font-weight: 475;
  border-radius: 6px;
  box-shadow: 0px 0px 0px 1px #20272c14, 0px 1px 1px 0px #20272c14;
}
.soft-action:hover,
.chat-intro-action:hover,
.connection-status-open-inbox:hover { background: #f9f9fc; }
.icon-button { box-shadow: 0px 0px 0px 1px #20272c14, 0px 1px 1px 0px #20272c14; }

.intent-badge, .connection-status-badge { font-weight: 475; border-radius: 6px; }
.connection-status-badge.requested, .intent-badge.neutral { background: #f0f0f5; color: #636370; }

.message-row.incoming .message-bubble { background: #f0f0f5; color: #1f1f28; }
.composer { border-color: #e0e0e9; box-shadow: 0px 1px 1px 0px #20272c0f; }
.composer:focus-within { border-color: #cdcddb; }

.connection-status-note { border-color: #e7e7ef; background: #fff; box-shadow: 0px 0px 0px 1px #20272c0a, 0px 1px 1px 0px #20272c0a; }
.connection-status-note strong { font-weight: 550; }

.lead-details { border-left-color: #e7e7ef; }
.lead-details-section { border-bottom-color: #e7e7ef; }
.lead-details-section-title { font-weight: 550; }
.lead-details-name { font-weight: 550; }
.lead-details-label { color: #636370; }
.lead-timeline-item::before { background: #00ab5f; }
.lead-timeline-item.pending::before { box-shadow: inset 0 0 0 1.5px #cdcddb; }
.lead-timeline-item:not(:last-child)::after { background: #e7e7ef; }


/* ============================================================
 * Plain thread page: message blocks, customer view, details
 * ============================================================ */

.message-thread { padding-top: 32px; }

.message-day {
  margin: 18px 0 12px;
  color: #1f1f28;
  font-size: 13px;
  line-height: 18px;
  font-weight: 550;
}

.message-block {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin: 0 0 12px;
}

.message-block-avatar {
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  border-radius: 8px;
  object-fit: cover;
  background: #f0f0f5;
  color: #636370;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  font-weight: 550;
}

.message-block-avatar.outgoing-initial {
  background: #6DCC93;
  color: #fff;
}

.message-block-card {
  min-width: 0;
  flex: 1;
  padding: 12px 16px 14px;
  border-radius: 10px;
  background: #f9f9fc;
  box-shadow: 0px 0px 0px 1px #20272c0f;
}

.message-block.outgoing .message-block-card {
  background: #fff;
  box-shadow: 0px 0px 0px 1px #20272c14, 0px 1px 1px 0px #20272c14;
}

.message-block-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-bottom: 4px;
}

.message-block-name {
  color: #1f1f28;
  font-size: 14px;
  line-height: 20px;
  font-weight: 550;
}

.message-block-role {
  height: 18px;
  padding: 0 6px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  background: #e2f9e8;
  color: #008046;
  font-size: 11px;
  font-weight: 475;
  align-self: center;
}

.message-block-time {
  color: #8e8e9c;
  font-size: 12px;
  line-height: 16px;
}

.message-block-text {
  color: #1f1f28;
  font-size: 14px;
  line-height: 21px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.inbox-shell.is-customer .composer-wrap { display: none; }

.handled-note { display: none; }

.inbox-shell.is-customer .handled-note {
  flex-shrink: 0;
  margin: 8px 18px 16px;
  padding: 11px 14px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  gap: 10px;
  background: #f3fcf5;
  box-shadow: 0px 0px 0px 1px #cff4d9;
  color: #074022;
  font-size: 13px;
  line-height: 18px;
}

.handled-note-dot {
  width: 8px;
  height: 8px;
  flex-shrink: 0;
  border-radius: 999px;
  background: #00ab5f;
  box-shadow: 0 0 0 3px #cff4d9;
}

.lead-details-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.lead-details-section-head .lead-details-section-title { margin: 0; }

.lead-details-chevron {
  width: 22px;
  height: 22px;
  padding: 0;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  color: #8e8e9c;
  cursor: pointer;
  transition: transform .15s ease-in-out, background .15s ease-in-out;
}

.lead-details-chevron:hover { background: #f0f0f5; }
.lead-details-chevron.collapsed { transform: rotate(-90deg); }

.lead-details-big {
  margin: 0 0 14px;
  color: #1f1f28;
  font-size: 15px;
  line-height: 20px;
  font-weight: 550;
}

.customer-chip {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.customer-logo {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  border-radius: 6px;
  object-fit: cover;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: #6DCC93;
  color: #fff;
  font-size: 11px;
  font-weight: 550;
}

.customer-chip-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #1f1f28;
  font-weight: 475;
}

.lead-details-value a {
  color: #4a52d1;
  text-decoration: none;
}

.lead-details-value a:hover { text-decoration: underline; }


/* Plain-style timeline event + status bar */
.thread-event {
  margin: 4px 0 12px 44px;
  display: flex;
  align-items: center;
  gap: 8px;
  color: #636370;
  font-size: 13px;
  line-height: 18px;
}

.thread-event strong { color: #1f1f28; font-weight: 550; }

.thread-event-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: #cdcddb;
  margin-right: 4px;
}

.thread-event-sep, .thread-event-time { color: #8e8e9c; }

.thread-status-bar {
  margin: 0 0 18px 44px;
  padding: 10px 14px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  gap: 10px;
  background: #eef2ff;
  color: #1f1f28;
  font-size: 13px;
  line-height: 18px;
}

.thread-status-bar strong { font-weight: 550; }

.thread-status-icon {
  display: inline-flex;
  color: #5c67f4;
  flex-shrink: 0;
}

.message-block-role { background: #eef2ff; color: #4a52d1; }

/* Left panel: same gray as the Activity summary panel */
.platform-rail,
.thread-panel { background: #f6f6f6; }
.platform-switch-button:hover,
.thread-row:hover { background: #ededed; }
.platform-switch-button.active,
.thread-row.selected { background: #e6e6e6; }
.thread-panel .search-box { background: #fff; box-shadow: 0px 0px 0px 1px #20272c14; }
.thread-panel .unread-dot { border-color: #f6f6f6; }
/* ============================================================
 * Same look as Dashboard / Activity / Leads: bold black headings,
 * grey pills (black when selected), simple divided rows.
 * ============================================================ */
.inbox-page { color:#111; }
.platform-rail-header,
.thread-panel-header { color:#111; font-size:15px; font-weight:600; }
.platform-rail-label { color:#8a8a8a; font-size:12px; font-weight:500; }
.platform-switch-button { min-height:40px; padding:6px 14px; border-radius:999px; color:#343434; font-size:14px; font-weight:500; }
.platform-switch-button:hover { background:#ececec; color:#111; }
.platform-switch-button.active { background:#000; color:#fff; font-weight:600; }
.platform-switch-button.active .platform-logo-glyph { background:#333; color:#fff; }

.inbox-list-inner { max-width:1200px; margin:0 auto; padding:40px 40px 60px; }
.inbox-list-title { color:#111; font-size:34px; line-height:40px; font-weight:600; letter-spacing:-.03em; }
.inbox-list-title .platform-logo { width:28px; height:28px; border-radius:8px; }
.inbox-list-search { width:300px; height:40px; padding:0 14px; border-radius:999px; background:#f3f3f3; box-shadow:none; }
.inbox-list-section { margin-top:32px; }
.inbox-list-heading { color:#111; font-size:15px; font-weight:600; }
.inbox-list-heading-count { color:#9a9a9a; }
.inbox-list-subheading { color:#5f6368; font-size:14px; }
.inbox-list-rows { margin:12px 0 0; border-top:1px solid #e6e6e6; }
.inbox-list-row { min-height:72px; padding:0 8px; border-bottom:1px solid #e6e6e6; }
.inbox-list-row:hover { background:#fafafa; }
.inbox-list-avatar-wrap, .inbox-list-avatar { width:40px; height:40px; }
.inbox-list-avatar, .inbox-list-avatar.linkedin-avatar-fallback { border-radius:999px; }
.inbox-list-name { color:#111; font-size:15px; font-weight:500; }
.inbox-list-row.unread .inbox-list-name { font-weight:700; }
.inbox-list-preview { color:#5f6368; font-size:14px; }
.inbox-list-row.unread .inbox-list-preview { color:#111; }
.inbox-list-channel { height:28px; padding:0 11px 0 7px; border-radius:999px; box-shadow:0 0 0 1px #e6e6e6; color:#343434; font-weight:500; }
.inbox-list-time { color:#9a9a9a; font-size:13px; }
.inbox-list-empty { padding:56px 28px; color:#7a7a7a; font-size:14px; }

.intent-badge, .connection-status-badge { height:24px; padding:0 10px; border-radius:999px; font-size:12px; font-weight:500; }
.intent-badge.green, .connection-status-badge.accepted { background:#ecf8f1; color:#087a4b; }
.intent-badge.amber { background:#fff7e8; color:#8a5600; }
.intent-badge.purple, .connection-status-badge.messaged { background:#eef3ff; color:#1f5fbf; }
.connection-status-badge.requested, .intent-badge.neutral { background:#f1f1f1; color:#5f5f5f; }

.search-box { height:40px; border-radius:999px; }
.thread-row { border-radius:12px; }
.thread-name { color:#111; font-size:14px; font-weight:600; }
.thread-preview { color:#5f6368; font-size:13px; }
.thread-back-button { border-radius:999px; }

.chat-header { height:72px; padding:0 24px; }
.chat-profile-name { color:#111; font-size:16px; font-weight:600; }
.chat-profile-sub { color:#6b6b6b; font-size:13px; }
.chat-intro-name { color:#111; font-size:20px; line-height:26px; font-weight:700; letter-spacing:-.02em; }
.chat-intro-username { color:#6b6b6b; font-size:14px; }

.soft-action,
.chat-intro-action,
.connection-status-open-inbox,
.lead-details-link,
.platform-custom-button {
  height:36px;
  padding:0 16px;
  border-radius:999px;
  background:#f3f3f3;
  color:#111;
  font-size:13px;
  font-weight:600;
  box-shadow:none;
}
.soft-action:hover,
.chat-intro-action:hover,
.connection-status-open-inbox:hover,
.lead-details-link:hover,
.platform-custom-button:hover { background:#e8e8e8; box-shadow:none; }
.icon-button { box-shadow:none; background:#f3f3f3; }

.message-row.outgoing .message-bubble,
.message-row.incoming .message-bubble { background:#f3f3f3; color:#111; }
.message-block-name { color:#111; font-weight:600; }
.message-block-role { background:#f1f1f1; color:#5f5f5f; border-radius:999px; }
.send-button { background:#000; box-shadow:none; }
.send-button:hover { background:#2b2b2b; }
.composer { border-color:#e6e6e6; box-shadow:none; }
.composer:focus-within { border-color:#bdbdbd; }

.lead-details-section { padding:20px 22px; border-bottom-color:#eeeeee; }
.lead-details-section-title { color:#111; font-size:15px; font-weight:700; }
.lead-details-name { color:#111; font-size:16px; font-weight:700; }
.lead-details-avatar, .lead-details-avatar.linkedin-avatar-fallback { border-radius:999px; }
.lead-details-label { color:#6b6b6b; }
.lead-details-value { color:#111; }
.lead-timeline-item::before { background:#000; }

/* ============================================================
 * Uber web style: white surfaces, heavy black headings, grey filled
 * inputs (radius 8), black rectangular primary buttons, grey pills
 * for secondary actions, list rows with a chevron, grey summary panel.
 * ============================================================ */
.inbox-page { background:#fff; color:#000; font-family:"Inter",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
.inbox-shell { background:#fff; }

/* Left nav: white, like Uber's sub navigation */
.platform-rail,
.thread-panel { background:#fff; }
.platform-rail { border-right:1px solid #eeeeee; }
.platform-rail-header { min-height:64px; padding:0 24px; border-bottom:0; color:#000; font-size:18px; font-weight:700; letter-spacing:-.01em; }
.platform-rail-inner { padding:8px 16px; }
.platform-rail-label { margin:0 8px 10px; color:#5e5e5e; font-size:13px; font-weight:500; }
.platform-switch-button {
  position:relative;
  min-height:48px;
  padding:0 12px;
  gap:12px;
  border-radius:8px;
  color:#000;
  font-size:16px;
  font-weight:500;
}
.platform-switch-button:hover { background:#f3f3f3; color:#000; }
.platform-switch-button.active { background:#f3f3f3; color:#000; font-weight:700; }
.platform-switch-button.active::before {
  content:"";
  position:absolute;
  left:-16px;
  top:10px;
  bottom:10px;
  width:4px;
  border-radius:0 4px 4px 0;
  background:#000;
}
.platform-switch-button.active .platform-logo-glyph { background:#e8e8e8; color:#000; }
.platform-logo { width:22px; height:22px; border-radius:6px; }

/* Conversation list: big heading, grey search, chevron rows */
.inbox-list-inner { max-width:1100px; padding:56px 40px 80px; }
.inbox-list-top { align-items:flex-end; }
.inbox-list-title { font-size:44px; line-height:50px; font-weight:700; letter-spacing:-.035em; color:#000; }
.inbox-list-title .platform-logo { display:none; }
.inbox-list-search { width:340px; height:48px; padding:0 16px; border-radius:8px; background:#f3f3f3; box-shadow:none; }
.inbox-list-search input { font-size:15px; }
.inbox-list-section { margin-top:40px; }
.inbox-list-heading { font-size:22px; line-height:28px; font-weight:700; letter-spacing:-.02em; }
.inbox-list-heading-count { font-size:18px; font-weight:500; color:#afafaf; }
.inbox-list-subheading { margin-top:4px; color:#5e5e5e; font-size:15px; }
.inbox-list-rows { margin-top:16px; border-top:0; }
.inbox-list-row {
  min-height:80px;
  padding:0 44px 0 0;
  border-bottom:1px solid #eeeeee;
  background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='18' height='18' viewBox='0 0 24 24' fill='none' stroke='%23000' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m9 6 6 6-6 6'/%3E%3C/svg%3E") no-repeat right 8px center;
}
.inbox-list-row:hover { background-color:transparent; }
.inbox-list-row:hover .inbox-list-name { text-decoration:underline; text-underline-offset:3px; }
.inbox-list-avatar-wrap, .inbox-list-avatar { width:44px; height:44px; }
.inbox-list-name { font-size:16px; font-weight:500; color:#000; }
.inbox-list-row.unread .inbox-list-name { font-weight:700; }
.inbox-list-preview { color:#5e5e5e; font-size:15px; }
.inbox-list-channel { height:30px; padding:0 12px 0 8px; border-radius:999px; background:#f3f3f3; box-shadow:none; color:#000; }
.inbox-list-time { color:#5e5e5e; font-size:14px; }
.inbox-list-empty { padding:72px 20px; color:#5e5e5e; font-size:15px; }

/* Tags */
.intent-badge, .connection-status-badge { height:26px; padding:0 10px; border-radius:6px; font-size:12.5px; font-weight:600; }
.intent-badge.green, .connection-status-badge.accepted { background:#e6f4ea; color:#05944f; }
.intent-badge.neutral, .connection-status-badge.requested { background:#f3f3f3; color:#000; }
.intent-badge.purple, .connection-status-badge.messaged { background:#000; color:#fff; }

/* Thread mode: conversation list as a floating card, like "Get a ride" */
/* All three columns run full height, no card, no shadow. */
.inbox-shell.is-thread { padding:0; gap:0; background:#fff; }
.inbox-shell.is-thread .thread-panel {
  height:100%;
  margin:0;
  border:0;
  border-right:1px solid #eeeeee;
  border-radius:0;
  box-shadow:none;
  overflow:hidden;
}
.thread-panel-header { min-height:64px; padding:0 16px; border-bottom:0; font-size:20px; font-weight:700; letter-spacing:-.02em; }
.thread-back-button { width:40px; height:40px; border-radius:999px; background:#f3f3f3; color:#000; }
.thread-back-button:hover { background:#e8e8e8; }
.thread-panel-title .platform-logo { display:none; }
.search-area { padding:0 16px 12px; }
.search-box,
.thread-panel .search-box { height:48px; padding:0 14px; border-radius:8px; background:#f3f3f3; box-shadow:none; }
.search-box input { font-size:15px; }
.thread-list { padding:0 8px 12px; }
.thread-row { min-height:72px; padding:10px; border-radius:8px; }
.thread-row:hover { background:#f6f6f6; }
.thread-row.selected { background:#f3f3f3; }
.thread-panel .unread-dot { border-color:#fff; background:#000; }
.unread-dot { background:#000; }
.thread-name { font-size:15px; font-weight:600; color:#000; }
.thread-time { color:#5e5e5e; font-size:12px; }
.thread-preview { color:#5e5e5e; font-size:13.5px; }

/* Conversation */
.chat-panel { background:#fff; }
.chat-header { height:80px; padding:0 32px; border-bottom:1px solid #eeeeee; }
.chat-avatar { width:48px; height:48px; }
.chat-profile-name { font-size:18px; font-weight:700; letter-spacing:-.01em; color:#000; }
.chat-profile-sub { color:#5e5e5e; font-size:14px; }
.chat-intro { padding:48px 24px 32px; }
.chat-intro .chat-avatar { width:88px; height:88px; }
.chat-intro-name { margin-top:16px; font-size:28px; line-height:34px; font-weight:700; letter-spacing:-.03em; color:#000; }
.chat-intro-username { margin-top:6px; color:#5e5e5e; font-size:15px; }

.message-area { padding:0 32px 12px; }
.message-day { color:#000; font-size:14px; font-weight:700; }
.conversation-context { color:#5e5e5e; font-size:13px; }
.message-bubble { padding:12px 16px; border-radius:12px; font-size:15px; line-height:22px; }
.message-row.incoming .message-bubble { background:#f3f3f3; color:#000; border-bottom-left-radius:4px; }
.message-row.outgoing .message-bubble { background:#000; color:#fff; border-bottom-right-radius:4px; }
.message-block-card { border-radius:12px; }
.message-block-name { color:#000; font-weight:700; }
.message-block-role { border-radius:6px; background:#f3f3f3; color:#000; }
.message-meta { color:#afafaf; font-size:12px; }

.connection-status-note {
  max-width:560px;
  padding:20px 24px;
  border:1px solid #eeeeee;
  border-radius:12px;
  background:#fff;
  box-shadow:0 4px 16px rgba(0,0,0,.06);
  color:#000;
  font-size:15px;
  line-height:22px;
  text-align:left;
}
.connection-status-note strong { font-weight:700; }

/* Composer: grey filled field + black send button */
.composer-wrap { padding:12px 32px 24px; }
.composer { min-height:56px; padding:6px 6px 6px 12px; border:0; border-radius:8px; background:#f3f3f3; box-shadow:none; }
.composer:focus-within { background:#eeeeee; box-shadow:inset 0 0 0 2px #000; }
.composer textarea { font-size:15px; line-height:22px; color:#000; }
.composer textarea::placeholder { color:#5e5e5e; }
.send-button { width:48px; height:44px; padding:0; border-radius:8px; background:#000; color:#fff; font-size:15px; font-weight:600; box-shadow:none; }
.send-button:hover { background:#333; }
.composer-icon-button:hover { background:#e2e2e2; }

/* Secondary buttons: grey pills, like "I forgot my password" */
.soft-action,
.chat-intro-action,
.connection-status-open-inbox,
.lead-details-link,
.platform-custom-button {
  height:40px;
  padding:0 16px;
  border-radius:999px;
  background:#f3f3f3;
  color:#000;
  font-size:14px;
  font-weight:600;
  box-shadow:none;
}
.soft-action:hover,
.chat-intro-action:hover,
.connection-status-open-inbox:hover,
.lead-details-link:hover,
.platform-custom-button:hover { background:#e8e8e8; }
.icon-button { width:40px; height:40px; background:#f3f3f3; color:#000; box-shadow:none; }
.icon-button:hover { background:#e8e8e8; }

/* Details: grey summary panel, like Uber's voucher summary */
.lead-details { background:#f6f6f6; border-left:0; }
.lead-details-section { padding:28px 28px; border-bottom:1px solid #e2e2e2; }
.lead-details-section-title { margin-bottom:16px; color:#000; font-size:20px; line-height:26px; font-weight:700; letter-spacing:-.02em; }
.lead-details-name { color:#000; font-size:17px; font-weight:700; }
.lead-details-sub { color:#5e5e5e; font-size:13.5px; }
.lead-details-avatar { width:48px; height:48px; border-radius:999px; }
.lead-details-grid { row-gap:14px; font-size:15px; line-height:22px; }
.lead-details-label { color:#5e5e5e; }
.lead-details-value { color:#000; }
.lead-timeline-item { font-size:15px; color:#000; }
.lead-timeline-item::before { background:#000; }
.lead-timeline-item.pending::before { box-shadow:inset 0 0 0 2px #afafaf; }
.lead-timeline-item:not(:last-child)::after { background:#000; width:2px; left:6px; }
.lead-timeline-time { color:#5e5e5e; font-size:13px; }

/* Empty state: big heading like "Download your data" */
.empty-chat-icon { width:64px; height:64px; background:#f3f3f3; color:#000; }
.empty-chat-title { margin-top:20px; color:#000; font-size:28px; line-height:34px; font-weight:700; letter-spacing:-.03em; }
.empty-chat-copy { margin-top:8px; color:#5e5e5e; font-size:15px; line-height:22px; }

@media (max-width:760px) {
  .inbox-list-inner { padding:32px 16px 60px; }
  .inbox-list-title { font-size:32px; line-height:38px; }
  .inbox-list-search { width:100%; }
  .inbox-list-top { flex-direction:column; align-items:stretch; }
  .inbox-shell.is-thread .thread-panel { margin:0; height:100%; border-radius:0; }
}

/* Message blocks: readable, no black cards. Your side light grey,
   their side white with a thin border. */
.message-block .message-block-card,
.message-block.outgoing .message-block-card {
  border-radius:12px;
  box-shadow:none;
}
.message-block.outgoing .message-block-card { background:#f3f3f3; border:1px solid #f3f3f3; color:#000; }
.message-block:not(.outgoing) .message-block-card { background:#fff; border:1px solid #e8e8e8; color:#000; }
.message-block .message-block-name,
.message-block.outgoing .message-block-name { color:#000; font-weight:700; }
.message-block .message-block-time,
.message-block.outgoing .message-block-time { color:#5e5e5e; }
.message-block .message-block-text,
.message-block.outgoing .message-block-text { color:#000; font-size:15px; line-height:23px; }

/* One header line across all three columns: same 72px height,
   same divider under the list header, chat header and "Lead details". */
.inbox-shell.is-thread .thread-panel-header,
.inbox-shell.is-thread .chat-header {
  height:60px;
  min-height:60px;
  border-bottom:1px solid #eeeeee;
}
.inbox-shell.is-thread .thread-panel-header { padding:0 16px; font-size:18px; }
.inbox-shell.is-thread .chat-header { padding:0 28px; }
.inbox-shell.is-thread .chat-header .chat-avatar { width:36px; height:36px; }
.inbox-shell.is-thread .chat-profile-name { font-size:16px; line-height:20px; }
.inbox-shell.is-thread .chat-profile-sub { font-size:13px; line-height:16px; }
.inbox-shell.is-thread .chat-header .soft-action, .inbox-shell.is-thread .chat-header .icon-button { height:34px; }
.inbox-shell.is-thread .chat-header .icon-button { width:34px; }
.thread-back-button { width:32px; height:32px; }
.lead-details > .lead-details-section:first-child { padding-top:0; }
.lead-details > .lead-details-section:first-child .lead-details-section-head {
  height:60px;
  margin:0 -28px 20px;
  padding:0 28px;
  display:flex;
  align-items:center;
  justify-content:space-between;
  border-bottom:1px solid #e2e2e2;
}
.lead-details > .lead-details-section:first-child .lead-details-section-head .lead-details-section-title { margin:0; font-size:18px; }

/* Smaller search under the list header */
.inbox-shell.is-thread .search-area { padding:12px 16px 8px; }
.inbox-shell.is-thread .search-box,
.inbox-shell.is-thread .thread-panel .search-box {
  height:38px;
  padding:0 12px;
  border-radius:8px;
  background:#f3f3f3;
}
.inbox-shell.is-thread .search-box input { font-size:14px; }

/* Message field grows with long messages; buttons stay at the bottom. */
.composer { align-items:flex-end; }
.composer textarea { min-height:44px; max-height:340px; overflow-y:auto; padding:11px 4px; }
.composer .composer-icon-button { margin-bottom:5px; }
.composer .send-button { margin-bottom:0; }

`;

type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

function cleanId(value: unknown): string {
  if (Array.isArray(value)) return cleanId(value[0]);

  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return (
      cleanId(record.organisationId) ||
      cleanId(record.organizationId) ||
      cleanId(record.workspaceId) ||
      cleanId(record.id)
    );
  }

  const raw = String(value ?? "").trim();

  if (
    !raw ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  return raw;
}

function cleanText(value: unknown): string {
  return String(value ?? "").trim();
}

function normalizeRedditUsername(value: unknown): string {
  return cleanText(value)
    .replace(/^https?:\/\/(?:www\.)?reddit\.com\/user\//i, "")
    .replace(/^\/?u\//i, "")
    .replace(/^@/, "")
    .replace(/\/+$/, "")
    .trim();
}

function normalizeRedditAvatar(value: unknown): string {
  const raw = cleanText(value)
    .replaceAll("&amp;", "&")
    .replaceAll("\\u0026", "&");

  if (!raw) return "";
  if (raw.startsWith("//")) return `https:${raw}`;
  if (/^http:\/\//i.test(raw)) {
    return raw.replace(/^http:\/\//i, "https://");
  }

  return raw;
}

function getRedditFallbackAvatar(username: string) {
  let hash = 0;

  for (const character of username) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  return `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${hash % 8}.png`;
}

function firestoreTimeToMillis(value: unknown): number {
  if (
    value &&
    typeof value === "object" &&
    "toMillis" in value &&
    typeof (value as { toMillis?: unknown }).toMillis === "function"
  ) {
    try {
      return (value as { toMillis: () => number }).toMillis();
    } catch {
      return 0;
    }
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  const parsed = Date.parse(cleanText(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatRelativeTime(value: unknown): string {
  const timestamp = firestoreTimeToMillis(value);
  if (!timestamp) return "";

  const diff = Math.max(0, Date.now() - timestamp);
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (diff < minute) return "now";
  if (diff < hour) return `${Math.floor(diff / minute)}m`;
  if (diff < day) return `${Math.floor(diff / hour)}h`;
  if (diff < 7 * day) return `${Math.floor(diff / day)}d`;

  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(new Date(timestamp));
}

function formatMessageTime(value: unknown): string {
  const timestamp = firestoreTimeToMillis(value);
  if (!timestamp) return "";

  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(timestamp));
}

function connectionStateLabel(state: LinkedInConnectionState): string {
  if (state === "accepted") return "Accepted";
  if (state === "messaged") return "Messaged";
  return "Requested";
}

function normalizeLinkedInConnectionLead(
  id: string,
  data: Record<string, unknown>
): LinkedInConnectionLead | null {
  const platform = cleanText(data.platform || data.source).toLowerCase();
  const linkedinProviderId = cleanId(
    data.linkedinId ||
    data.linkedinProviderId ||
    data.providerId ||
    data.provider_id
  );

  const outreachStatus = cleanText(data.outreachStatus).toLowerCase();
  const requestedAtMs = firestoreTimeToMillis(
    data.linkedinInviteSentAt ||
    data.manualConnectionRequestSentAt ||
    data.outreachSentAt ||
    data.lastConnectionCheckAt
  );

  const requestEvidence = Boolean(
    requestedAtMs ||
    data.manualConnectionRequest === true ||
    data.linkedinInviteAlreadyExisted === true ||
    [
      "connection_requested",
      "connection_request_sent",
      "invite_sent",
      "invitation_sent",
      "connection_pending",
      "request_sent",
      "requested",
      "connected",
      "accepted",
      "message_sent",
      "dm_sent",
      "sent",
      "replied",
      "interested",
      "qualified",
      "meeting",
      "booked",
    ].includes(outreachStatus)
  );

  const isLinkedIn =
    platform === "linkedin" ||
    Boolean(linkedinProviderId) ||
    Boolean(cleanText(data.linkedinProfileUrl));

  if (!isLinkedIn || !requestEvidence) {
    return null;
  }

  const acceptedAtMs = firestoreTimeToMillis(
    data.linkedinConnectedAt ||
    data.linkedinConnectionAcceptedAt ||
    data.connectionAcceptedAt
  );

  const messagedAtMs = firestoreTimeToMillis(
    data.linkedinFirstMessageSentAt ||
    data.postAcceptanceMessageSentAt ||
    data.lastOutgoingMessageAt ||
    data.outreachSentAt
  );

  const messageEvidence = Boolean(
    data.linkedinFirstMessageSentAt ||
    data.postAcceptanceMessageSentAt ||
    cleanText(data.unipileMessageId) ||
    [
      "message_sent",
      "dm_sent",
      "sent",
      "replied",
      "interested",
      "qualified",
      "meeting",
      "booked",
    ].includes(outreachStatus)
  );

  const acceptedEvidence = Boolean(
    data.linkedinConnectionAccepted === true ||
    data.linkedinConnectionRequestStatus === "accepted" ||
    acceptedAtMs ||
    messageEvidence ||
    ["connected", "accepted"].includes(outreachStatus)
  );

  const state: LinkedInConnectionState =
    messageEvidence
      ? "messaged"
      : acceptedEvidence
        ? "accepted"
        : "requested";

  const publicIdentifier = cleanText(
    data.linkedinPublicIdentifier ||
    data.publicIdentifier ||
    data.linkedinUsername
  );

  const displayName =
    cleanText(
      data.displayName ||
      data.fullName ||
      data.name ||
      data.username
    ) ||
    publicIdentifier ||
    "LinkedIn member";

  const profileUrl =
    cleanText(data.linkedinProfileUrl || data.profileUrl) ||
    (publicIdentifier
      ? `https://www.linkedin.com/in/${encodeURIComponent(publicIdentifier)}`
      : "");

  return {
    id,
    name: displayName,
    avatar: normalizeRedditAvatar(
      data.avatarUrl ||
      data.profilePictureUrl ||
      data.profile_picture_url ||
      data.publicPictureUrl
    ),
    headline: cleanText(data.headline || data.jobTitle),
    companyName: cleanText(data.companyName || data.facilityName),
    profileUrl,
    linkedinProviderId,
    publicIdentifier,
    state,
    requestedAtMs,
    acceptedAtMs,
    messagedAtMs,
    conversationId: cleanId(
      data.linkedinChatDocumentId ||
      data.linkedinConversationDocumentId ||
      data.banticoLinkedinConversationId
    ),
    outreachStatus,
    hiddenFromCustomer: data.hiddenFromCustomer === true,
    // Only show the note recorded after the invitation was sent.
    // Individual requests (LinkedInLeadDiscovery) and campaign requests
    // (runLinkedInCampaignOutreach) use different sent-note field names.
    connectionRequestMessage: cleanText(
      data.linkedinConnectionNoteSent ||
      data.connectionRequestMessageSent
    ),
    connectionRequestNoteMode:
      data.linkedinConnectionNoteMode === "with_note" ||
      data.linkedinConnectionNoteMode === "without_note"
        ? data.linkedinConnectionNoteMode
        : "",
  };
}

function ConnectionStatusBadge({
  state,
}: {
  state: LinkedInConnectionState;
}) {
  return (
    <span className={`connection-status-badge ${state}`}>
      {connectionStateLabel(state)}
    </span>
  );
}

function normalizeIntent(
  data: Record<string, unknown>
): Conversation["intent"] | undefined {
  const candidates = [
    data.intent,
    data.intentLabel,
    data.leadIntent,
    data.classification,
    data.replyIntent,
    data.status,
  ]
    .map((value) => cleanText(value).toLowerCase())
    .filter(Boolean);

  for (const value of candidates) {
    if (value.includes("pricing")) return "Pricing";
    if (value.includes("demo")) return "Demo";
    if (
      value.includes("interested") ||
      value.includes("positive")
    ) {
      return "Interested";
    }
    if (
      value.includes("follow") ||
      value.includes("reply")
    ) {
      return "Follow up";
    }
  }

  return undefined;
}

function normalizeInboxTab(
  data: Record<string, unknown>,
  intent?: Conversation["intent"]
): InboxTab {
  const raw = [
    data.tab,
    data.inboxTab,
    data.bucket,
    data.category,
    data.folder,
    data.status,
  ]
    .map((value) => cleanText(value).toLowerCase())
    .find(Boolean);

  if (
    raw === "requests" ||
    raw === "request" ||
    raw === "message_request"
  ) {
    return "requests";
  }

  if (
    raw === "interested" ||
    intent === "Interested" ||
    intent === "Pricing" ||
    intent === "Demo"
  ) {
    return "interested";
  }

  return "primary";
}

function getConversationUsername(
  data: Record<string, unknown>
): string {
  return normalizeRedditUsername(
    data.participantUsername ||
    data.username ||
    data.redditUsername ||
    data.participantName ||
    data.name
  );
}

function getConversationAvatar(
  data: Record<string, unknown>,
  username: string
): string {
  return (
    normalizeRedditAvatar(data.participantPicture) ||
    getRedditFallbackAvatar(username || "reddit")
  );
}

function getConversationPreview(
  data: Record<string, unknown>
): string {
  return (
    cleanText(data.lastMessage) ||
    cleanText(data.preview) ||
    cleanText(data.messagePreview) ||
    cleanText(data.snippet) ||
    "No messages yet"
  );
}

function getConversationUpdatedValue(
  data: Record<string, unknown>
): unknown {
  return (
    data.lastMessageAt ||
    data.lastMessageTimestamp ||
    data.updatedTime ||
    data.updatedAt ||
    data.syncedAt ||
    data.createdAt
  );
}

function normalizeConversation(
  id: string,
  data: Record<string, unknown>
): Conversation {
  const username = getConversationUsername(data);
  const intent = normalizeIntent(data);
  const updatedValue = getConversationUpdatedValue(data);

  const unread =
    data.unread === true ||
    data.needsReply === true ||
    Number(data.unreadCount || 0) > 0;

  return {
    id,
    platform: "reddit",
    zernioConversationId:
      cleanId(data.zernioConversationId || data.id),
    zernioAccountId:
      cleanId(data.zernioAccountId || data.accountId),
    username,
    name:
      username
        ? `u/${username}`
        : cleanText(data.participantName) ||
          "Reddit user",
    avatar:
      getConversationAvatar(data, username),
    preview:
      getConversationPreview(data),
    time:
      formatRelativeTime(updatedValue),
    updatedAtMs:
      firestoreTimeToMillis(updatedValue),
    unread,
    tab:
      normalizeInboxTab(data, intent),
    intent,
  };
}

function normalizeLinkedInConversation(
  id: string,
  data: Record<string, unknown>
): Conversation {
  const name =
    cleanText(data.participantName) ||
    cleanText(data.name) ||
    "LinkedIn user";

  const publicIdentifier =
    cleanText(data.publicIdentifier);

  const providerId =
    cleanId(
      data.participantId ||
      data.linkedinProviderId
    );

  const username =
    publicIdentifier ||
    providerId ||
    name;

  const updatedValue =
    getConversationUpdatedValue(data);

  const unread =
    data.unread === true ||
    Number(data.unreadCount || 0) > 0;

  const picture =
    normalizeRedditAvatar(
      data.participantPicture ||
      data.participantAvatar
    );

  const profileUrl =
    publicIdentifier
      ? `https://www.linkedin.com/in/${encodeURIComponent(publicIdentifier)}`
      : "";

  return {
    id,
    platform: "linkedin",
    hiddenFromCustomer: data.hiddenFromCustomer === true,
    zernioConversationId:
      cleanId(
        data.unipileChatId ||
        data.chatId ||
        data.id
      ),
    zernioAccountId:
      cleanId(
        data.unipileAccountId ||
        data.accountId
      ),
    username,
    name,
    avatar: picture,
    preview:
      getConversationPreview(data),
    time:
      formatRelativeTime(updatedValue),
    updatedAtMs:
      firestoreTimeToMillis(updatedValue),
    unread,
    tab: "primary",
    headline:
      cleanText(data.participantHeadline),
    profileUrl:
      profileUrl || undefined,
  };
}

function normalizeMessage(
  id: string,
  data: Record<string, unknown>
): Message | null {
  const text =
    cleanText(data.message) ||
    cleanText(data.text) ||
    cleanText(data.body) ||
    cleanText(data.content);

  if (!text) return null;

  const directionValue =
    cleanText(data.direction).toLowerCase();

  const outgoing =
    directionValue === "outgoing" ||
    directionValue === "sent" ||
    data.isIncoming === false ||
    data.incoming === false ||
    data.isMine === true ||
    data.fromMe === true;

  const createdValue =
    data.sentAt ||
    data.createdAt ||
    data.timestamp ||
    data.createdTime ||
    data.updatedAt;

  const source = cleanText(data.source).toLowerCase();
  const sentByBantico =
    outgoing &&
    (data.automated === true ||
      Boolean(cleanText(data.automationType)) ||
      Boolean(cleanText(data.campaignId)) ||
      Boolean(cleanText(data.sentByUid)) ||
      /bantico|campaign|follow|opener|automation|flow/.test(source));

  return {
    id,
    sentByBantico,
    direction:
      outgoing ? "outgoing" : "incoming",
    text,
    time:
      formatMessageTime(createdValue),
    createdAtMs:
      firestoreTimeToMillis(createdValue),
  };
}

type SyncRedditChatsResult = {
  success?: boolean;
  conversationsFound?: number;
  conversationsSynced?: number;
  messagesSynced?: number;
};

type SendRedditMessageResult = {
  success?: boolean;
  accountId?: string;
  conversationId?: string;
  messageId?: string;
  sentAt?: string;
};


type SyncLinkedInInboxResult = {
  success?: boolean;
  accountId?: string;
  conversationsFound?: number;
  conversationsSynced?: number;
  conversationsFailed?: number;
  messagesSynced?: number;
};

type SendLinkedInMessageResult = {
  ok?: boolean;
  success?: boolean;
  conversationId?: string;
  chatId?: string;
  accountId?: string;
  messageId?: string;
  reservationId?: string;
  dailyUsed?: number;
  dailyLimit?: number;
  dailyRemaining?: number;
  weeklyUsed?: number;
  weeklyLimit?: number;
  weeklyRemaining?: number;
};

type CallableResponse<T> = {
  result?: T;
  error?: {
    message?: string;
  };
};

async function syncRedditChatsFromZernio(
  user: User,
  workspaceContext: BanticoWorkspaceContext
): Promise<SyncRedditChatsResult> {
  const idToken = await user.getIdToken();

  const response = await fetch(
    SYNC_REDDIT_CHATS_URL,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${idToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        data: {
          organisationId:
            workspaceContext.organisationId,
          workspaceId:
            workspaceContext.workspaceId,
        },
      }),
    }
  );

  const payload = (await response
    .json()
    .catch(() => ({}))) as CallableResponse<SyncRedditChatsResult>;

  if (!response.ok || payload.error) {
    throw new Error(
      payload.error?.message ||
        `Reddit inbox sync failed with status ${response.status}.`
    );
  }

  return payload.result ?? {};
}

async function syncLinkedInInboxFromUnipile(
  workspaceContext: BanticoWorkspaceContext
): Promise<SyncLinkedInInboxResult> {
  if (!auth.currentUser) {
    throw new Error("Please sign in to load LinkedIn conversations.");
  }

  const functions =
    getFunctions(
      auth.app,
      "europe-west3"
    );

  const syncLinkedInInbox =
    httpsCallable<
      {
        organisationId: string;
        workspaceId: string;
        maxChats?: number;
        messagesPerChat?: number;
      },
      SyncLinkedInInboxResult
    >(
      functions,
      "syncLinkedInInbox",
      {
        timeout: 300_000,
      }
    );

  const response =
    await syncLinkedInInbox({
      organisationId:
        workspaceContext.organisationId,
      workspaceId:
        workspaceContext.workspaceId,
      maxChats: 50,
      messagesPerChat: 100,
    });

  return response.data || {};
}

async function sendLinkedInMessageThroughUnipile(
  workspaceContext: BanticoWorkspaceContext,
  conversationId: string,
  message: string
): Promise<SendLinkedInMessageResult> {
  if (!auth.currentUser) {
    throw new Error(
      "Please sign in again before sending a LinkedIn message."
    );
  }

  const functions =
    getFunctions(
      auth.app,
      "europe-west3"
    );

  const sendLinkedInMessage =
    httpsCallable<
      {
        organisationId: string;
        workspaceId: string;
        conversationId: string;
        message: string;
      },
      SendLinkedInMessageResult
    >(
      functions,
      "sendLinkedInMessage",
      {
        timeout: 60_000,
      }
    );

  const response =
    await sendLinkedInMessage({
      organisationId:
        workspaceContext.organisationId,
      workspaceId:
        workspaceContext.workspaceId,
      conversationId,
      message,
    });

  if (
    response.data?.success === false ||
    response.data?.ok === false
  ) {
    throw new Error(
      "LinkedIn message could not be sent."
    );
  }

  return response.data || {};
}

type SyncLinkedInConnectionStatusesResult = {
  success?: boolean;
  checkedCount?: number;
  acceptedCount?: number;
  pendingCount?: number;
};

type SendLinkedInLeadMessageResult = {
  ok?: boolean;
  success?: boolean;
  leadId?: string;
  conversationId?: string;
  chatId?: string;
  messageId?: string;
};

async function syncLinkedInConnectionStatusesThroughUnipile(
  workspaceContext: BanticoWorkspaceContext
): Promise<SyncLinkedInConnectionStatusesResult> {
  if (!auth.currentUser) {
    throw new Error("Please sign in to sync LinkedIn connection statuses.");
  }

  const functions = getFunctions(auth.app, "europe-west3");
  const syncStatuses = httpsCallable<
    {
      organisationId: string;
      workspaceId: string;
    },
    SyncLinkedInConnectionStatusesResult
  >(
    functions,
    "syncLinkedInConnectionStatusesNow",
    { timeout: 120_000 }
  );

  const response = await syncStatuses({
    organisationId: workspaceContext.organisationId,
    workspaceId: workspaceContext.workspaceId,
  });

  return response.data || {};
}

async function sendLinkedInLeadMessageThroughUnipile(
  workspaceContext: BanticoWorkspaceContext,
  leadId: string,
  message: string
): Promise<SendLinkedInLeadMessageResult> {
  if (!auth.currentUser) {
    throw new Error("Please sign in again before sending a LinkedIn message.");
  }

  const functions = getFunctions(auth.app, "europe-west3");
  const sendLinkedInLeadMessage = httpsCallable<
    {
      organisationId: string;
      workspaceId: string;
      leadId: string;
      message: string;
    },
    SendLinkedInLeadMessageResult
  >(
    functions,
    "sendLinkedInLeadMessage",
    { timeout: 60_000 }
  );

  const response = await sendLinkedInLeadMessage({
    organisationId: workspaceContext.organisationId,
    workspaceId: workspaceContext.workspaceId,
    leadId,
    message,
  });

  if (response.data?.success === false || response.data?.ok === false) {
    throw new Error("LinkedIn message could not be sent.");
  }

  return response.data || {};
}

async function sendRedditMessageThroughZernio(
  user: User,
  workspaceContext: BanticoWorkspaceContext,
  conversationId: string,
  message: string
): Promise<SendRedditMessageResult> {
  const idToken = await user.getIdToken();

  const response = await fetch(
    SYNC_REDDIT_CHATS_URL,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${idToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        data: {
          action: "send_message",
          organisationId: workspaceContext.organisationId,
          workspaceId: workspaceContext.workspaceId,
          conversationId,
          message,
        },
      }),
    }
  );

  const payload = (await response
    .json()
    .catch(() => ({}))) as CallableResponse<SendRedditMessageResult>;

  if (!response.ok || payload.error) {
    throw new Error(
      payload.error?.message ||
        `Reddit message send failed with status ${response.status}.`
    );
  }

  if (payload.result?.success === false) {
    throw new Error("Reddit message could not be sent.");
  }

  return payload.result ?? {};
}

function SearchIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
      <circle
        cx="7"
        cy="7"
        r="4.5"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <path
        d="M10.5 10.5L14 14"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ComposeIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
      <path
        d="M7 2.5H3.75A1.75 1.75 0 0 0 2 4.25v8A1.75 1.75 0 0 0 3.75 14h8A1.75 1.75 0 0 0 13.5 12.25V9"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M6 10L6.45 7.95L11.55 2.85a1.3 1.3 0 0 1 1.84 0l.76.76a1.3 1.3 0 0 1 0 1.84L9.05 10.55L7 11l-1-.99Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ChevronDown() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
      <path
        d="M3 4.5L6 7.5L9 4.5"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function EmojiIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
      <circle
        cx="12"
        cy="12"
        r="9"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <circle cx="9" cy="10" r="1" fill="currentColor" />
      <circle cx="15" cy="10" r="1" fill="currentColor" />
      <path
        d="M8.5 14.5C9.4 15.6 10.55 16.2 12 16.2C13.45 16.2 14.6 15.6 15.5 14.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

function SendIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
      <path
        d="M2 8L14 2.5L10.5 13.5L7.5 9.5L2 8Z"
        fill="currentColor"
      />
    </svg>
  );
}

function MoreIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
      <circle cx="3" cy="8" r="1" fill="currentColor" />
      <circle cx="8" cy="8" r="1" fill="currentColor" />
      <circle cx="13" cy="8" r="1" fill="currentColor" />
    </svg>
  );
}

function InboxThreadSkeleton() {
  return (
    <>
      {Array.from({ length: 7 }).map((_, index) => (
        <div className="thread-skeleton-row" key={index} aria-hidden="true">
          <div className="thread-skeleton-avatar inbox-skeleton" />
          <div className="thread-skeleton-copy">
            <div className="thread-skeleton-name inbox-skeleton" />
            <div className="thread-skeleton-preview inbox-skeleton" />
          </div>
        </div>
      ))}
    </>
  );
}

function InboxChatSkeleton() {
  return (
    <div className="chat-skeleton" aria-hidden="true">
      <div className="chat-skeleton-header">
        <div className="chat-skeleton-header-avatar inbox-skeleton" />
        <div className="chat-skeleton-header-copy">
          <div className="chat-skeleton-header-name inbox-skeleton" />
          <div className="chat-skeleton-header-sub inbox-skeleton" />
        </div>
      </div>

      <div className="chat-skeleton-body">
        <div className="chat-skeleton-profile inbox-skeleton" />
        <div className="chat-skeleton-profile-name inbox-skeleton" />
        <div className="chat-skeleton-profile-sub inbox-skeleton" />

        <div className="chat-skeleton-messages">
          <div className="chat-skeleton-bubble left inbox-skeleton" />
          <div className="chat-skeleton-bubble right inbox-skeleton" />
          <div className="chat-skeleton-bubble left inbox-skeleton" />
        </div>
      </div>

      <div className="chat-skeleton-composer">
        <div className="chat-skeleton-composer-inner inbox-skeleton" />
      </div>
    </div>
  );
}

function IntentBadge({ value }: { value?: Conversation["intent"] }) {
  if (!value) return null;

  const className =
    value === "Interested" || value === "Demo"
      ? "green"
      : value === "Pricing"
        ? "purple"
        : value === "Follow up"
          ? "neutral"
          : "neutral";

  return <span className={`intent-badge ${className}`}>{value}</span>;
}

function formatAgo(ms: number): string {
  if (!ms) return "";
  const diff = Math.max(0, Date.now() - ms);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return "just now";
  if (diff < hour) return `${Math.floor(diff / minute)}min ago`;
  if (diff < day) return `${Math.floor(diff / hour)}h ago`;
  if (diff < 7 * day) return `${Math.floor(diff / day)}d ago`;
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(new Date(ms));
}

function BackIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M19 12H5" />
      <path d="m12 19-7-7 7-7" />
    </svg>
  );
}

function ChatBubbleIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
    </svg>
  );
}

function formatFullDate(ms: number): string {
  if (!ms) return "";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(ms));
}

function messageDayLabel(ms: number): string {
  if (!ms) return "";
  const date = new Date(ms);
  const today = new Date();
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOf(today) - startOf(date)) / 86_400_000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(date.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}),
  }).format(date);
}

function cleanDomain(value: string): string {
  return value
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/.*$/, "");
}

function SparkleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 2v5M12 17v5M2 12h5M17 12h5M4.9 4.9l3.5 3.5M15.6 15.6l3.5 3.5M4.9 19.1l3.5-3.5M15.6 8.4l3.5-3.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function ChevronSmall() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

type CustomerBusiness = {
  name: string;
  domain: string;
  logo: string;
};

type InboxListRow = {
  id: string;
  name: string;
  avatar: string;
  unread: boolean;
  preview: string;
  badge: React.ReactNode;
  channelLabel: string;
  channelLogo: string;
  timeMs: number;
};

function CustomerInboxPage() {
  const {
    user,
    loading: workspaceLoading,
    organisationId,
    workspaceId,
  } = useWorkspace();

  const workspaceContext = useMemo<BanticoWorkspaceContext | null>(() => {
    const cleanOrganisationId = cleanId(organisationId);
    const cleanWorkspaceId = cleanId(workspaceId);

    if (!cleanOrganisationId || !cleanWorkspaceId) {
      return null;
    }

    return {
      organisationId: cleanOrganisationId,
      workspaceId: cleanWorkspaceId,
    };
  }, [organisationId, workspaceId]);

  const [platform, setPlatform] =
    useState<InboxSection>("reddit");
  // Reddit Status is a read-only perspective on the existing live Reddit chats.
  // Keep the channel as "reddit" so the same Firestore listeners remain active.
  const [redditStatusMode, setRedditStatusMode] = useState(false);
  const [redditStatusFilter, setRedditStatusFilter] = useState<"all" | RedditReplyState>("all");
  /*
   * Gmail is shown as its own section in the rail. It has no sync backend
   * yet, so it is kept separate from `platform` to leave the Reddit /
   * LinkedIn data flow untouched.
   */
  const [gmailOpen, setGmailOpen] = useState(false);
  const { showAdminTools } = useViewMode();
  const [customerBusiness, setCustomerBusiness] =
    useState<CustomerBusiness | null>(null);
  const [collapsedSections, setCollapsedSections] =
    useState<Record<string, boolean>>({});
  const toggleSection = (key: string) =>
    setCollapsedSections((current) => ({ ...current, [key]: !current[key] }));

  /*
   * Which platforms this customer base has connected. null = unknown
   * (loading or the check failed): the platform stays visible.
   */
  const [connectedPlatforms, setConnectedPlatforms] = useState<{
    reddit: boolean | null;
    linkedin: boolean | null;
  }>({ reddit: null, linkedin: null });

  useEffect(() => {
    if (!workspaceContext) return;
    let cancelled = false;
    const ids = {
      organisationId: workspaceContext.organisationId,
      workspaceId: workspaceContext.workspaceId,
    };
    const check = async (name: string) => {
      try {
        const result = await httpsCallable<typeof ids, { connected?: boolean }>(defaultFunctions, name)(ids);
        return result.data?.connected === true;
      } catch {
        return null;
      }
    };
    setConnectedPlatforms({ reddit: null, linkedin: null });
    void Promise.all([
      check("getMyZernioRedditConnection"),
      check("getLinkedInAccountConnection"),
    ]).then(([reddit, linkedin]) => {
      if (!cancelled) setConnectedPlatforms({ reddit, linkedin });
    });
    return () => {
      cancelled = true;
    };
  }, [workspaceContext?.organisationId, workspaceContext?.workspaceId]);

  const showReddit = connectedPlatforms.reddit !== false;
  const showLinkedIn = connectedPlatforms.linkedin !== false;

  // Don't open on a platform that isn't connected.
  useEffect(() => {
    if (platform === "reddit" && !showReddit && showLinkedIn) setPlatform("linkedin");
    if ((platform === "linkedin" || platform === "status") && !showLinkedIn && showReddit) setPlatform("reddit");
  }, [platform, showReddit, showLinkedIn]);

  /* The customer's own connected LinkedIn account (the real sender). */
  const [linkedinSender, setLinkedinSender] = useState<{
    name: string;
    picture: string;
    headline: string;
  } | null>(null);

  useEffect(() => {
    if (!workspaceContext) {
      setLinkedinSender(null);
      return;
    }

    const unsubscribe = onSnapshot(
      doc(
        db,
        "Organisation",
        workspaceContext.organisationId,
        "WorkSpace",
        workspaceContext.workspaceId,
        "integrations",
        "linkedin"
      ),
      (snapshot) => {
        const data = (snapshot.data() || {}) as Record<string, unknown>;
        const name = cleanText(data.accountName);
        setLinkedinSender(
          name
            ? {
                name,
                picture: normalizeRedditAvatar(data.accountPictureUrl),
                headline: cleanText(data.accountHeadline),
              }
            : null
        );
      },
      () => setLinkedinSender(null)
    );

    return () => unsubscribe();
  }, [workspaceContext]);

  /* The customer this inbox belongs to (Organisation/{org}/WorkSpace/{ws}). */
  useEffect(() => {
    if (!workspaceContext) {
      setCustomerBusiness(null);
      return;
    }

    const unsubscribe = onSnapshot(
      doc(
        db,
        "Organisation",
        workspaceContext.organisationId,
        "WorkSpace",
        workspaceContext.workspaceId
      ),
      (snapshot) => {
        const data = (snapshot.data() || {}) as Record<string, unknown>;
        const logoField = data.logo as { url?: unknown } | undefined;
        setCustomerBusiness({
          name:
            cleanText(data.name) ||
            cleanText(data.businessName) ||
            cleanText(data.companyName) ||
            "Your business",
          domain: cleanDomain(
            cleanText(data.business_domain_link) ||
              cleanText(data.websiteUrl) ||
              cleanText(data.website) ||
              cleanText(data.domain) ||
              cleanText(data.url) ||
              cleanText(data.companyWebsite)
          ),
          logo: cleanText(data.logoUrl) || cleanText(logoField?.url),
        });
      },
      () => setCustomerBusiness(null)
    );

    return () => unsubscribe();
  }, [workspaceContext]);
  /*
   * Plain-style flow: the inbox opens as a full-width list. Clicking a row
   * switches to the thread view (narrow list + conversation) with a back
   * arrow. Switching platform always returns to the list.
   */
  const [listMode, setListMode] = useState(true);
  const selectPlatform = (next: InboxSection) => {
    setGmailOpen(false);
    setPlatform(next);
    setRedditStatusMode(false);
    setListMode(true);
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has("lead")) {
        url.searchParams.delete("lead");
        url.searchParams.delete("channel");
        window.history.replaceState({}, "", url.toString());
      }
    } catch {
      /* best-effort */
    }
  };
  const selectRedditStatus = () => {
    selectPlatform("reddit");
    setRedditStatusMode(true);
    setRedditStatusFilter("all");
  };
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [draft, setDraft] = useState("");

  // Shrink the message field back after sending (draft cleared).
  useEffect(() => {
    if (draft) return;
    document
      .querySelectorAll<HTMLTextAreaElement>(".composer textarea")
      .forEach((element) => {
        element.style.height = "";
      });
  }, [draft]);
  const [emojiOpen, setEmojiOpen] = useState(false);

  const messageAreaRef =
    useRef<HTMLDivElement | null>(null);

  const [conversations, setConversations] =
    useState<Conversation[]>([]);
  const [messagesByConversation, setMessagesByConversation] =
    useState<Record<string, Message[]>>({});
  const [inboxLoading, setInboxLoading] = useState(true);
  const [inboxError, setInboxError] = useState("");

  const [linkedinConversations, setLinkedinConversations] =
    useState<Conversation[]>([]);
  const [linkedinMessagesByConversation, setLinkedinMessagesByConversation] =
    useState<Record<string, Message[]>>({});
  const [
    optimisticLinkedinMessagesByConversation,
    setOptimisticLinkedinMessagesByConversation,
  ] = useState<Record<string, Message[]>>({});
  const [linkedinLoading, setLinkedinLoading] = useState(false);
  const [linkedinError, setLinkedinError] = useState("");
  const [connectionLeads, setConnectionLeads] =
    useState<LinkedInConnectionLead[]>([]);
  const [connectionStatusLoading, setConnectionStatusLoading] = useState(false);
  const [connectionStatusError, setConnectionStatusError] = useState("");
  const [connectionStatusSyncing, setConnectionStatusSyncing] = useState(false);
  const [sendingMessage, setSendingMessage] = useState(false);
  const [sendError, setSendError] = useState("");
  const [wrongLeadMenuOpen, setWrongLeadMenuOpen] = useState(false);
  const [wrongLeadRemoving, setWrongLeadRemoving] = useState(false);
  const [wrongLeadError, setWrongLeadError] = useState("");

  const emojis = [
    "😀", "😃", "😄", "😁", "😅", "😂", "🙂", "😊",
    "😍", "🥰", "😎", "🤝", "👍", "🙏", "🔥", "🚀",
    "💯", "✨", "🎉", "👀", "💬", "❤️", "✅", "🙌",
  ];

  useEffect(() => {
    /*
     * WorkspaceContext is the single source of truth.
     * In admin customer mode this is the currently selected customer base.
     * The signed-in Firebase user only authorizes backend calls.
     */
    setConversations([]);
    setMessagesByConversation({});
    setLinkedinConversations([]);
    setLinkedinMessagesByConversation({});
    setOptimisticLinkedinMessagesByConversation({});
    setLinkedinLoading(false);
    setLinkedinError("");
    setConnectionLeads([]);
    setConnectionStatusLoading(false);
    setConnectionStatusError("");
    setConnectionStatusSyncing(false);
    setSelectedId("");
    setDraft("");
    setEmojiOpen(false);
    setSendError("");
    setWrongLeadMenuOpen(false);
    setWrongLeadError("");

    if (workspaceLoading) {
      setInboxLoading(true);
      setInboxError("");
      return;
    }

    if (!user) {
      setInboxLoading(false);
      setInboxError("Please sign in to load inbox conversations.");
      return;
    }

    if (!workspaceContext) {
      setInboxLoading(false);
      setInboxError("Inbox workspace could not be loaded.");
      return;
    }

    setInboxLoading(true);
    setInboxError("");
  }, [
    user?.uid,
    workspaceLoading,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (
      !workspaceContext ||
      !user ||
      platform !== "reddit"
    ) {
      return;
    }

    let disposed = false;
    let syncInFlight = false;

    const runSync = async () => {
      if (
        disposed ||
        syncInFlight ||
        document.visibilityState === "hidden"
      ) {
        return;
      }

      syncInFlight = true;

      try {
        const result =
          await syncRedditChatsFromZernio(
            user,
            workspaceContext
          );

        console.debug(
          "[Bantico Inbox] Zernio sync complete:",
          result
        );
      } catch (error) {
        console.error(
          "[Bantico Inbox] Zernio sync failed:",
          error
        );
      } finally {
        syncInFlight = false;
      }
    };

    const handleFocus = () => {
      void runSync();
    };

    const handlePageShow = () => {
      void runSync();
    };

    const handleOnline = () => {
      void runSync();
    };

    const handleVisibilityChange = () => {
      if (
        document.visibilityState === "visible"
      ) {
        void runSync();
      }
    };

    // Sync immediately when Inbox opens.
    void runSync();

    // Near-real-time upstream sync while Inbox is open.
    const intervalId =
      window.setInterval(
        () => {
          void runSync();
        },
        INBOX_SYNC_INTERVAL_MS
      );

    window.addEventListener(
      "focus",
      handleFocus
    );

    window.addEventListener(
      "pageshow",
      handlePageShow
    );

    window.addEventListener(
      "online",
      handleOnline
    );

    document.addEventListener(
      "visibilitychange",
      handleVisibilityChange
    );

    return () => {
      disposed = true;

      window.clearInterval(
        intervalId
      );

      window.removeEventListener(
        "focus",
        handleFocus
      );

      window.removeEventListener(
        "pageshow",
        handlePageShow
      );

      window.removeEventListener(
        "online",
        handleOnline
      );

      document.removeEventListener(
        "visibilitychange",
        handleVisibilityChange
      );
    };
  }, [
    user?.uid,
    platform,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!workspaceContext) {
      setConversations([]);
      setMessagesByConversation({});
      setSelectedId("");
      setInboxLoading(false);
      return;
    }

    setConversations([]);
    setMessagesByConversation({});
    setSelectedId("");
    setInboxLoading(true);
    setInboxError("");

    const chatsRef =
      collection(
        db,
        "Organisation",
        workspaceContext.organisationId,
        "WorkSpace",
        workspaceContext.workspaceId,
        "redditChats"
      );

    const messageUnsubscribes =
      new Map<string, () => void>();

    /*
     * Zernio / older backend writes can leave more than one redditChats
     * document for the same Reddit participant. The Inbox must still show
     * ONE person = ONE thread.
     *
     * Keep each source chat's messages separately, then merge all source
     * chats that belong to the same normalized Reddit username.
     */
    const sourceMessages =
      new Map<string, Message[]>();

    const sourceConversationKeys =
      new Map<string, string>();

    setInboxLoading(true);
    setInboxError("");

    console.debug(
      "[Bantico Inbox] Loading Reddit chats from:",
      `/Organisation/${workspaceContext.organisationId}/WorkSpace/${workspaceContext.workspaceId}/redditChats`
    );

    const clearMessageListeners = () => {
      messageUnsubscribes.forEach(
        (unsubscribe) => unsubscribe()
      );
      messageUnsubscribes.clear();
      sourceMessages.clear();
      sourceConversationKeys.clear();
    };

    const conversationKeyFor = (
      chatDocumentId: string,
      conversation: Conversation
    ) => {
      const username =
        normalizeRedditUsername(
          conversation.username
        ).toLowerCase();

      return username || chatDocumentId;
    };

    const mergeMessagesForConversation = (
      conversationKey: string
    ) => {
      const merged =
        Array.from(
          sourceConversationKeys.entries()
        )
          .filter(
            ([, key]) =>
              key === conversationKey
          )
          .flatMap(
            ([sourceChatId]) =>
              sourceMessages.get(
                sourceChatId
              ) || []
          )
          .sort(
            (first, second) =>
              first.createdAtMs -
              second.createdAtMs
          );

      /*
       * The same Reddit message can be written once immediately after a
       * successful send and then imported again by the Zernio sync with a
       * slightly different timestamp/document id.
       *
       * Exact dedupe alone is therefore not enough. Keep exact-message
       * dedupe for everything, and additionally collapse duplicate outgoing
       * messages when the normalized text matches and the timestamps are
       * within five minutes of each other.
       */
      const seenExact =
        new Set<string>();

      const recentOutgoingByText =
        new Map<string, number>();

      const OUTGOING_DUPLICATE_WINDOW_MS =
        5 * 60 * 1000;

      /*
       * The backend can store the same outbound Reddit DM twice with small
       * formatting differences. One copy may contain a markdown link like
       * [https://snapbook.ai](https://snapbook.ai), while the synced copy
       * contains the plain URL. Canonicalize those differences before
       * comparing messages so the Inbox never renders a fake duplicate.
       */
      const normalizeMessageTextForDedupe = (value: string) =>
        value
          .replace(
            /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gi,
            "$2"
          )
          .replace(/<((?:https?:\/\/)[^>]+)>/gi, "$1")
          .replace(/[\u200B-\u200D\uFEFF]/g, "")
          .replace(/\s+/g, " ")
          .trim()
          .toLowerCase();

      const deduped =
        merged.filter((message) => {
          const normalizedText =
            normalizeMessageTextForDedupe(
              message.text
            );

          const exactKey =
            [
              message.direction,
              message.createdAtMs,
              normalizedText,
            ].join("|");

          if (seenExact.has(exactKey)) {
            return false;
          }

          seenExact.add(exactKey);

          if (
            message.direction === "outgoing" &&
            normalizedText
          ) {
            const previousTimestamp =
              recentOutgoingByText.get(
                normalizedText
              );

            if (
              previousTimestamp !== undefined &&
              Math.abs(
                message.createdAtMs -
                previousTimestamp
              ) <=
                OUTGOING_DUPLICATE_WINDOW_MS
            ) {
              return false;
            }

            recentOutgoingByText.set(
              normalizedText,
              message.createdAtMs
            );
          }

          return true;
        });

      setMessagesByConversation(
        (current) => ({
          ...current,
          [conversationKey]:
            deduped,
        })
      );
    };

    const unsubscribeChats =
      onSnapshot(
        chatsRef,
        {
          includeMetadataChanges: true,
        },
        (snapshot) => {
          /*
           * Firestore can emit an empty cache snapshot before the server
           * result arrives. Do not flash "No conversations" in that case.
           */
          if (
            snapshot.metadata.fromCache &&
            snapshot.empty
          ) {
            setInboxLoading(true);
            return;
          }

          clearMessageListeners();

          /*
           * Dedupe ALL redditChats documents by normalized Reddit username.
           * When duplicates exist, keep the newest chat metadata/preview,
           * but all source chat documents will contribute messages below.
           */
          const conversationByKey =
            new Map<string, Conversation>();

          snapshot.docs.forEach(
            (chatDocument) => {
              const rawConversation =
                normalizeConversation(
                  chatDocument.id,
                  chatDocument.data() as Record<
                    string,
                    unknown
                  >
                );

              const conversationKey =
                conversationKeyFor(
                  chatDocument.id,
                  rawConversation
                );

              const conversation: Conversation = {
                ...rawConversation,
                id: conversationKey,
              };

              const existing =
                conversationByKey.get(
                  conversationKey
                );

              if (
                !existing ||
                conversation.updatedAtMs >
                  existing.updatedAtMs
              ) {
                conversationByKey.set(
                  conversationKey,
                  conversation
                );
              } else if (
                conversation.unread &&
                !existing.unread
              ) {
                /*
                 * Preserve unread state even when the newest duplicate doc
                 * is not the one carrying the unread flag.
                 */
                conversationByKey.set(
                  conversationKey,
                  {
                    ...existing,
                    unread: true,
                  }
                );
              }

              sourceConversationKeys.set(
                chatDocument.id,
                conversationKey
              );
            }
          );

          const nextConversations =
            Array.from(
              conversationByKey.values()
            ).sort(
              (first, second) =>
                second.updatedAtMs -
                first.updatedAtMs
            );

          setConversations(
            nextConversations
          );
          setInboxLoading(false);
          setInboxError("");

          const liveIds =
            new Set(
              nextConversations.map(
                (conversation) =>
                  conversation.id
              )
            );

          setMessagesByConversation(
            (current) =>
              Object.fromEntries(
                Object.entries(
                  current
                ).filter(
                  ([conversationId]) =>
                    liveIds.has(
                      conversationId
                    )
                )
              )
          );

          /*
           * Listen to every underlying Firestore chat document. Duplicate
           * chat documents for one Reddit user are intentionally kept as
           * data sources, but their messages are merged into the ONE
           * canonical Inbox conversation keyed by username.
           */
          snapshot.docs.forEach(
            (chatDocument) => {
              const conversationKey =
                sourceConversationKeys.get(
                  chatDocument.id
                );

              if (!conversationKey) {
                return;
              }

              const messagesRef =
                collection(
                  chatDocument.ref,
                  "messages"
                );

              const unsubscribeMessages =
                onSnapshot(
                  messagesRef,
                  (messagesSnapshot) => {
                    const nextMessages =
                      messagesSnapshot.docs
                        .map(
                          (
                            messageDocument
                          ) =>
                            normalizeMessage(
                              messageDocument.id,
                              messageDocument.data() as Record<
                                string,
                                unknown
                              >
                            )
                        )
                        .filter(
                          (
                            message
                          ): message is Message =>
                            message !== null
                        );

                    sourceMessages.set(
                      chatDocument.id,
                      nextMessages
                    );

                    mergeMessagesForConversation(
                      conversationKey
                    );
                  },
                  (error) => {
                    console.error(
                      `Could not load Reddit messages for ${chatDocument.id}:`,
                      error
                    );

                    sourceMessages.set(
                      chatDocument.id,
                      []
                    );

                    mergeMessagesForConversation(
                      conversationKey
                    );
                  }
                );

              messageUnsubscribes.set(
                chatDocument.id,
                unsubscribeMessages
              );
            }
          );
        },
        (error) => {
          console.error(
            "Could not load Reddit chats:",
            error
          );

          clearMessageListeners();
          setConversations([]);
          setMessagesByConversation({});
          setSelectedId("");
          setInboxLoading(false);
          setInboxError(
            error instanceof Error
              ? error.message
              : "Reddit chats could not be loaded."
          );
        }
      );

    return () => {
      unsubscribeChats();
      clearMessageListeners();
    };
  }, [
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (
      !workspaceContext ||
      !user ||
      platform !== "linkedin"
    ) {
      return;
    }

    let disposed = false;
    let syncInFlight = false;

    const runLinkedInSync = async () => {
      if (
        disposed ||
        syncInFlight ||
        document.visibilityState === "hidden"
      ) {
        return;
      }

      syncInFlight = true;

      try {
        const result =
          await syncLinkedInInboxFromUnipile(
            workspaceContext
          );

        console.debug(
          "[Bantico Inbox] LinkedIn sync complete:",
          result
        );
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "LinkedIn inbox could not be synced.";

        console.error(
          "[Bantico Inbox] LinkedIn sync failed:",
          error
        );

        /*
         * Inbox sync is not LinkedIn outreach automation.
         * Older deployed sync code incorrectly rejected inbox reads when
         * the outreach-automation toggle was off. A connected LinkedIn
         * account is enough to read/sync the inbox, so never show that
         * stale automation warning to the user.
         */
        const staleAutomationGuard =
          /LinkedIn(?:\s+\w+)?\s+automation\s+is\s+disabled\s+in\s+Integrations/i.test(
            message
          );

        if (!staleAutomationGuard) {
          setLinkedinError((current) =>
            current || message
          );
        }
      } finally {
        syncInFlight = false;
      }
    };

    const syncWhenVisible = () => {
      if (
        document.visibilityState === "visible"
      ) {
        void runLinkedInSync();
      }
    };

    void runLinkedInSync();

    const intervalId =
      window.setInterval(
        () => {
          void runLinkedInSync();
        },
        LINKEDIN_INBOX_SYNC_INTERVAL_MS
      );

    window.addEventListener(
      "focus",
      syncWhenVisible
    );
    window.addEventListener(
      "pageshow",
      syncWhenVisible
    );
    window.addEventListener(
      "online",
      syncWhenVisible
    );
    document.addEventListener(
      "visibilitychange",
      syncWhenVisible
    );

    return () => {
      disposed = true;
      window.clearInterval(intervalId);

      window.removeEventListener(
        "focus",
        syncWhenVisible
      );
      window.removeEventListener(
        "pageshow",
        syncWhenVisible
      );
      window.removeEventListener(
        "online",
        syncWhenVisible
      );
      document.removeEventListener(
        "visibilitychange",
        syncWhenVisible
      );
    };
  }, [
    user?.uid,
    platform,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (
      !workspaceContext ||
      platform !== "linkedin"
    ) {
      return;
    }

    setLinkedinLoading(true);
    setLinkedinError("");

    const chatsRef =
      collection(
        db,
        "Organisation",
        workspaceContext.organisationId,
        "WorkSpace",
        workspaceContext.workspaceId,
        "linkedinChats"
      );

    const messageUnsubscribes =
      new Map<string, () => void>();

    const clearMessageListeners = () => {
      messageUnsubscribes.forEach(
        (unsubscribe) =>
          unsubscribe()
      );
      messageUnsubscribes.clear();
    };

    console.debug(
      "[Bantico Inbox] Loading LinkedIn chats from:",
      `/Organisation/${workspaceContext.organisationId}/WorkSpace/${workspaceContext.workspaceId}/linkedinChats`
    );

    const unsubscribeChats =
      onSnapshot(
        chatsRef,
        {
          includeMetadataChanges: true,
        },
        (snapshot) => {
          if (
            snapshot.metadata.fromCache &&
            snapshot.empty
          ) {
            setLinkedinLoading(true);
            return;
          }

          clearMessageListeners();

          const nextConversations =
            snapshot.docs
              .map((chatDocument) =>
                normalizeLinkedInConversation(
                  chatDocument.id,
                  chatDocument.data() as Record<
                    string,
                    unknown
                  >
                )
              )
              .filter((conversation) => !conversation.hiddenFromCustomer)
              .sort(
                (first, second) =>
                  second.updatedAtMs -
                  first.updatedAtMs
              );

          setLinkedinConversations(
            nextConversations
          );
          setLinkedinLoading(false);
          setLinkedinError("");

          const liveIds =
            new Set(
              nextConversations.map(
                (conversation) =>
                  conversation.id
              )
            );

          setLinkedinMessagesByConversation(
            (current) =>
              Object.fromEntries(
                Object.entries(current)
                  .filter(
                    ([conversationId]) =>
                      liveIds.has(
                        conversationId
                      )
                  )
              )
          );

          snapshot.docs.forEach(
            (chatDocument) => {
              const messagesRef =
                collection(
                  chatDocument.ref,
                  "messages"
                );

              const unsubscribeMessages =
                onSnapshot(
                  messagesRef,
                  (messagesSnapshot) => {
                    const nextMessages =
                      messagesSnapshot.docs
                        .map(
                          (messageDocument) =>
                            normalizeMessage(
                              messageDocument.id,
                              messageDocument.data() as Record<
                                string,
                                unknown
                              >
                            )
                        )
                        .filter(
                          (
                            message
                          ): message is Message =>
                            message !== null
                        )
                        .sort(
                          (first, second) =>
                            first.createdAtMs -
                            second.createdAtMs
                        );

                    setLinkedinMessagesByConversation(
                      (current) => ({
                        ...current,
                        [chatDocument.id]:
                          nextMessages,
                      })
                    );

                    setOptimisticLinkedinMessagesByConversation(
                      (current) => {
                        const pending =
                          current[chatDocument.id] || [];

                        if (pending.length === 0) {
                          return current;
                        }

                        const remaining =
                          pending.filter(
                            (optimisticMessage) =>
                              !nextMessages.some(
                                (serverMessage) =>
                                  serverMessage.direction === "outgoing" &&
                                  serverMessage.text === optimisticMessage.text &&
                                  Math.abs(
                                    serverMessage.createdAtMs -
                                      optimisticMessage.createdAtMs
                                  ) < 2 * 60 * 1000
                              )
                          );

                        if (
                          remaining.length ===
                          pending.length
                        ) {
                          return current;
                        }

                        const next = {
                          ...current,
                        };

                        if (remaining.length > 0) {
                          next[chatDocument.id] =
                            remaining;
                        } else {
                          delete next[chatDocument.id];
                        }

                        return next;
                      }
                    );
                  },
                  (error) => {
                    console.error(
                      `Could not load LinkedIn messages for ${chatDocument.id}:`,
                      error
                    );

                    setLinkedinMessagesByConversation(
                      (current) => ({
                        ...current,
                        [chatDocument.id]: [],
                      })
                    );
                  }
                );

              messageUnsubscribes.set(
                chatDocument.id,
                unsubscribeMessages
              );
            }
          );
        },
        (error) => {
          console.error(
            "Could not load LinkedIn chats:",
            error
          );

          clearMessageListeners();
          setLinkedinConversations([]);
          setLinkedinMessagesByConversation({});
          setLinkedinLoading(false);
          setLinkedinError(
            error instanceof Error
              ? error.message
              : "LinkedIn chats could not be loaded."
          );
        }
      );

    return () => {
      unsubscribeChats();
      clearMessageListeners();
    };
  }, [
    platform,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!workspaceContext || platform !== "status") {
      return;
    }

    setConnectionStatusLoading(true);
    setConnectionStatusError("");

    const leadsRef = collection(
      db,
      "Organisation",
      workspaceContext.organisationId,
      "WorkSpace",
      workspaceContext.workspaceId,
      "Leads"
    );

    return onSnapshot(
      leadsRef,
      (snapshot) => {
        const next = snapshot.docs
          .map((leadDocument) =>
            normalizeLinkedInConnectionLead(
              leadDocument.id,
              leadDocument.data() as Record<string, unknown>
            )
          )
          .filter(
            (lead): lead is LinkedInConnectionLead =>
              lead !== null && !lead.hiddenFromCustomer
          )
          .sort((first, second) => {
            const stateRank = {
              accepted: 0,
              requested: 1,
              messaged: 2,
            } as const;

            const rankDifference =
              stateRank[first.state] - stateRank[second.state];

            if (rankDifference !== 0) return rankDifference;

            const firstTime =
              first.acceptedAtMs || first.requestedAtMs || first.messagedAtMs;
            const secondTime =
              second.acceptedAtMs || second.requestedAtMs || second.messagedAtMs;

            return secondTime - firstTime;
          });

        setConnectionLeads(next);
        setConnectionStatusLoading(false);
        setConnectionStatusError("");
      },
      (error) => {
        console.error(
          "[Bantico Connections] Could not load LinkedIn request statuses:",
          error
        );
        setConnectionLeads([]);
        setConnectionStatusLoading(false);
        setConnectionStatusError(
          error instanceof Error
            ? error.message
            : "LinkedIn request statuses could not be loaded."
        );
      }
    );
  }, [
    platform,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (
      platform !== "status" ||
      !workspaceContext ||
      !user
    ) {
      return;
    }

    let disposed = false;
    let inFlight = false;

    const runStatusSync = async () => {
      if (
        disposed ||
        inFlight ||
        document.visibilityState === "hidden"
      ) {
        return;
      }

      inFlight = true;
      setConnectionStatusSyncing(true);

      try {
        await syncLinkedInConnectionStatusesThroughUnipile(
          workspaceContext
        );

        if (!disposed) {
          setConnectionStatusError("");
        }
      } catch (error) {
        console.error(
          "[Bantico Connections] LinkedIn connection status sync failed:",
          error
        );

        if (!disposed) {
          setConnectionStatusError(
            error instanceof Error
              ? error.message
              : "Could not refresh LinkedIn connection statuses."
          );
        }
      } finally {
        inFlight = false;
        if (!disposed) {
          setConnectionStatusSyncing(false);
        }
      }
    };

    const runWhenVisible = () => {
      if (document.visibilityState === "visible") {
        void runStatusSync();
      }
    };

    void runStatusSync();

    const intervalId = window.setInterval(
      () => void runStatusSync(),
      5 * 60 * 1000
    );

    window.addEventListener("focus", runWhenVisible);
    window.addEventListener("pageshow", runWhenVisible);
    document.addEventListener("visibilitychange", runWhenVisible);

    return () => {
      disposed = true;
      window.clearInterval(intervalId);
      window.removeEventListener("focus", runWhenVisible);
      window.removeEventListener("pageshow", runWhenVisible);
      document.removeEventListener("visibilitychange", runWhenVisible);
    };
  }, [
    user?.uid,
    platform,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  const platformConversations = useMemo(
    () =>
      platform === "reddit"
        ? conversations
        : platform === "linkedin"
          ? linkedinConversations
          : [],
    [
      platform,
      conversations,
      linkedinConversations,
    ]
  );

  const visibleConversations = useMemo(() => {
    const q = query.trim().toLowerCase();

    return platformConversations.filter((conversation) => {
      return (
        !q ||
        conversation.name.toLowerCase().includes(q) ||
        conversation.preview.toLowerCase().includes(q)
      );
    });
  }, [platformConversations, query]);

  const redditStatusConversations = useMemo(() => {
    return visibleConversations
      .filter((conversation) =>
        redditStatusFilter === "all" ||
        redditReplyState(messagesByConversation[conversation.id] ?? []) === redditStatusFilter
      )
      .sort((a, b) => {
        const aState = redditReplyState(messagesByConversation[a.id] ?? []);
        const bState = redditReplyState(messagesByConversation[b.id] ?? []);
        // Surface actual replies first, and order by the latest actual incoming reply.
        const priority: Record<RedditReplyState, number> = {
          replied: 0, incoming: 1, waiting: 2, "no-messages": 3,
        };
        if (priority[aState] !== priority[bState]) return priority[aState] - priority[bState];
        const lastAt = (conversation: Conversation) => {
          const items = messagesByConversation[conversation.id] ?? [];
          return items.length ? Math.max(...items.map((m) => m.createdAtMs)) : conversation.updatedAtMs;
        };
        return lastAt(b) - lastAt(a);
      });
  }, [visibleConversations, messagesByConversation, redditStatusFilter]);

  const redditStatusCounts = useMemo(() => {
    const states: Record<RedditReplyState, number> = {
      replied: 0, incoming: 0, waiting: 0, "no-messages": 0,
    };
    for (const conversation of conversations) {
      states[redditReplyState(messagesByConversation[conversation.id] ?? [])] += 1;
    }
    return states;
  }, [conversations, messagesByConversation]);

  const visibleConnectionLeads = useMemo(() => {
    const q = query.trim().toLowerCase();

    return connectionLeads.filter((lead) => {
      return (
        !q ||
        lead.name.toLowerCase().includes(q) ||
        lead.headline.toLowerCase().includes(q) ||
        lead.companyName.toLowerCase().includes(q) ||
        connectionStateLabel(lead.state).toLowerCase().includes(q)
      );
    });
  }, [connectionLeads, query]);

  const selectedConnectionLead =
    platform === "status"
      ? connectionLeads.find((lead) => lead.id === selectedId) ?? null
      : null;

  const selected =
    platformConversations.find((conversation) => conversation.id === selectedId) ?? null;

  const messages =
    selected
      ? platform === "reddit"
        ? messagesByConversation[selected.id] ?? []
        : [
            ...(
              linkedinMessagesByConversation[
                selected.id
              ] ?? []
            ),
            ...(
              optimisticLinkedinMessagesByConversation[
                selected.id
              ] ?? []
            ),
          ].sort(
            (first, second) =>
              first.createdAtMs -
              second.createdAtMs
          )
      : [];

  const activeInboxLoading =
    platform === "reddit"
      ? inboxLoading
      : platform === "linkedin"
        ? linkedinLoading
        : connectionStatusLoading;

  const rawInboxError =
    platform === "reddit"
      ? inboxError
      : platform === "linkedin"
        ? linkedinError
        : connectionStatusError;

  /*
   * "No account connected" is not an error for the customer. Show a calm
   * "<Platform> is not connected yet." instead of the backend message.
   */
  const notConnectedMessage =
    rawInboxError &&
    /not connected|no connected|connect (linkedin|reddit)|does not have a connected|before using|failed-precondition|no .*account/i.test(
      rawInboxError,
    )
      ? `${platform === "reddit" ? "Reddit" : "LinkedIn"} is not connected yet.`
      : "";

  const activeInboxError = notConnectedMessage ? "" : rawInboxError;

  useEffect(() => {
    setSelectedId((current) => {
      if (platform === "status") {
        // Keep a deep-linked lead while the list is still loading.
        if (connectionLeads.length === 0) return current;
        if (
          current &&
          connectionLeads.some((lead) => lead.id === current)
        ) {
          return current;
        }

        return connectionLeads[0]?.id ?? "";
      }

      if (platformConversations.length === 0) return current;

      if (
        current &&
        platformConversations.some(
          (conversation) =>
            conversation.id === current
        )
      ) {
        return current;
      }

      return (
        platformConversations[0]?.id ??
        ""
      );
    });
  }, [platform, platformConversations, connectionLeads]);

  useEffect(() => {
    setDraft("");
    setEmojiOpen(false);
    setSendError("");
  }, [platform]);

  useEffect(() => {
    const syncFromUrl = () => {
      try {
        const params = new URL(window.location.href).searchParams;
        const lead = params.get("lead");
        const channel = params.get("channel");
        if (lead) {
          if (channel === "reddit" || channel === "linkedin" || channel === "status" || channel === "reddit-status") {
            setGmailOpen(false);
            setPlatform(channel === "reddit-status" ? "reddit" : channel);
            setRedditStatusMode(channel === "reddit-status");
          }
          setSelectedId(lead);
          setListMode(false);
        } else {
          setListMode(true);
        }
      } catch {
        /* best-effort */
      }
    };

    syncFromUrl();
    window.addEventListener("popstate", syncFromUrl);
    return () => window.removeEventListener("popstate", syncFromUrl);
  }, []);

  useEffect(() => {
    if (listMode) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT")) return;
      backToList();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [listMode]);

  /*
   * Always open the conversation at the latest message.
   * Also keep it pinned to the latest message whenever Firestore/Zernio
   * adds a new message to the currently selected conversation.
   */
  useEffect(() => {
    if (!selectedId) {
      return;
    }

    const frameId =
      window.requestAnimationFrame(
        () => {
          const messageArea =
            messageAreaRef.current;

          if (!messageArea) {
            return;
          }

          messageArea.scrollTop =
            messageArea.scrollHeight;
        }
      );

    return () => {
      window.cancelAnimationFrame(
        frameId
      );
    };
  }, [
    selectedId,
    messages.length,
    messages[
      messages.length - 1
    ]?.id,
    messages[
      messages.length - 1
    ]?.createdAtMs,
  ]);

  const handleSendMessage = async () => {
    const message = draft.trim();
    const selectedConversation = selected;
    const selectedLead = selectedConnectionLead;

    if (
      !message ||
      sendingMessage ||
      !workspaceContext ||
      (platform === "status" ? !selectedLead : !selectedConversation)
    ) {
      return;
    }

    if (!user) {
      setSendError(
        "Please sign in again before sending a message."
      );
      return;
    }

    setSendingMessage(true);
    setSendError("");

    /*
     * Capture stable IDs before async work/callbacks. `selected` is nullable
     * React state, so using its IDs directly inside callbacks makes TypeScript
     * correctly complain that it could become null.
     */
    const selectedConversationId =
      platform !== "status" && selectedConversation
        ? cleanId(selectedConversation.id)
        : "";

    const selectedZernioConversationId =
      platform !== "status" && selectedConversation
        ? cleanId(selectedConversation.zernioConversationId)
        : "";

    const optimisticLinkedInMessageId =
      platform === "linkedin" && selectedConversationId
        ? `optimistic-${Date.now()}-${Math.random()
            .toString(36)
            .slice(2, 8)}`
        : "";

    if (
      platform === "linkedin" &&
      selectedConversationId &&
      optimisticLinkedInMessageId
    ) {
      const now = Date.now();

      setOptimisticLinkedinMessagesByConversation(
        (current) => ({
          ...current,
          [selectedConversationId]: [
            ...(current[selectedConversationId] || []),
            {
              id: optimisticLinkedInMessageId,
              direction: "outgoing",
              sentByBantico: true,
              text: message,
              time: formatMessageTime(now),
              createdAtMs: now,
            },
          ],
        })
      );

      setDraft("");
      setEmojiOpen(false);
    }

    try {
      if (platform === "status") {
        if (!selectedLead) {
          throw new Error("Select a LinkedIn lead first.");
        }

        if (selectedLead.state !== "accepted") {
          throw new Error(
            selectedLead.state === "requested"
              ? "This connection request has not been accepted yet."
              : "The first message has already been sent. Continue the conversation in the LinkedIn inbox."
          );
        }

        await sendLinkedInLeadMessageThroughUnipile(
          workspaceContext,
          selectedLead.id,
          message
        );

        setDraft("");
        setEmojiOpen(false);
      } else if (platform === "linkedin") {
        if (!selectedConversationId) {
          throw new Error(
            "This LinkedIn conversation is missing its Bantico conversation ID. Refresh the inbox and try again."
          );
        }

        await sendLinkedInMessageThroughUnipile(
          workspaceContext,
          selectedConversationId,
          message
        );
      } else {
        if (!selectedZernioConversationId) {
          throw new Error(
            "This Reddit conversation is missing its Zernio conversation ID. Refresh the inbox and try again."
          );
        }

        await sendRedditMessageThroughZernio(
          user,
          workspaceContext,
          selectedZernioConversationId,
          message
        );
      }

      if (platform !== "linkedin") {
        setDraft("");
        setEmojiOpen(false);
      }
    } catch (error) {
      if (
        platform === "linkedin" &&
        selectedConversationId &&
        optimisticLinkedInMessageId
      ) {
        setOptimisticLinkedinMessagesByConversation(
          (current) => {
            const remaining = (
              current[selectedConversationId] || []
            ).filter(
              (item) =>
                item.id !==
                optimisticLinkedInMessageId
            );

            const next = {
              ...current,
            };

            if (remaining.length > 0) {
              next[selectedConversationId] = remaining;
            } else {
              delete next[selectedConversationId];
            }

            return next;
          }
        );

        setDraft(message);
      }

      console.error(
        `[Bantico Inbox] ${platform === "reddit" ? "Reddit" : platform === "status" ? "LinkedIn status" : "LinkedIn"} message send failed:`,
        error
      );

      setSendError(
        error instanceof Error
          ? error.message
          : `Could not send the ${platform === "reddit" ? "Reddit" : "LinkedIn"} message.`
      );
    } finally {
      setSendingMessage(false);
    }
  };

  const customerLogo =
    customerBusiness?.logo ||
    (customerBusiness?.domain ? brandfetchIcon(customerBusiness.domain) : "");

  const platformTitle = gmailOpen
    ? "Gmail"
    : platform === "reddit"
      ? (redditStatusMode ? "Reddit status" : "Reddit")
      : platform === "linkedin"
        ? "LinkedIn"
        : "LinkedIn status";

  const platformTitleLogo = gmailOpen
    ? PLATFORM_LOGOS.gmail
    : platform === "reddit"
      ? PLATFORM_LOGOS.reddit
      : PLATFORM_LOGOS.linkedin;

  const listRows: InboxListRow[] = gmailOpen
    ? []
    : platform === "status"
      ? visibleConnectionLeads.map((lead) => ({
          id: lead.id,
          name: lead.name,
          avatar: lead.avatar,
          unread: false,
          preview:
            lead.headline ||
            lead.companyName ||
            (lead.state === "requested"
              ? "Waiting for acceptance"
              : lead.state === "accepted"
                ? "Ready to message"
                : "First message sent"),
          badge: <ConnectionStatusBadge state={lead.state} />,
          channelLabel: "LinkedIn",
          channelLogo: PLATFORM_LOGOS.linkedin,
          timeMs:
            lead.state === "messaged"
              ? lead.messagedAtMs
              : lead.state === "accepted"
                ? lead.acceptedAtMs || lead.requestedAtMs
                : lead.requestedAtMs,
        }))
      : platform === "reddit" && redditStatusMode
        ? redditStatusConversations.map((conversation) => {
            const items = messagesByConversation[conversation.id] ?? [];
            const state = redditReplyState(items);
            const lastIncoming = [...items].reverse().find((m) => m.direction === "incoming");
            return {
              id: conversation.id,
              name: conversation.name,
              avatar: conversation.avatar,
              unread: Boolean(conversation.unread),
              preview: state === "replied" || state === "incoming"
                ? (lastIncoming?.text || "Incoming message")
                : state === "waiting" ? "Waiting for a reply" : "No synced messages yet",
              badge: <RedditReplyBadge state={state} />,
              channelLabel: "Reddit",
              channelLogo: PLATFORM_LOGOS.reddit,
              timeMs: (state === "replied" || state === "incoming")
                ? (lastIncoming?.createdAtMs || conversation.updatedAtMs)
                : conversation.updatedAtMs,
            };
          })
      : visibleConversations.map((conversation) => ({
          id: conversation.id,
          name: conversation.name,
          avatar: conversation.avatar,
          unread: Boolean(conversation.unread),
          preview: conversation.preview,
          badge: conversation.intent ? <IntentBadge value={conversation.intent} /> : null,
          channelLabel: conversation.platform === "linkedin" ? "LinkedIn" : "Reddit",
          channelLogo:
            conversation.platform === "linkedin"
              ? PLATFORM_LOGOS.linkedin
              : PLATFORM_LOGOS.reddit,
          timeMs: conversation.updatedAtMs,
        }));

  const listHeading = gmailOpen
    ? { title: "Emails", copy: "Replies to the emails we send for you will show up here." }
    : platform === "status"
      ? {
          title: "Connection requests",
          copy: "Everyone we sent a LinkedIn request to, and where they stand.",
        }
      : platform === "reddit" && redditStatusMode
      ? {
          title: "Reply status",
          copy: "Reddit conversations by actual message history. Replied means they answered after an outgoing message.",
        }
      : {
          title: "Conversations",
          copy: "Every conversation with people we contacted for you, newest first.",
        };

  const listEmptyText = gmailOpen
    ? "No email conversations yet."
    : platform === "linkedin"
      ? "No LinkedIn conversations yet."
      : platform === "reddit" && redditStatusMode
        ? "No Reddit conversations match this status yet."
      : platform === "status"
        ? "No LinkedIn requests have been sent yet."
        : "No Reddit conversations yet.";

  /*
   * The detail page gets its own URL (?lead=<id>&channel=<platform>) so the
   * browser back button returns to the list and the link can be reopened.
   */
  const openRow = (id: string) => {
    setWrongLeadMenuOpen(false);
    setWrongLeadError("");
    setSelectedId(id);
    setListMode(false);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("lead", id);
      url.searchParams.set("channel", redditStatusMode && platform === "reddit" ? "reddit-status" : platform);
      window.history.pushState({ banticoInboxLead: id }, "", url.toString());
    } catch {
      /* URL sync is best-effort */
    }
  };

  const backToList = () => {
    setWrongLeadMenuOpen(false);
    setListMode(true);
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has("lead")) {
        url.searchParams.delete("lead");
        url.searchParams.delete("channel");
        window.history.pushState({}, "", url.toString());
      }
    } catch {
      /* best-effort */
    }
  };

  const openProfile = (url: string) => {
    if (url) window.open(url, "_blank", "noopener,noreferrer");
  };

  const removeWrongLead = async () => {
    if (!showAdminTools || !workspaceContext || wrongLeadRemoving || platform !== "linkedin" || !selected) return;
    if (!window.confirm(`Remove ${selected.name} from this customer's view? The LinkedIn conversation will be preserved.`)) return;

    setWrongLeadRemoving(true);
    setWrongLeadError("");
    try {
      const fn = httpsCallable<
        { organisationId: string; workspaceId: string; chatId: string; hidden: boolean },
        { ok: boolean }
      >(getFunctions(auth.app, "europe-west3"), "setWrongLeadVisibility");
      const result = await fn({
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        chatId: selected.id,
        hidden: true,
      });
      if (!result.data?.ok) throw new Error("Could not remove this lead.");
      backToList();
      setSelectedId("");
    } catch (error) {
      setWrongLeadError(error instanceof Error ? error.message : "Could not remove this lead.");
      setWrongLeadMenuOpen(true);
    } finally {
      setWrongLeadRemoving(false);
    }
  };

  const detail = (() => {
    if (platform === "status" && selectedConnectionLead) {
      const lead = selectedConnectionLead;
      return {
        name: lead.name,
        avatar: lead.avatar,
        sub: lead.headline,
        company: lead.companyName,
        channelLabel: "LinkedIn",
        channelLogo: PLATFORM_LOGOS.linkedin,
        status: <ConnectionStatusBadge state={lead.state} />,
        profileUrl: lead.profileUrl,
        profileLabel: "Open LinkedIn profile",
        timeline: [
          { label: "Connection request sent", ms: lead.requestedAtMs, done: true },
          {
            label: "Request accepted",
            ms: lead.acceptedAtMs,
            done: lead.state !== "requested",
          },
          {
            label: "First message sent",
            ms: lead.messagedAtMs,
            done: lead.state === "messaged",
          },
        ],
      };
    }

    if (platform !== "status" && selected) {
      const isLinkedIn = selected.platform === "linkedin";
      const username = selected.username.replace(/^u\//, "");
      const firstMessage = messages[0];
      const lastIncoming = [...messages].reverse().find((m) => m.direction === "incoming");
      return {
        name: selected.name,
        avatar: selected.avatar,
        sub: isLinkedIn ? selected.headline || "" : `u/${username}`,
        company: "",
        channelLabel: isLinkedIn ? "LinkedIn" : "Reddit",
        channelLogo: isLinkedIn ? PLATFORM_LOGOS.linkedin : PLATFORM_LOGOS.reddit,
        status: (platform === "reddit" && redditStatusMode) ? (
          <RedditReplyBadge state={redditReplyState(messages)} />
        ) : selected.intent ? (
          <IntentBadge value={selected.intent} />
        ) : (
          <span className="lead-details-muted">In conversation</span>
        ),
        profileUrl: isLinkedIn
          ? selected.profileUrl || ""
          : `https://www.reddit.com/user/${encodeURIComponent(username)}`,
        profileLabel: isLinkedIn ? "Open LinkedIn profile" : "Open Reddit profile",
        timeline: [
          {
            label: "First message",
            ms: firstMessage?.createdAtMs || 0,
            done: Boolean(firstMessage),
          },
          {
            label: "Last reply from them",
            ms: lastIncoming?.createdAtMs || 0,
            done: Boolean(lastIncoming),
          },
          {
            label: "Last activity",
            ms: selected.updatedAtMs,
            done: Boolean(selected.updatedAtMs),
          },
        ],
      };
    }

    return null;
  })();

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: visitorsCss }} />

      <main className="inbox-page">
        <section className={`inbox-shell ${listMode ? "is-list" : "is-thread"} ${showAdminTools ? "" : "is-customer"}`}>
          <aside className="platform-rail">
            <div className="platform-rail-header">
              {gmailOpen
                ? "Gmail Inbox"
                : platform === "reddit"
                ? (redditStatusMode ? "Reddit Status" : "Reddit Inbox")
                : platform === "linkedin"
                  ? "LinkedIn Inbox"
                  : connectionStatusSyncing
                    ? "LinkedIn Status · Refreshing"
                    : "LinkedIn Status"}
            </div>

            <div className="platform-rail-inner">
              <div className="platform-rail-group">
                <div className="platform-rail-label">
                  Platforms
                </div>

                {/* Only platforms this customer base has connected. */}
                {showReddit ? (
                  <button
                    className={`platform-switch-button ${!gmailOpen && platform === "reddit" && !redditStatusMode ? "active" : ""}`}
                    type="button"
                    onClick={() => selectPlatform("reddit")}
                    aria-pressed={!gmailOpen && platform === "reddit" && !redditStatusMode}
                  >
                    <PlatformLogo src={PLATFORM_LOGOS.reddit} />
                    <span className="platform-switch-label">Reddit</span>
                  </button>
                ) : null}

                {showReddit ? (
                  <button
                    className={`platform-switch-button ${!gmailOpen && platform === "reddit" && redditStatusMode ? "active" : ""}`}
                    type="button"
                    onClick={selectRedditStatus}
                    aria-pressed={!gmailOpen && platform === "reddit" && redditStatusMode}
                  >
                    <StatusGlyph />
                    <span className="platform-switch-label">Reddit Status</span>
                  </button>
                ) : null}

                {showLinkedIn ? (
                  <button
                    className={`platform-switch-button ${!gmailOpen && platform === "linkedin" ? "active" : ""}`}
                    type="button"
                    onClick={() => selectPlatform("linkedin")}
                    aria-pressed={!gmailOpen && platform === "linkedin"}
                  >
                    <PlatformLogo src={PLATFORM_LOGOS.linkedin} />
                    <span className="platform-switch-label">LinkedIn</span>
                  </button>
                ) : null}

                {/* Gmail can't be connected yet, so it isn't listed. */}

                {showLinkedIn ? (
                  <button
                    className={`platform-switch-button ${!gmailOpen && platform === "status" ? "active" : ""}`}
                    type="button"
                    onClick={() => selectPlatform("status")}
                    aria-pressed={!gmailOpen && platform === "status"}
                  >
                    <StatusGlyph />
                    <span className="platform-switch-label">Status</span>
                  </button>
                ) : null}
              </div>

            </div>
          </aside>

          <section className="inbox-list" aria-label={`${platformTitle} inbox`}>
            <div className="inbox-list-inner">
              <div className="inbox-list-top">
                <h1 className="inbox-list-title">
                  {platform === "status" && !gmailOpen ? (
                    <StatusGlyph />
                  ) : (
                    <PlatformLogo src={platformTitleLogo} />
                  )}
                  {platformTitle}
                </h1>

                <label className="inbox-list-search">
                  <SearchIcon />
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search"
                    aria-label="Search inbox"
                  />
                </label>
              </div>

              <div className="inbox-list-section">
                <div className="inbox-list-heading">
                  <span>{listHeading.title}</span>
                  {!gmailOpen && !activeInboxLoading ? (
                    <span className="inbox-list-heading-count">{listRows.length}</span>
                  ) : null}
                </div>
                <p className="inbox-list-subheading">{listHeading.copy}</p>

                {redditStatusMode && platform === "reddit" && !gmailOpen ? (
                  <div className="reddit-status-filters" aria-label="Filter Reddit status">
                    {([
                      ["all", "All", conversations.length],
                      ["replied", "Replied", redditStatusCounts.replied],
                      ["waiting", "Waiting", redditStatusCounts.waiting],
                      ["incoming", "Incoming", redditStatusCounts.incoming],
                      ["no-messages", "No messages", redditStatusCounts["no-messages"]],
                    ] as const).map(([filter, label, count]) => (
                      <button key={filter} type="button"
                        className={`reddit-status-filter ${redditStatusFilter === filter ? "active" : ""}`}
                        aria-pressed={redditStatusFilter === filter}
                        onClick={() => setRedditStatusFilter(filter)}>
                        {label} ({count})
                      </button>
                    ))}
                  </div>
                ) : null}

                <div className="inbox-list-rows">
                  {gmailOpen ? (
                    <div className="inbox-list-empty">{listEmptyText}</div>
                  ) : activeInboxLoading ? (
                    <div className="inbox-list-skeleton">
                      <InboxThreadSkeleton />
                    </div>
                  ) : notConnectedMessage ? (
                    <div className="inbox-list-empty">{notConnectedMessage}</div>
                  ) : activeInboxError ? (
                    <div className="inbox-list-error">{activeInboxError}</div>
                  ) : listRows.length === 0 ? (
                    <div className="inbox-list-empty">
                      {query.trim() ? "Nothing matches your search." : listEmptyText}
                    </div>
                  ) : (
                    listRows.map((row) => (
                      <button
                        key={row.id}
                        type="button"
                        className={`inbox-list-row ${row.unread ? "unread" : ""}`}
                        onClick={() => openRow(row.id)}
                      >
                        <span className="inbox-list-person">
                          <span className="inbox-list-avatar-wrap">
                            {row.avatar ? (
                              <img
                                className="inbox-list-avatar"
                                src={row.avatar}
                                alt=""
                                referrerPolicy="no-referrer"
                              />
                            ) : (
                              <span
                                className="inbox-list-avatar linkedin-avatar-fallback"
                                aria-hidden="true"
                              >
                                <UserIcon strokeWidth={1.6} />
                              </span>
                            )}
                            {row.unread ? (
                              <span className="unread-dot" aria-hidden="true" />
                            ) : null}
                          </span>
                          <span className="inbox-list-name">{row.name}</span>
                        </span>

                        <span className="inbox-list-badge">{row.badge}</span>

                        <span className="inbox-list-preview">{row.preview}</span>

                        <span className="inbox-list-channel">
                          <PlatformLogo src={row.channelLogo} />
                          {row.channelLabel}
                        </span>

                        <span className="inbox-list-time">
                          <ChatBubbleIcon />
                          {formatAgo(row.timeMs)}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            </div>
          </section>

          <aside className="thread-panel">
            <div className="thread-panel-header">
              <button
                type="button"
                className="thread-back-button"
                onClick={backToList}
                aria-label="Back to all conversations"
                title="Back (Esc)"
              >
                <BackIcon />
              </button>
              <span className="thread-panel-title">
                {platform === "status" ? (
                  <StatusGlyph />
                ) : (
                  <PlatformLogo src={platformTitleLogo} />
                )}
                {platformTitle}
                <span className="thread-panel-count">
                  {platform === "status"
                    ? visibleConnectionLeads.length
                    : (redditStatusMode && platform === "reddit")
                      ? redditStatusConversations.length
                      : visibleConversations.length}
                </span>
              </span>
            </div>
            <div className="search-area">
              <label className="search-box">
                <SearchIcon />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search"
                  aria-label="Search inbox"
                />
              </label>
            </div>

            <div className="thread-list">
              {gmailOpen ? (
                <div
                  style={{
                    padding: "18px 12px",
                    color: "var(--fg-2)",
                    fontSize: 12,
                  }}
                >
                  No email conversations yet.
                </div>
              ) : activeInboxLoading ? (
                <InboxThreadSkeleton />
              ) : activeInboxError ? (
                <div
                  style={{
                    padding: "18px 12px",
                    color: "var(--red-4)",
                    fontSize: 12,
                    lineHeight: "17px",
                  }}
                >
                  {activeInboxError}
                </div>
              ) : (platform === "status"
                    ? visibleConnectionLeads.length === 0
                    : redditStatusMode && platform === "reddit"
                      ? redditStatusConversations.length === 0
                      : visibleConversations.length === 0) ? (
                <div
                  style={{
                    padding: "18px 12px",
                    color: "var(--fg-2)",
                    fontSize: 12,
                  }}
                >
                  {platform === "linkedin"
                    ? "No LinkedIn conversations yet."
                    : platform === "status"
                      ? "No LinkedIn requests have been sent yet."
                      : "No Reddit conversations yet."}
                </div>
              ) : null}

              {gmailOpen
                ? null
                : platform === "status"
                ? visibleConnectionLeads.map((lead) => {
                    const timeValue =
                      lead.state === "messaged"
                        ? lead.messagedAtMs
                        : lead.state === "accepted"
                          ? lead.acceptedAtMs || lead.requestedAtMs
                          : lead.requestedAtMs;

                    const preview =
                      lead.headline ||
                      lead.companyName ||
                      (lead.state === "requested"
                        ? "Waiting for acceptance"
                        : lead.state === "accepted"
                          ? "Ready to message"
                          : "First message sent");

                    return (
                      <button
                        className={`thread-row ${
                          selectedId === lead.id ? "selected" : ""
                        }`}
                        key={lead.id}
                        type="button"
                        onClick={() => setSelectedId(lead.id)}
                      >
                        <span className="thread-avatar-wrap">
                          {lead.avatar ? (
                            <img
                              className="thread-avatar"
                              src={lead.avatar}
                              alt=""
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <span
                              className="thread-avatar linkedin-avatar-fallback"
                              aria-hidden="true"
                            >
                              <UserIcon strokeWidth={1.6} />
                            </span>
                          )}
                        </span>

                        <span className="thread-copy">
                          <span className="thread-topline">
                            <span className="thread-name">{lead.name}</span>
                            <span className="thread-time">
                              {timeValue ? formatRelativeTime(timeValue) : ""}
                            </span>
                          </span>

                          <span className="thread-bottomline">
                            <span className="thread-preview">{preview}</span>
                            <ConnectionStatusBadge state={lead.state} />
                          </span>
                        </span>
                      </button>
                    );
                  })
                : (redditStatusMode && platform === "reddit"
                    ? redditStatusConversations
                    : visibleConversations).map((conversation) => (
                    <button
                      className={`thread-row ${
                        selectedId === conversation.id ? "selected" : ""
                      }`}
                      key={conversation.id}
                      type="button"
                      onClick={() => setSelectedId(conversation.id)}
                    >
                      <span className="thread-avatar-wrap">
                        {conversation.platform === "linkedin" &&
                        !conversation.avatar ? (
                          <span
                            className="thread-avatar linkedin-avatar-fallback"
                            aria-hidden="true"
                          >
                            <UserIcon strokeWidth={1.6} />
                          </span>
                        ) : (
                          <img
                            className="thread-avatar"
                            src={conversation.avatar}
                            alt=""
                            referrerPolicy="no-referrer"
                          />
                        )}
                        {conversation.unread ? (
                          <span className="unread-dot" aria-hidden="true" />
                        ) : null}
                      </span>

                      <span className="thread-copy">
                        <span className="thread-topline">
                          <span className="thread-name">{conversation.name}</span>
                          <span className="thread-time">{conversation.time}</span>
                        </span>

                        <span className="thread-bottomline">
                          <span className="thread-preview">
                            {conversation.preview}
                          </span>
                          {redditStatusMode && platform === "reddit"
                            ? <RedditReplyBadge state={redditReplyState(messagesByConversation[conversation.id] ?? [])} />
                            : <IntentBadge value={conversation.intent} />}
                        </span>
                      </span>
                    </button>
                  ))}
            </div>
          </aside>

          <section className="chat-panel">
            {gmailOpen ? (
              <div className="empty-chat">
                <div className="empty-chat-inner">
                  <img
                    src={PLATFORM_LOGOS.gmail}
                    alt=""
                    aria-hidden="true"
                    width={48}
                    height={48}
                    style={{ display: "block", margin: "0 auto", borderRadius: 12 }}
                  />
                  <div className="empty-chat-title">Gmail inbox</div>
                  <div className="empty-chat-copy">
                    We&apos;re adding email outreach. Replies from your leads will show up here.
                  </div>
                </div>
              </div>
            ) : activeInboxLoading ? (
              <InboxChatSkeleton />
            ) : platform === "status" && selectedConnectionLead ? (
              <>
                <header className="chat-header">
                  <div className="chat-profile">
                    {selectedConnectionLead.avatar ? (
                      <img
                        className="chat-avatar"
                        src={selectedConnectionLead.avatar}
                        alt=""
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <span
                        className="chat-avatar linkedin-avatar-fallback"
                        aria-hidden="true"
                      >
                        <UserIcon strokeWidth={1.6} />
                      </span>
                    )}

                    <div className="chat-profile-copy">
                      <div className="chat-profile-name-row">
                        <span className="chat-profile-name">
                          {selectedConnectionLead.name}
                        </span>
                        <ConnectionStatusBadge
                          state={selectedConnectionLead.state}
                        />
                      </div>
                      <div className="chat-profile-sub">
                        {selectedConnectionLead.headline ||
                          selectedConnectionLead.companyName ||
                          "LinkedIn"}
                      </div>
                    </div>
                  </div>

                  <div className="chat-actions">
                    <button
                      className="soft-action"
                      type="button"
                      onClick={() => {
                        if (selectedConnectionLead.profileUrl) {
                          window.open(
                            selectedConnectionLead.profileUrl,
                            "_blank",
                            "noopener,noreferrer"
                          );
                        }
                      }}
                      disabled={!selectedConnectionLead.profileUrl}
                    >
                      View lead
                    </button>
                  </div>
                </header>

                <div className="message-area" ref={messageAreaRef}>
                  <div className="chat-intro">
                    {selectedConnectionLead.avatar ? (
                      <img
                        className="chat-avatar"
                        src={selectedConnectionLead.avatar}
                        alt=""
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <span
                        className="chat-avatar linkedin-avatar-fallback"
                        aria-hidden="true"
                      >
                        <UserIcon strokeWidth={1.5} />
                      </span>
                    )}

                    <div className="chat-intro-name">
                      {selectedConnectionLead.name}
                    </div>

                    <div className="chat-intro-username">
                      {[
                        selectedConnectionLead.headline,
                        selectedConnectionLead.companyName,
                        "LinkedIn",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>

                    <div className="connection-status-note">
                      {selectedConnectionLead.state === "requested" ? (
                        <>
                          <strong>Request sent.</strong>{" "}
                          We're waiting for this person to accept the LinkedIn connection request.
                        </>
                      ) : selectedConnectionLead.state === "accepted" ? (
                        <>
                          <strong>Connection accepted.</strong>{" "}
                          {showAdminTools
                            ? "You can send the first message manually below."
                            : "We'll send the first message for you."}
                        </>
                      ) : (
                        <>
                          <strong>Message sent.</strong>{" "}
                          {showAdminTools
                            ? "Continue any follow-up from the LinkedIn inbox."
                            : "We'll handle the follow-up for you."}
                          <div>
                            <button
                              className="connection-status-open-inbox"
                              type="button"
                              onClick={() => {
                                setPlatform("linkedin");
                                if (selectedConnectionLead.conversationId) {
                                  setSelectedId(selectedConnectionLead.conversationId);
                                }
                              }}
                            >
                              Open LinkedIn inbox
                            </button>
                          </div>
                        </>
                      )}

                      <div className="connection-request-copy">
                        <span className="connection-request-copy-label">
                          Connection request note
                        </span>
                        {selectedConnectionLead.connectionRequestMessage ? (
                          <span className="connection-request-copy-text">
                            {selectedConnectionLead.connectionRequestMessage}
                          </span>
                        ) : (
                          <span className="connection-request-copy-empty">
                            {selectedConnectionLead.connectionRequestNoteMode === "without_note"
                              ? "This connection request was sent without a note."
                              : "No sent invitation note is recorded for this request. Check the lead's Firestore invitation record to confirm what was sent."}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {selectedConnectionLead.state === "accepted" ? (
                  <div className="composer-wrap">
                    {sendError ? (
                      <div className="composer-error" role="alert">
                        {sendError}
                      </div>
                    ) : null}

                    {emojiOpen ? (
                      <div className="emoji-popover">
                        <div className="emoji-popover-title">Emojis</div>
                        <div className="emoji-grid">
                          {emojis.map((emoji) => (
                            <button
                              key={emoji}
                              className="emoji-option"
                              type="button"
                              onClick={() => {
                                setDraft((current) => `${current}${emoji}`);
                                setEmojiOpen(false);
                              }}
                            >
                              {emoji}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    <div className="composer">
                      <button
                        className="composer-icon-button"
                        type="button"
                        aria-label="Emoji"
                        aria-expanded={emojiOpen}
                        onClick={() => setEmojiOpen((open) => !open)}
                      >
                        <EmojiIcon />
                      </button>

                      <textarea
                        value={draft}
                        onChange={(event) => {
                          setDraft(event.target.value);
                          if (sendError) setSendError("");
                          growComposer(event.currentTarget);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && !event.shiftKey) {
                            event.preventDefault();
                            void handleSendMessage();
                          }
                        }}
                        placeholder={`Message ${selectedConnectionLead.name}`}
                        rows={1}
                      />

                      <button
                        className="send-button"
                        type="button"
                        aria-label="Send message"
                        onClick={() => void handleSendMessage()}
                        disabled={sendingMessage || !draft.trim()}
                      >
                        <SendIcon />
                      </button>
                    </div>
                  </div>
                ) : null}
              </>
            ) : selected ? (
              <>
                <header className="chat-header">
                  <div className="chat-profile">
                    {selected.platform === "linkedin" &&
                    !selected.avatar ? (
                      <span
                        className="chat-avatar linkedin-avatar-fallback"
                        aria-hidden="true"
                      >
                        <UserIcon strokeWidth={1.6} />
                      </span>
                    ) : (
                      <img
                        className="chat-avatar"
                        src={selected.avatar}
                        alt=""
                        referrerPolicy="no-referrer"
                      />
                    )}

                    <div className="chat-profile-copy">
                      <div className="chat-profile-name-row">
                        <span className="chat-profile-name">{selected.name}</span>
                        <IntentBadge value={selected.intent} />
                      </div>
                      <div className="chat-profile-sub">
                        {selected.platform === "linkedin"
                          ? selected.headline || "LinkedIn"
                          : `u/${selected.username.replace(/^u\//, "")}`}
                      </div>
                    </div>
                  </div>

                  <div className="chat-actions">
                    <button
                      className="soft-action"
                      type="button"
                      onClick={() => {
                        if (selected.platform === "linkedin") {
                          if (selected.profileUrl) {
                            window.open(
                              selected.profileUrl,
                              "_blank",
                              "noopener,noreferrer"
                            );
                          }
                          return;
                        }

                        const username = selected.username.replace(/^u\//, "");
                        window.open(
                          `https://www.reddit.com/user/${encodeURIComponent(username)}`,
                          "_blank",
                          "noopener,noreferrer"
                        );
                      }}
                      disabled={
                        selected.platform === "linkedin" &&
                        !selected.profileUrl
                      }
                    >
                      View lead
                    </button>
                    <div className="wrong-lead-menu-anchor">
                      <button
                        className="icon-button"
                        type="button"
                        aria-label="More"
                        aria-expanded={showAdminTools && selected.platform === "linkedin" ? wrongLeadMenuOpen : undefined}
                        aria-haspopup={showAdminTools && selected.platform === "linkedin" ? "menu" : undefined}
                        onClick={() => {
                          if (!showAdminTools || selected.platform !== "linkedin") return;
                          setWrongLeadMenuOpen((open) => !open);
                          setWrongLeadError("");
                        }}
                      >
                        <MoreIcon />
                      </button>
                      {showAdminTools && selected.platform === "linkedin" && wrongLeadMenuOpen ? (
                        <div className="wrong-lead-menu" role="menu">
                          <button
                            type="button"
                            role="menuitem"
                            disabled={wrongLeadRemoving}
                            onClick={() => void removeWrongLead()}
                          >
                            {wrongLeadRemoving ? "Removing…" : "Remove wrong lead"}
                          </button>
                          {wrongLeadError ? <div className="wrong-lead-menu-error" role="alert">{wrongLeadError}</div> : null}
                        </div>
                      ) : null}
                    </div>
                  </div>
                </header>

                <div className="message-area" ref={messageAreaRef}>
                  <div className="chat-intro">
                    {selected.platform === "linkedin" &&
                    !selected.avatar ? (
                      <span
                        className="chat-avatar linkedin-avatar-fallback"
                        aria-hidden="true"
                      >
                        <UserIcon strokeWidth={1.5} />
                      </span>
                    ) : (
                      <img
                        className="chat-avatar"
                        src={selected.avatar}
                        alt=""
                        referrerPolicy="no-referrer"
                      />
                    )}

                    <div className="chat-intro-name">{selected.name}</div>

                    <div className="chat-intro-username">
                      {selected.platform === "linkedin"
                        ? selected.headline
                          ? `${selected.headline} · LinkedIn`
                          : "LinkedIn"
                        : `u/${selected.username.replace(/^u\//, "")} · Reddit`}
                    </div>

                    <button
                      className="chat-intro-action"
                      type="button"
                      onClick={() => {
                        if (selected.platform === "linkedin") {
                          if (selected.profileUrl) {
                            window.open(
                              selected.profileUrl,
                              "_blank",
                              "noopener,noreferrer"
                            );
                          }
                          return;
                        }

                        const username = selected.username.replace(/^u\//, "");
                        window.open(
                          `https://www.reddit.com/user/${encodeURIComponent(username)}`,
                          "_blank",
                          "noopener,noreferrer"
                        );
                      }}
                      disabled={
                        selected.platform === "linkedin" &&
                        !selected.profileUrl
                      }
                    >
                      View lead
                    </button>
                  </div>

                  <div className="message-thread">
                    <div className="conversation-context">
                      {selected.platform === "linkedin"
                        ? "This LinkedIn conversation is synced through the connected LinkedIn account."
                        : "We found this person through their recent Reddit activity and buying intent."}
                    </div>

                    {messages.length > 0 ? (
                      messages.map((message, index) => {
                        const day = messageDayLabel(message.createdAtMs);
                        const previousDay =
                          index > 0
                            ? messageDayLabel(messages[index - 1].createdAtMs)
                            : "";
                        const outgoing = message.direction === "outgoing";
                        const sender =
                          outgoing && selected.platform === "linkedin" && linkedinSender
                            ? linkedinSender
                            : null;
                        const senderName = outgoing
                          ? sender?.name || customerBusiness?.name || "You"
                          : selected.name;
                        const senderPicture = outgoing
                          ? sender?.picture || (sender ? "" : customerLogo)
                          : "";

                        return (
                          <React.Fragment key={message.id}>
                            {day && day !== previousDay ? (
                              <div className="message-day">{day}</div>
                            ) : null}

                            <div className={`message-block ${message.direction}`}>
                              {outgoing ? (
                                senderPicture ? (
                                  <img
                                    className="message-block-avatar"
                                    src={senderPicture}
                                    alt=""
                                    referrerPolicy="no-referrer"
                                  />
                                ) : (
                                  <span
                                    className="message-block-avatar outgoing-initial"
                                    aria-hidden="true"
                                  >
                                    {senderName.charAt(0).toUpperCase()}
                                  </span>
                                )
                              ) : selected.avatar ? (
                                <img
                                  className="message-block-avatar"
                                  src={selected.avatar}
                                  alt=""
                                  referrerPolicy="no-referrer"
                                />
                              ) : (
                                <span className="message-block-avatar" aria-hidden="true">
                                  <UserIcon size={16} strokeWidth={1.6} />
                                </span>
                              )}

                              <div className="message-block-card">
                                <div className="message-block-head">
                                  <span className="message-block-name">{senderName}</span>
                                  {message.sentByBantico ? (
                                    <span className="message-block-role">Sent by {AGENT_NAME}</span>
                                  ) : null}
                                  <span
                                    className="message-block-time"
                                    title={formatFullDate(message.createdAtMs)}
                                  >
                                    {formatAgo(message.createdAtMs) || message.time}
                                  </span>
                                </div>
                                <div className="message-block-text">{message.text}</div>
                              </div>
                            </div>
                          </React.Fragment>
                        );
                      })
                    ) : (
                      <div className="message-date">
                        No messages in this conversation yet.
                      </div>
                    )}

                    {(() => {
                      const last = messages[messages.length - 1];
                      const handledByUs = messages.some((m) => m.sentByBantico);
                      if (!last || !handledByUs) return null;
                      const firstName =
                        selected.name.replace(/^u\//, "").split(/\s+/)[0] || "them";
                      const waitingOnUs = last.direction === "incoming";
                      return (
                        <>
                          {last.sentByBantico ? (
                            <div className="thread-event">
                              <span className="thread-event-dot" aria-hidden="true" />
                              <span>
                                <strong>{AGENT_NAME}</strong> sent the latest message
                              </span>
                              <span className="thread-event-sep" aria-hidden="true">·</span>
                              <span className="thread-event-time">
                                {formatAgo(last.createdAtMs)}
                              </span>
                            </div>
                          ) : null}

                          <div className="thread-status-bar" role="status">
                            <span className="thread-status-icon">
                              <SparkleIcon />
                            </span>
                            <span>
                              <strong>{AGENT_NAME}</strong>{" "}
                              {waitingOnUs
                                ? `is handling this conversation and replying to ${firstName}`
                                : `is handling this conversation · waiting for ${firstName} to reply`}
                            </span>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                </div>

                <div className="composer-wrap">
                  {sendError ? (
                    <div className="composer-error" role="alert">
                      {sendError}
                    </div>
                  ) : null}

                  {emojiOpen ? (
                    <div className="emoji-popover">
                      <div className="emoji-popover-title">Emojis</div>
                      <div className="emoji-grid">
                        {emojis.map((emoji) => (
                          <button
                            key={emoji}
                            className="emoji-option"
                            type="button"
                            onClick={() => {
                              setDraft((current) => `${current}${emoji}`);
                              setEmojiOpen(false);
                            }}
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className="composer">
                    <button
                      className="composer-icon-button"
                      type="button"
                      aria-label="Emoji"
                      aria-expanded={emojiOpen}
                      onClick={() => setEmojiOpen((open) => !open)}
                    >
                      <EmojiIcon />
                    </button>

                    <textarea
                      value={draft}
                      onChange={(event) => {
                        setDraft(event.target.value);
                        if (sendError) setSendError("");
                        growComposer(event.currentTarget);
                      }}
                      onKeyDown={(event) => {
                        if (
                          event.key === "Enter" &&
                          !event.shiftKey
                        ) {
                          event.preventDefault();
                          void handleSendMessage();
                        }
                      }}
                      placeholder={`Message ${selected.name}`}
                      rows={1}
                    />

                    <button
                      className="send-button"
                      type="button"
                      aria-label="Send message"
                      onClick={() => {
                        void handleSendMessage();
                      }}
                      disabled={
                        sendingMessage ||
                        !draft.trim()
                      }
                    >
                      <SendIcon />
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="empty-chat">
                <div className="empty-chat-inner">
                  <div className="empty-chat-icon">
                    <ComposeIcon />
                  </div>
                  <div className="empty-chat-title">
                    {platform === "linkedin"
                      ? "LinkedIn inbox"
                      : platform === "status"
                        ? "LinkedIn status"
                        : "Your messages"}
                  </div>
                  <div className="empty-chat-copy">
                    {platform === "linkedin"
                      ? "LinkedIn conversations from your connected account will appear here."
                      : platform === "status"
                        ? "Select a requested or accepted LinkedIn lead to view its status."
                        : "Select a conversation or start a new message."}
                  </div>
                </div>
              </div>
            )}
          </section>

          <aside className="lead-details" aria-label="Lead details">
            {detail ? (
              <>
                <div className="lead-details-section">
                  <div className="lead-details-section-head">
                    <h2 className="lead-details-section-title">Lead details</h2>
                    <button
                      type="button"
                      className={`lead-details-chevron ${collapsedSections.lead ? "collapsed" : ""}`}
                      onClick={() => toggleSection("lead")}
                      aria-label="Toggle lead details"
                      aria-expanded={!collapsedSections.lead}
                    >
                      <ChevronSmall />
                    </button>
                  </div>

                  {collapsedSections.lead ? null : (
                    <>
                      <div className="lead-details-person">
                        {detail.avatar ? (
                          <img
                            className="lead-details-avatar"
                            src={detail.avatar}
                            alt=""
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <span
                            className="lead-details-avatar linkedin-avatar-fallback"
                            aria-hidden="true"
                          >
                            <UserIcon strokeWidth={1.6} />
                          </span>
                        )}
                        <div style={{ minWidth: 0 }}>
                          <div className="lead-details-name">{detail.name}</div>
                          {detail.sub ? (
                            <div className="lead-details-sub">{detail.sub}</div>
                          ) : null}
                        </div>
                      </div>

                      <div className="lead-details-grid">
                        <span className="lead-details-label">Company</span>
                        <span className="lead-details-value">
                          {detail.company || (
                            <span className="lead-details-muted">No company</span>
                          )}
                        </span>

                        <span className="lead-details-label">Status</span>
                        <span className="lead-details-value">{detail.status}</span>

                        <span className="lead-details-label">Platform</span>
                        <span className="lead-details-value">
                          <PlatformLogo src={detail.channelLogo} />
                          {detail.channelLabel}
                        </span>

                        <span className="lead-details-label">Profile</span>
                        <span className="lead-details-value">
                          {detail.profileUrl ? (
                            <a href={detail.profileUrl} target="_blank" rel="noopener noreferrer">
                              {detail.profileLabel.replace(/^Open /, "")}
                            </a>
                          ) : (
                            <span className="lead-details-muted">Not set</span>
                          )}
                        </span>
                      </div>
                    </>
                  )}
                </div>

                <div className="lead-details-section">
                  <div className="lead-details-section-head">
                    <h2 className="lead-details-section-title">Customer details</h2>
                    <button
                      type="button"
                      className={`lead-details-chevron ${collapsedSections.customer ? "collapsed" : ""}`}
                      onClick={() => toggleSection("customer")}
                      aria-label="Toggle customer details"
                      aria-expanded={!collapsedSections.customer}
                    >
                      <ChevronSmall />
                    </button>
                  </div>

                  {collapsedSections.customer ? null : (
                    <div className="lead-details-grid">
                      <span className="lead-details-label">Customer</span>
                      <span className="lead-details-value">
                        <span className="customer-chip">
                          {customerLogo ? (
                            <img className="customer-logo" src={customerLogo} alt="" />
                          ) : (
                            <span className="customer-logo" aria-hidden="true">
                              {(customerBusiness?.name || "B").charAt(0).toUpperCase()}
                            </span>
                          )}
                          <span className="customer-chip-name">
                            {customerBusiness?.name || "—"}
                          </span>
                        </span>
                      </span>

                      {linkedinSender ? (
                        <>
                          <span className="lead-details-label">Sends as</span>
                          <span className="lead-details-value">
                            <span className="customer-chip">
                              {linkedinSender.picture ? (
                                <img
                                  className="customer-logo"
                                  src={linkedinSender.picture}
                                  alt=""
                                  referrerPolicy="no-referrer"
                                  style={{ borderRadius: 999 }}
                                />
                              ) : null}
                              <span className="customer-chip-name">{linkedinSender.name}</span>
                            </span>
                          </span>
                        </>
                      ) : null}

                      <span className="lead-details-label">Website</span>
                      <span className="lead-details-value">
                        {customerBusiness?.domain ? (
                          <a
                            href={`https://${customerBusiness.domain}`}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {customerBusiness.domain}
                          </a>
                        ) : (
                          <span className="lead-details-muted">Not set</span>
                        )}
                      </span>

                      {platform === "status" || messages.some((m) => m.sentByBantico) ? (
                        <>
                          <span className="lead-details-label">Handled by</span>
                          <span className="lead-details-value">{AGENT_NAME}</span>
                        </>
                      ) : null}

                      <span className="lead-details-label">First contact</span>
                      <span className="lead-details-value">
                        {detail.timeline[0]?.ms ? (
                          formatAgo(detail.timeline[0].ms)
                        ) : (
                          <span className="lead-details-muted">—</span>
                        )}
                      </span>

                      <span className="lead-details-label">Last activity</span>
                      <span className="lead-details-value">
                        {(() => {
                          const last = Math.max(0, ...detail.timeline.map((step) => step.ms || 0));
                          return last ? formatAgo(last) : <span className="lead-details-muted">—</span>;
                        })()}
                      </span>
                    </div>
                  )}
                </div>

                <div className="lead-details-section">
                  <div className="lead-details-section-head">
                    <h2 className="lead-details-section-title">Timeline</h2>
                    <button
                      type="button"
                      className={`lead-details-chevron ${collapsedSections.timeline ? "collapsed" : ""}`}
                      onClick={() => toggleSection("timeline")}
                      aria-label="Toggle timeline"
                      aria-expanded={!collapsedSections.timeline}
                    >
                      <ChevronSmall />
                    </button>
                  </div>

                  {collapsedSections.timeline ? null : (
                    <ul className="lead-timeline">
                      {detail.timeline.map((step) => (
                        <li
                          key={step.label}
                          className={`lead-timeline-item ${step.done ? "" : "pending"}`}
                        >
                          {step.label}
                          <span className="lead-timeline-time">
                            {step.done && step.ms
                              ? formatFullDate(step.ms)
                              : step.done
                                ? "Done"
                                : "Not yet"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            ) : null}
          </aside>
        </section>
      </main>
    </>
  );
}


/* Grow the message field with the text (up to ~14 lines), so long
   messages stay readable while writing. */
function growComposer(element: HTMLTextAreaElement | null) {
  if (!element) return;
  element.style.height = "auto";
  element.style.height = `${Math.min(element.scrollHeight, 340)}px`;
}

export default function BanticoInboxPage() {
  return <CustomerInboxPage />;
}