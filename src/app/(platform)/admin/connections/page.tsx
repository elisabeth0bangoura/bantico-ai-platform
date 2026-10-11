"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { type User } from "firebase/auth";
import { collection, onSnapshot } from "firebase/firestore";

import { auth, db } from "@/lib/firebaseClient";
import { getFunctions, httpsCallable } from "firebase/functions";
import { User as UserIcon } from "lucide-react";
import { usePathname } from "next/navigation";
import { useWorkspace } from "../../WorkspaceContext";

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
  hiddenFromCustomer: boolean;
};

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
  linkedLeadId?: string;
  linkedinProviderId?: string;
  publicIdentifier?: string;
};

type Message = {
  id: string;
  direction: "incoming" | "outgoing";
  text: string;
  time: string;
  createdAtMs: number;
};

const visitorsCss = `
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
  --background-subtle: #fafafa;

  --bg-1: #fff;
  --bg-2: #f5f5f5;
  --bg-3: #f0f0f0;
  --bg-4: #e8e8e8;

  --fg-1: #b3b3b3;
  --fg-2: #999;
  --fg-3: #666;
  --fg-4: #181925;

  --bg-a1: #00000008;
  --bg-a2: #0000000d;
  --bg-a3: #00000014;
  --bg-a4: #0000001f;

  --green-1: #effbf2;
  --green-2: #c2efcd;
  --green-3: #71da8b;
  --green-4: #33c758;

  --purple-1: #f1f1fe;
  --purple-2: #dad9fc;
  --purple-3: #b5b3f9;
  --purple-4: #918df6;
  --purple-5: #6f61f6;

  --amber-1: #fff8eb;
  --amber-4: #ffa600;

  --red-1: #fff3f0;
  --red-4: #ff2f00;

  --shadow-1: 0px 1px 1px #00000014,0px 0px 0px 1px #0000000d;
  --shadow-2: 0px 1px 3px #00000014,0px 0px 0px 1px #00000005;
  --shadow-3: 0px 1px 3px #0000000f,0px 8px 16px #0000000f,0px 0px 0px 1px #00000005;

  --default-font-family: "OpenRunde","Open Runde","Inter",sans-serif;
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
  height: calc(100dvh - 44px);
  min-height: 0;
  padding: 44px 0 0;
  margin: 0;
  overflow: hidden;
  color: var(--fg-3);
  background: var(--background);
  font-family: var(--default-font-family, ui-sans-serif, system-ui, sans-serif);
  letter-spacing: -.02em;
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
  border-right: 1px solid var(--bg-a2);
  background: #fbfbfb;
}

.platform-rail-header {
  min-height: 52px;
  padding: 0 20px;
  display: flex;
  align-items: center;
  border-bottom: 1px solid var(--bg-a2);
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
  border-right: 1px solid var(--bg-a2);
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
  border-bottom: 1px solid var(--bg-a2);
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
  border-bottom: 1px solid var(--bg-a2);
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

.soft-action:hover {
  background: var(--bg-a2);
  color: var(--fg-4);
}

.inbox-more-wrap {
  position: relative;
}

.inbox-more-menu {
  position: absolute;
  right: 0;
  top: calc(100% + 7px);
  z-index: 60;
  width: 225px;
  padding: 6px;
  border-radius: 10px;
  border: 1px solid var(--bg-a3);
  background: var(--background);
  box-shadow: var(--shadow-3);
}

.inbox-more-action {
  width: 100%;
  padding: 10px;
  text-align: left;
  border-radius: 6px;
  cursor: pointer;
  background: transparent;
  color: var(--red-4);
  font-size: 12px;
}

.inbox-more-action:hover { background: var(--bg-2); }
.inbox-more-action:disabled { opacity: .5; cursor: default; }
.inbox-more-action.restore { color: var(--fg-4); }

.inbox-visibility-error {
  padding: 9px 18px;
  color: var(--red-4);
  background: var(--red-1);
  font-size: 12px;
  flex-shrink: 0;
}

.inbox-hidden-toggle {
  display: block;
  width: fit-content;
  margin: 7px 0 0 auto;
  padding: 5px 7px;
  border-radius: 6px;
  background: transparent;
  color: var(--fg-2);
  font-size: 11px;
  cursor: pointer;
}
.inbox-hidden-toggle:hover { background: var(--bg-a1); }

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
  border: 1px solid var(--bg-a2);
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
  border-top: 1px solid var(--bg-a2);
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
    connectionRequestMessage: cleanText(
      data.connectionRequestMessageSent ||
      data.connectionRequestMessage ||
      data.linkedinConnectionRequestMessage ||
      data.linkedinInviteMessage
    ),
    hiddenFromCustomer: data.hiddenFromCustomer === true,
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
    hiddenFromCustomer: data.hiddenFromCustomer === true,
    linkedLeadId: cleanId(data.leadId || data.linkedinLeadId || data.leadDocumentId),
    linkedinProviderId: providerId,
    publicIdentifier,
  };
}

/** Match the same person across a Leads document and a synced linkedinChats document.
 * Prefer provider IDs and document relationships; names are a last resort because
 * older synced chats may not contain a LinkedIn provider ID or a lead link.
 */
function isLinkedInChatForLead(
  chat: Conversation,
  lead: LinkedInConnectionLead
): boolean {
  if (chat.platform !== "linkedin") return false;
  if (chat.linkedLeadId && chat.linkedLeadId === lead.id) return true;
  if (chat.linkedinProviderId && lead.linkedinProviderId) {
    return chat.linkedinProviderId === lead.linkedinProviderId;
  }
  if (chat.publicIdentifier && lead.publicIdentifier) {
    return chat.publicIdentifier.toLowerCase() === lead.publicIdentifier.toLowerCase();
  }

  const name = chat.name.trim().toLowerCase();
  return Boolean(name && name !== "linkedin user" && name === lead.name.trim().toLowerCase());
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

  return {
    id,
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

function CustomerInboxPage() {
  const pathname = usePathname();
  // UI gating only; production Firestore rules must restrict visibility writes to admins.
  const isAdminInboxRoute = pathname?.startsWith("/admin") ?? false;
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
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [draft, setDraft] = useState("");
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
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [showHiddenLeads, setShowHiddenLeads] = useState(false);
  const [visibilitySaving, setVisibilitySaving] = useState(false);
  const [visibilityError, setVisibilityError] = useState("");
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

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
    setVisibilityError("");
    setShowHiddenLeads(false);
    setMoreMenuOpen(false);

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
    // Also load Leads while LinkedIn inbox is open so we can hide a wrong lead
    // even when the same person exists in both connection status and inbox.
    if (!workspaceContext || (platform !== "status" && platform !== "linkedin")) {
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
            (lead): lead is LinkedInConnectionLead => lead !== null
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

  const platformConversations = useMemo(() => {
    if (platform === "reddit") return conversations;
    if (platform !== "linkedin") return [];

    return linkedinConversations.filter((chat) => {
      if (isAdminInboxRoute && showHiddenLeads) return true;
      return !chat.hiddenFromCustomer && !connectionLeads.some(
        (lead) => lead.hiddenFromCustomer && isLinkedInChatForLead(chat, lead)
      );
    });
  }, [platform, conversations, linkedinConversations, connectionLeads, isAdminInboxRoute, showHiddenLeads]);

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

  const visibleConnectionLeads = useMemo(() => {
    const q = query.trim().toLowerCase();

    return connectionLeads.filter((lead) => {
      if (lead.hiddenFromCustomer && !(isAdminInboxRoute && showHiddenLeads)) return false;
      return (
        !q ||
        lead.name.toLowerCase().includes(q) ||
        lead.headline.toLowerCase().includes(q) ||
        lead.companyName.toLowerCase().includes(q) ||
        connectionStateLabel(lead.state).toLowerCase().includes(q)
      );
    });
  }, [connectionLeads, query, isAdminInboxRoute, showHiddenLeads]);

  const displayableConnectionLeads = useMemo(() =>
    connectionLeads.filter((lead) =>
      !lead.hiddenFromCustomer || (isAdminInboxRoute && showHiddenLeads)
    ), [connectionLeads, isAdminInboxRoute, showHiddenLeads]);

  const selectedConnectionLead =
    platform === "status"
      ? displayableConnectionLeads.find((lead) => lead.id === selectedId) ?? null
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

  const activeInboxError =
    platform === "reddit"
      ? inboxError
      : platform === "linkedin"
        ? linkedinError
        : connectionStatusError;

  useEffect(() => {
    setSelectedId((current) => {
      if (platform === "status") {
        if (
          current &&
          displayableConnectionLeads.some((lead) => lead.id === current)
        ) {
          return current;
        }

        return displayableConnectionLeads[0]?.id ?? "";
      }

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
  }, [platform, platformConversations, displayableConnectionLeads]);

  useEffect(() => {
    setDraft("");
    setEmojiOpen(false);
    setSendError("");
  }, [platform]);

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

  useEffect(() => {
    setMoreMenuOpen(false);
    setVisibilityError("");
  }, [selectedId, platform]);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMoreMenuOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [moreMenuOpen]);

  type VisibilityTarget =
    | { kind: "lead"; id: string; name: string; hidden: boolean }
    | { kind: "chat"; id: string; name: string; hidden: boolean };

  const setLeadVisibility = async (target: VisibilityTarget) => {
    if (!workspaceContext || !user || !isAdminInboxRoute || visibilitySaving) return;

    const shouldHide = !target.hidden;
    if (shouldHide && !window.confirm(
      `Remove ${target.name} from the customer-facing inbox?\n\nThe lead and conversation history will be kept in Firebase.`
    )) return;

    setVisibilitySaving(true);
    setVisibilityError("");
    setMoreMenuOpen(false);

    try {
      const functions = getFunctions(auth.app, "europe-west3");
      const callable = httpsCallable<
        {
          organisationId: string;
          workspaceId: string;
          leadId?: string;
          chatId?: string;
          hidden: boolean;
        },
        { ok: boolean; leadsUpdated: number; chatsUpdated: number }
      >(functions, "setWrongLeadVisibility", { timeout: 60_000 });

      await callable({
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        ...(target.kind === "lead" ? { leadId: target.id } : { chatId: target.id }),
        hidden: shouldHide,
      });
      // Firestore onSnapshot will remove/restore the lead in real-time.
    } catch (error) {
      console.error("[Bantico Inbox] Could not change customer lead visibility:", error);
      setVisibilityError(error instanceof Error ? error.message : "Could not update the lead. Please try again.");
    } finally {
      setVisibilitySaving(false);
    }
  };

  const renderMoreMenu = (target: VisibilityTarget) => {
    if (!isAdminInboxRoute) return null;
    return (
      <div className="inbox-more-wrap" ref={moreMenuRef}>
        <button
          className="icon-button"
          type="button"
          aria-label="More lead actions"
          aria-expanded={moreMenuOpen}
          aria-haspopup="menu"
          onClick={() => setMoreMenuOpen((open) => !open)}
        >
          <MoreIcon />
        </button>
        {moreMenuOpen && (
          <div className="inbox-more-menu" role="menu">
            <button
              className={`inbox-more-action ${target.hidden ? "restore" : ""}`}
              type="button"
              role="menuitem"
              disabled={visibilitySaving}
              onClick={() => void setLeadVisibility(target)}
            >
              {target.hidden ? "Restore to customer view" : "Remove wrong lead"}
            </button>
          </div>
        )}
      </div>
    );
  };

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

        if (selectedLead.hiddenFromCustomer) {
          throw new Error("Restore this lead before sending a message.");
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
        if (selectedConversation?.hiddenFromCustomer || connectionLeads.some(
          (lead) => lead.hiddenFromCustomer && selectedConversation && isLinkedInChatForLead(selectedConversation, lead)
        )) {
          throw new Error("Restore this lead before sending a message.");
        }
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

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: visitorsCss }} />

      <main className="inbox-page">
        <section className="inbox-shell">
          <aside className="platform-rail">
            <div className="platform-rail-header">
              {platform === "reddit"
                ? "Reddit Inbox"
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

                <button
                  className={`platform-switch-button ${platform === "reddit" ? "active" : ""}`}
                  type="button"
                  onClick={() => setPlatform("reddit")}
                  aria-pressed={platform === "reddit"}
                >
                  Reddit
                </button>

                <button
                  className={`platform-switch-button ${platform === "linkedin" ? "active" : ""}`}
                  type="button"
                  onClick={() => setPlatform("linkedin")}
                  aria-pressed={platform === "linkedin"}
                >
                  LinkedIn
                </button>

                <button
                  className={`platform-switch-button ${platform === "status" ? "active" : ""}`}
                  type="button"
                  onClick={() => setPlatform("status")}
                  aria-pressed={platform === "status"}
                >
                  Status
                </button>
              </div>

              <div className="platform-rail-divider" />

              <div className="platform-custom-section">
                <div className="platform-rail-label">
                  Custom Views
                </div>

                <div className="platform-custom-card">
                  <p className="platform-custom-title">
                    No custom views yet
                  </p>

                  <p className="platform-custom-copy">
                    Create and save custom inbox views to organize your conversations
                  </p>

                  <button
                    className="platform-custom-button"
                    type="button"
                  >
                    <span className="platform-custom-plus" aria-hidden="true">
                      +
                    </span>
                    <span>New custom view</span>
                  </button>
                </div>
              </div>
            </div>
          </aside>

          <aside className="thread-panel">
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
              {isAdminInboxRoute && (platform === "linkedin" || platform === "status") && (
                <button
                  className="inbox-hidden-toggle"
                  type="button"
                  aria-pressed={showHiddenLeads}
                  onClick={() => setShowHiddenLeads((value) => !value)}
                >
                  {showHiddenLeads ? "Hide removed leads" : "Show removed leads"}
                </button>
              )}
            </div>

            <div className="thread-list">
              {activeInboxLoading ? (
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

              {platform === "status"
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
                            {lead.hiddenFromCustomer ? (
                              <span className="intent-badge neutral">Removed</span>
                            ) : (
                              <ConnectionStatusBadge state={lead.state} />
                            )}
                          </span>
                        </span>
                      </button>
                    );
                  })
                : visibleConversations.map((conversation) => (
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
                          {conversation.platform === "linkedin" && (
                            conversation.hiddenFromCustomer || connectionLeads.some(
                              (lead) => lead.hiddenFromCustomer && isLinkedInChatForLead(conversation, lead)
                            )
                          ) ? (
                            <span className="intent-badge neutral">Removed</span>
                          ) : (
                            <IntentBadge value={conversation.intent} />
                          )}
                        </span>
                      </span>
                    </button>
                  ))}
            </div>
          </aside>

          <section className="chat-panel">
            {visibilityError ? <div className="inbox-visibility-error" role="alert">{visibilityError}</div> : null}
            {activeInboxLoading ? (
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
                    {renderMoreMenu({
                      kind: "lead",
                      id: selectedConnectionLead.id,
                      name: selectedConnectionLead.name,
                      hidden: selectedConnectionLead.hiddenFromCustomer,
                    })}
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
                          Bantico is waiting for this person to accept the LinkedIn connection request.
                        </>
                      ) : selectedConnectionLead.state === "accepted" ? (
                        <>
                          <strong>Connection accepted.</strong>{" "}
                          You can send the first message manually below.
                        </>
                      ) : (
                        <>
                          <strong>Message sent.</strong>{" "}
                          Continue any follow-up from the LinkedIn inbox.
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
                            No note was sent with this connection request.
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
                    {selected.platform === "linkedin"
                      ? renderMoreMenu({
                          kind: "chat",
                          id: selected.id,
                          name: selected.name,
                          hidden: Boolean(selected.hiddenFromCustomer) || connectionLeads.some(
                            (lead) => lead.hiddenFromCustomer && isLinkedInChatForLead(selected, lead)
                          ),
                        })
                      : null}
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
                        : "Bantico found this prospect through a campaign based on their recent Reddit activity and buying intent."}
                    </div>

                    <div className="message-date">
                      {messages.length > 0 ? "Conversation" : ""}
                    </div>

                    {messages.length > 0 ? (
                      messages.map((message) => (
                        <div
                          className={`message-row ${message.direction}`}
                          key={message.id}
                        >
                          <div className="message-wrap">
                            <div className="message-bubble">{message.text}</div>
                            <div className="message-meta">{message.time}</div>
                          </div>
                        </div>
                      ))
                    ) : (
                      <div className="message-date">
                        No messages in this conversation yet.
                      </div>
                    )}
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
        </section>
      </main>
    </>
  );
}


export default function BanticoInboxPage() {
  return <CustomerInboxPage />;
}