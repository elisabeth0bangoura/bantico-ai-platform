"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { type User } from "firebase/auth";
import {
  collection,
  getDocs,
  onSnapshot,
} from "firebase/firestore";

import { auth, db } from "@/lib/firebaseClient";
import { getFunctions, httpsCallable } from "firebase/functions";
import { User as UserIcon } from "lucide-react";
import { useWorkspace } from "../../../WorkspaceContext";

type InboxTab = "primary" | "interested" | "requests";
type InboxPlatform = "reddit" | "linkedin";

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

const adminInboxCss = `
.admin-inbox-page {
  min-height: 100%;
  padding: 12px 24px 40px;
  background: #fff;
  color: #181925;
  font-family: "OpenRunde","Open Runde","Inter",ui-sans-serif,system-ui,sans-serif;
  letter-spacing: -.02em;
}

.admin-inbox-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
}

.admin-inbox-title {
  margin: 0;
  color: #181925;
  font-size: 30px;
  line-height: 36px;
  font-weight: 500;
}

.admin-inbox-subtitle {
  margin: 4px 0 0;
  color: #999;
  font-size: 13px;
  line-height: 18px;
}

.admin-inbox-inline-stats {
  margin-top: 44px;
  display: flex;
  align-items: center;
  gap: 28px;
  flex-wrap: wrap;
  color: #666;
  font-size: 14px;
  line-height: 20px;
}

.admin-inbox-inline-stats strong {
  margin-right: 4px;
  color: #181925;
  font-weight: 500;
}

.admin-inbox-cards {
  margin-top: 14px;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
}

.admin-inbox-card {
  min-width: 0;
  height: 88px;
  padding: 14px;
  border: 1px solid rgba(24,25,37,.11);
  border-radius: 8px;
  background: #fff;
}

.admin-inbox-card-label {
  display: block;
  color: #999;
  font-family: "SFMono-Regular","SF Mono",Menlo,monospace;
  font-size: 9px;
  line-height: 13px;
  font-weight: 500;
  letter-spacing: .08em;
  text-transform: uppercase;
}

.admin-inbox-card-value {
  display: block;
  margin-top: 14px;
  color: #181925;
  font-size: 20px;
  line-height: 24px;
  font-weight: 500;
}

.admin-inbox-section {
  margin-top: 36px;
}

.admin-inbox-section-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
}

.admin-inbox-section-title {
  margin: 0;
  color: #181925;
  font-size: 15px;
  line-height: 20px;
  font-weight: 500;
}

.admin-inbox-section-subtitle {
  margin: 2px 0 0;
  color: #999;
  font-size: 12px;
  line-height: 17px;
}

.admin-inbox-count {
  color: #999;
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
}

.admin-inbox-toolbar {
  margin-top: 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
}

.admin-inbox-search {
  width: 256px;
  height: 30px;
  padding: 0 10px 0 30px;
  border: 1px solid rgba(24,25,37,.10);
  border-radius: 6px;
  outline: none;
  background: #fff;
  color: #181925;
  font: inherit;
  font-size: 12px;
  line-height: 16px;
  transition: border-color .15s ease, box-shadow .15s ease;
}

.admin-inbox-search:focus {
  border-color: rgba(24,25,37,.22);
  box-shadow: 0 0 0 2px rgba(24,25,37,.03);
}

.admin-inbox-search::placeholder {
  color: #aaa;
}

.admin-inbox-search-wrap {
  position: relative;
  width: fit-content;
}

.admin-inbox-search-icon {
  position: absolute;
  left: 9px;
  top: 50%;
  width: 13px;
  height: 13px;
  transform: translateY(-50%);
  color: #aaa;
  pointer-events: none;
}

.admin-inbox-table {
  margin-top: 12px;
  overflow: hidden;
  border: 1px solid rgba(24,25,37,.10);
  border-radius: 8px;
  background: #fff;
}

.admin-inbox-row {
  display: grid;
  grid-template-columns:
    minmax(220px, 2fr)
    minmax(100px, .7fr)
    minmax(80px, .55fr)
    minmax(90px, .65fr)
    minmax(90px, .65fr)
    minmax(100px, .7fr)
    minmax(100px, .7fr);
  align-items: center;
  min-height: 42px;
  padding: 0 12px;
  column-gap: 14px;
  border-top: 1px solid rgba(24,25,37,.07);
  font-size: 12px;
  line-height: 16px;
}

.admin-inbox-row:first-child {
  border-top: 0;
}

.admin-inbox-row.head {
  min-height: 32px;
  background: #fafafa;
  color: #999;
  font-family: "SFMono-Regular","SF Mono",Menlo,monospace;
  font-size: 9px;
  line-height: 13px;
  font-weight: 500;
  letter-spacing: .06em;
  text-transform: uppercase;
}

.admin-inbox-base-copy {
  min-width: 0;
}

.admin-inbox-base-name {
  overflow: hidden;
  color: #181925;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.admin-inbox-base-meta {
  margin-top: 2px;
  overflow: hidden;
  color: #aaa;
  font-size: 10.5px;
  line-height: 14px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.admin-inbox-number {
  color: #444;
  font-variant-numeric: tabular-nums;
}

.admin-inbox-number.attention {
  color: #181925;
  font-weight: 500;
}

.admin-inbox-last {
  color: #888;
  white-space: nowrap;
}

.admin-inbox-open {
  justify-self: start;
  height: 28px;
  padding: 0 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border: 1px solid rgba(24,25,37,.11);
  border-radius: 6px;
  background: #fff;
  color: #444;
  font: inherit;
  font-size: 11.5px;
  line-height: 16px;
  font-weight: 500;
  cursor: pointer;
  transition: background .15s ease, border-color .15s ease;
}

.admin-inbox-open:hover {
  background: #fafafa;
  border-color: rgba(24,25,37,.18);
}

.admin-inbox-empty {
  padding: 32px 16px;
  color: #999;
  font-size: 12px;
  line-height: 18px;
  text-align: center;
}

.admin-inbox-error {
  margin-top: 10px;
  color: #dc2626;
  font-size: 11.5px;
  line-height: 17px;
}

.admin-inbox-connection {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: #999;
  font-size: 10.5px;
  line-height: 14px;
}

.admin-inbox-connection-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: #d1d5db;
}

.admin-inbox-connection-dot.connected {
  background: #33c758;
}

@media (max-width: 1100px) {
  .admin-inbox-cards {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .admin-inbox-table {
    overflow-x: auto;
  }

  .admin-inbox-row {
    min-width: 980px;
  }
}

@media (max-width: 720px) {
  .admin-inbox-page {
    padding: 12px 16px 32px;
  }

  .admin-inbox-cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
`;


type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

type AdminInboxBaseRow = {
  organisationId: string;
  workspaceId: string;
  companyName: string;
  ownerEmail: string;
  country: string;
  redditConnected: boolean;
  conversations: number;
  unread: number;
  interested: number;
  requests: number;
  lastActivityMs: number;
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

function adminInboxString(value: unknown) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function adminInboxCompanyName(
  workspaceData: Record<string, unknown>,
  organisationData: Record<string, unknown>,
  workspaceId: string,
) {
  return (
    adminInboxString(workspaceData.businessName) ||
    adminInboxString(workspaceData.companyName) ||
    adminInboxString(workspaceData.workspaceName) ||
    adminInboxString(workspaceData.name) ||
    adminInboxString(organisationData.businessName) ||
    adminInboxString(organisationData.companyName) ||
    adminInboxString(organisationData.name) ||
    workspaceId
  );
}

function adminInboxRelativeTime(value: number) {
  if (!value) return "—";

  const delta =
    Date.now() - value;

  if (delta < 60_000) {
    return "now";
  }

  const minutes =
    Math.max(
      1,
      Math.floor(delta / 60_000),
    );

  if (minutes < 60) {
    return `${minutes}m`;
  }

  const hours =
    Math.floor(minutes / 60);

  if (hours < 24) {
    return `${hours}h`;
  }

  const days =
    Math.floor(hours / 24);

  return `${days}d`;
}

function buildAdminInboxStats(
  docs: Array<{
    id: string;
    data: () => Record<string, unknown>;
  }>,
) {
  const conversationsByPerson =
    new Map<
      string,
      {
        unread: boolean;
        interested: boolean;
        requests: boolean;
        lastActivityMs: number;
      }
    >();

  docs.forEach((chatDocument) => {
    const conversation =
      normalizeConversation(
        chatDocument.id,
        chatDocument.data(),
      );

    const normalizedUsername =
      normalizeRedditUsername(
        conversation.username,
      ).toLowerCase();

    const key =
      normalizedUsername ||
      conversation.zernioConversationId ||
      chatDocument.id;

    const previous =
      conversationsByPerson.get(key);

    conversationsByPerson.set(
      key,
      {
        unread:
          Boolean(
            previous?.unread,
          ) ||
          Boolean(
            conversation.unread,
          ),
        interested:
          Boolean(
            previous?.interested,
          ) ||
          conversation.tab ===
            "interested",
        requests:
          Boolean(
            previous?.requests,
          ) ||
          conversation.tab ===
            "requests",
        lastActivityMs:
          Math.max(
            previous?.lastActivityMs ||
              0,
            conversation.updatedAtMs ||
              0,
          ),
      },
    );
  });

  const values =
    Array.from(
      conversationsByPerson.values(),
    );

  return {
    conversations:
      values.length,
    unread:
      values.filter(
        (item) => item.unread,
      ).length,
    interested:
      values.filter(
        (item) => item.interested,
      ).length,
    requests:
      values.filter(
        (item) => item.requests,
      ).length,
    lastActivityMs:
      values.reduce(
        (latest, item) =>
          Math.max(
            latest,
            item.lastActivityMs,
          ),
        0,
      ),
  };
}

function AdminInboxOverview() {
  const router =
    useRouter();

  const {
    user,
    loading: workspaceLoading,
    isInternalAdmin,
    enterCustomerBase,
  } = useWorkspace();

  const [
    rows,
    setRows,
  ] =
    useState<
      AdminInboxBaseRow[]
    >([]);

  const [
    loading,
    setLoading,
  ] =
    useState(true);

  const [
    error,
    setError,
  ] =
    useState("");

  const [
    query,
    setQuery,
  ] =
    useState("");

  useEffect(() => {
    let cancelled =
      false;

    const unsubscribers:
      Array<() => void> = [];

    if (workspaceLoading) {
      setLoading(true);

      return () => {
        cancelled = true;
      };
    }

    if (
      !user ||
      !isInternalAdmin
    ) {
      setRows([]);
      setLoading(false);
      setError(
        "Internal admin access is required.",
      );

      return () => {
        cancelled = true;
      };
    }

    const loadBases =
      async () => {
        setLoading(true);
        setError("");

        try {
          const organisationsSnapshot =
            await getDocs(
              collection(
                db,
                "Organisation",
              ),
            );

          const nextRows:
            AdminInboxBaseRow[] = [];

          for (
            const organisationDocument
            of organisationsSnapshot.docs
          ) {
            const organisationData =
              organisationDocument.data() as Record<
                string,
                unknown
              >;

            const workspacesSnapshot =
              await getDocs(
                collection(
                  organisationDocument.ref,
                  "WorkSpace",
                ),
              );

            for (
              const workspaceDocument
              of workspacesSnapshot.docs
            ) {
              const workspaceData =
                workspaceDocument.data() as Record<
                  string,
                  unknown
                >;

              const organisationId =
                organisationDocument.id;

              const workspaceId =
                workspaceDocument.id;

              const companyName =
                adminInboxCompanyName(
                  workspaceData,
                  organisationData,
                  workspaceId,
                );

              nextRows.push({
                organisationId,
                workspaceId,
                companyName,
                ownerEmail:
                  adminInboxString(
                    workspaceData.ownerEmail,
                  ) ||
                  adminInboxString(
                    workspaceData.pendingOwnerEmail,
                  ) ||
                  adminInboxString(
                    organisationData.ownerEmail,
                  ) ||
                  adminInboxString(
                    organisationData.pendingOwnerEmail,
                  ),
                country:
                  adminInboxString(
                    workspaceData.country,
                  ) ||
                  adminInboxString(
                    organisationData.country,
                  ),
                redditConnected:
                  workspaceData.redditConnected ===
                  true,
                conversations: 0,
                unread: 0,
                interested: 0,
                requests: 0,
                lastActivityMs: 0,
              });
            }
          }

          nextRows.sort(
            (
              first,
              second,
            ) =>
              first.companyName.localeCompare(
                second.companyName,
              ),
          );

          if (cancelled) {
            return;
          }

          setRows(nextRows);
          setLoading(false);

          nextRows.forEach(
            (base) => {
              const chatsRef =
                collection(
                  db,
                  "Organisation",
                  base.organisationId,
                  "WorkSpace",
                  base.workspaceId,
                  "redditChats",
                );

              const unsubscribe =
                onSnapshot(
                  chatsRef,
                  (snapshot) => {
                    if (cancelled) {
                      return;
                    }

                    const stats =
                      buildAdminInboxStats(
                        snapshot.docs.map(
                          (document) => ({
                            id:
                              document.id,
                            data: () =>
                              document.data() as Record<
                                string,
                                unknown
                              >,
                          }),
                        ),
                      );

                    setRows(
                      (current) =>
                        current.map(
                          (row) =>
                            row.organisationId ===
                              base.organisationId &&
                            row.workspaceId ===
                              base.workspaceId
                              ? {
                                  ...row,
                                  ...stats,
                                }
                              : row,
                        ),
                    );
                  },
                  (listenerError) => {
                    console.error(
                      "[Bantico Admin Inbox] Could not listen to base inbox:",
                      {
                        organisationId:
                          base.organisationId,
                        workspaceId:
                          base.workspaceId,
                        error:
                          listenerError,
                      },
                    );
                  },
                );

              unsubscribers.push(
                unsubscribe,
              );
            },
          );
        } catch (loadError) {
          console.error(
            "[Bantico Admin Inbox] Could not load customer bases:",
            loadError,
          );

          if (!cancelled) {
            setRows([]);
            setLoading(false);
            setError(
              loadError instanceof
                Error
                ? loadError.message
                : "Could not load customer inboxes.",
            );
          }
        }
      };

    void loadBases();

    return () => {
      cancelled = true;

      unsubscribers.forEach(
        (unsubscribe) =>
          unsubscribe(),
      );
    };
  }, [
    user?.uid,
    workspaceLoading,
    isInternalAdmin,
  ]);

  const visibleRows =
    useMemo(() => {
      const normalized =
        query
          .trim()
          .toLowerCase();

      if (!normalized) {
        return rows;
      }

      return rows.filter(
        (row) =>
          row.companyName
            .toLowerCase()
            .includes(
              normalized,
            ) ||
          row.ownerEmail
            .toLowerCase()
            .includes(
              normalized,
            ) ||
          row.country
            .toLowerCase()
            .includes(
              normalized,
            ),
      );
    }, [
      query,
      rows,
    ]);

  const stats =
    useMemo(
      () => ({
        bases:
          rows.length,
        basesWithConversations:
          rows.filter(
            (row) =>
              row.conversations > 0,
          ).length,
        conversations:
          rows.reduce(
            (
              total,
              row,
            ) =>
              total +
              row.conversations,
            0,
          ),
        unread:
          rows.reduce(
            (
              total,
              row,
            ) =>
              total +
              row.unread,
            0,
          ),
        interested:
          rows.reduce(
            (
              total,
              row,
            ) =>
              total +
              row.interested,
            0,
          ),
        requests:
          rows.reduce(
            (
              total,
              row,
            ) =>
              total +
              row.requests,
            0,
          ),
      }),
      [rows],
    );

  const openBaseInbox =
    (
      base:
        AdminInboxBaseRow,
    ) => {
      setError("");

      const entered =
        enterCustomerBase({
          organisationId:
            base.organisationId,
          workspaceId:
            base.workspaceId,
          companyName:
            base.companyName,
        });

      if (!entered) {
        setError(
          `Could not open ${base.companyName}.`,
        );
        return;
      }

      router.push(
        "/inbox/chats",
      );
    };

  return (
    <>
      <style
        dangerouslySetInnerHTML={{
          __html:
            adminInboxCss,
        }}
      />

      <main className="admin-inbox-page">
        <header className="admin-inbox-header">
          <div>
            <h1 className="admin-inbox-title">
              Inbox
            </h1>

            <p className="admin-inbox-subtitle">
              Monitor Reddit conversations across all customer bases.
            </p>
          </div>
        </header>

        <div className="admin-inbox-inline-stats">
          <span>
            <strong>
              {
                stats.basesWithConversations
              }
            </strong>
            active inboxes
          </span>

          <span>
            <strong>
              {
                stats.conversations
              }
            </strong>
            conversations
          </span>

          <span>
            <strong>
              {stats.unread}
            </strong>
            unread
          </span>

          <span>
            <strong>
              {
                stats.interested
              }
            </strong>
            interested
          </span>
        </div>

        <section className="admin-inbox-cards">
          <AdminInboxStatCard
            label="Customer bases"
            value={
              stats.bases
            }
          />

          <AdminInboxStatCard
            label="Conversations"
            value={
              stats.conversations
            }
          />

          <AdminInboxStatCard
            label="Unread"
            value={
              stats.unread
            }
          />

          <AdminInboxStatCard
            label="Interested"
            value={
              stats.interested
            }
          />

          <AdminInboxStatCard
            label="Requests"
            value={
              stats.requests
            }
          />
        </section>

        <section className="admin-inbox-section">
          <div className="admin-inbox-section-head">
            <div>
              <h2 className="admin-inbox-section-title">
                All inboxes
              </h2>

              <p className="admin-inbox-section-subtitle">
                Reddit conversations grouped by customer base.
              </p>
            </div>

            <span className="admin-inbox-count">
              {
                visibleRows.length
              }{" "}
              {visibleRows.length ===
              1
                ? "base"
                : "bases"}
            </span>
          </div>

          <div className="admin-inbox-toolbar">
            <label className="admin-inbox-search-wrap">
              <svg
                className="admin-inbox-search-icon"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <circle
                  cx="7"
                  cy="7"
                  r="4.5"
                  stroke="currentColor"
                  strokeWidth="1.3"
                />
                <path
                  d="M10.5 10.5L14 14"
                  stroke="currentColor"
                  strokeWidth="1.3"
                  strokeLinecap="round"
                />
              </svg>

              <input
                className="admin-inbox-search"
                value={query}
                onChange={
                  (event) =>
                    setQuery(
                      event.target.value,
                    )
                }
                placeholder="Search customer base"
                aria-label="Search customer base"
              />
            </label>
          </div>

          {error ? (
            <div className="admin-inbox-error">
              {error}
            </div>
          ) : null}

          <div className="admin-inbox-table">
            <div className="admin-inbox-row head">
              <span>Base</span>
              <span>Conversations</span>
              <span>Unread</span>
              <span>Interested</span>
              <span>Requests</span>
              <span>Last active</span>
              <span>Inbox</span>
            </div>

            {loading ? (
              <div className="admin-inbox-empty">
                Loading customer inboxes…
              </div>
            ) : visibleRows.length ===
              0 ? (
              <div className="admin-inbox-empty">
                {rows.length === 0
                  ? "No customer bases found."
                  : "No customer bases match this search."}
              </div>
            ) : (
              visibleRows.map(
                (base) => (
                  <div
                    className="admin-inbox-row"
                    key={`${base.organisationId}:${base.workspaceId}`}
                  >
                    <div className="admin-inbox-base-copy">
                      <div className="admin-inbox-base-name">
                        {
                          base.companyName
                        }
                      </div>

                      <div className="admin-inbox-base-meta">
                        <span className="admin-inbox-connection">
                          <span
                            className={`admin-inbox-connection-dot ${
                              base.redditConnected
                                ? "connected"
                                : ""
                            }`}
                          />
                          {base.redditConnected
                            ? "Reddit connected"
                            : "Reddit not connected"}
                        </span>

                        {base.ownerEmail
                          ? ` · ${base.ownerEmail}`
                          : ""}
                      </div>
                    </div>

                    <span className="admin-inbox-number">
                      {
                        base.conversations
                      }
                    </span>

                    <span
                      className={`admin-inbox-number ${
                        base.unread > 0
                          ? "attention"
                          : ""
                      }`}
                    >
                      {base.unread}
                    </span>

                    <span className="admin-inbox-number">
                      {
                        base.interested
                      }
                    </span>

                    <span className="admin-inbox-number">
                      {
                        base.requests
                      }
                    </span>

                    <span className="admin-inbox-last">
                      {
                        adminInboxRelativeTime(
                          base.lastActivityMs,
                        )
                      }
                    </span>

                    <button
                      type="button"
                      className="admin-inbox-open"
                      onClick={() =>
                        openBaseInbox(
                          base,
                        )
                      }
                    >
                      Open inbox

                      <svg
                        width="12"
                        height="12"
                        viewBox="0 0 12 12"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M4.5 2.5L8 6L4.5 9.5"
                          stroke="currentColor"
                          strokeWidth="1.3"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </button>
                  </div>
                ),
              )
            )}
          </div>
        </section>
      </main>
    </>
  );
}

function AdminInboxStatCard({
  label,
  value,
}: {
  label: string;
  value: number;
}) {
  return (
    <div className="admin-inbox-card">
      <span className="admin-inbox-card-label">
        {label}
      </span>

      <span className="admin-inbox-card-value">
        {value}
      </span>
    </div>
  );
}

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
    useState<InboxPlatform>("reddit");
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
  const [sendingMessage, setSendingMessage] = useState(false);
  const [sendError, setSendError] = useState("");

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
    setSelectedId("");
    setDraft("");
    setEmojiOpen(false);
    setSendError("");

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
        console.error(
          "[Bantico Inbox] LinkedIn sync failed:",
          error
        );

        setLinkedinError((current) =>
          current ||
          (
            error instanceof Error
              ? error.message
              : "LinkedIn inbox could not be synced."
          )
        );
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

  const platformConversations = useMemo(
    () =>
      platform === "reddit"
        ? conversations
        : linkedinConversations,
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
      : linkedinLoading;

  const activeInboxError =
    platform === "reddit"
      ? inboxError
      : linkedinError;

  useEffect(() => {
    setSelectedId((current) => {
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
  }, [platform, platformConversations]);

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

  const handleSendMessage = async () => {
    const message = draft.trim();

    if (
      !message ||
      sendingMessage ||
      !workspaceContext ||
      !selected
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

    const optimisticLinkedInMessageId =
      platform === "linkedin"
        ? `optimistic-${Date.now()}-${Math.random()
            .toString(36)
            .slice(2, 8)}`
        : "";

    if (
      platform === "linkedin" &&
      optimisticLinkedInMessageId
    ) {
      const now = Date.now();

      setOptimisticLinkedinMessagesByConversation(
        (current) => ({
          ...current,
          [selected.id]: [
            ...(current[selected.id] || []),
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

      // Clear immediately so the composer feels instant.
      setDraft("");
      setEmojiOpen(false);
    }

    try {
      if (platform === "linkedin") {
        const conversationId =
          cleanId(selected.id);

        if (!conversationId) {
          throw new Error(
            "This LinkedIn conversation is missing its Bantico conversation ID. Refresh the inbox and try again."
          );
        }

        await sendLinkedInMessageThroughUnipile(
          workspaceContext,
          conversationId,
          message
        );
      } else {
        const conversationId =
          cleanId(
            selected.zernioConversationId
          );

        if (!conversationId) {
          throw new Error(
            "This Reddit conversation is missing its Zernio conversation ID. Refresh the inbox and try again."
          );
        }

        await sendRedditMessageThroughZernio(
          user,
          workspaceContext,
          conversationId,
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
        optimisticLinkedInMessageId
      ) {
        setOptimisticLinkedinMessagesByConversation(
          (current) => {
            const remaining = (
              current[selected.id] || []
            ).filter(
              (item) =>
                item.id !==
                optimisticLinkedInMessageId
            );

            const next = {
              ...current,
            };

            if (remaining.length > 0) {
              next[selected.id] =
                remaining;
            } else {
              delete next[selected.id];
            }

            return next;
          }
        );

        // Put the failed message back so it can be retried.
        setDraft(message);
      }

      console.error(
        `[Bantico Inbox] ${platform === "linkedin" ? "LinkedIn" : "Reddit"} message send failed:`,
        error
      );

      setSendError(
        error instanceof Error
          ? error.message
          : `Could not send the ${platform === "linkedin" ? "LinkedIn" : "Reddit"} message.`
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
              {platform === "reddit" ? "Reddit Inbox" : "LinkedIn Inbox"}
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
              ) : visibleConversations.length === 0 ? (
                <div
                  style={{
                    padding: "18px 12px",
                    color: "var(--fg-2)",
                    fontSize: 12,
                  }}
                >
                  {platform === "linkedin"
                    ? "No LinkedIn conversations yet."
                    : "No Reddit conversations yet."}
                </div>
              ) : null}

              {visibleConversations.map((conversation) => (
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
                      <IntentBadge value={conversation.intent} />
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </aside>

          <section className="chat-panel">
            {activeInboxLoading ? (
              <InboxChatSkeleton />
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
                          ? selected.headline ||
                            selected.username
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
                    <button
                      className="icon-button"
                      type="button"
                      aria-label="More"
                    >
                      <MoreIcon />
                    </button>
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
                        ? `${selected.headline || selected.username} · LinkedIn`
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
                    {platform === "linkedin" ? "LinkedIn inbox" : "Your messages"}
                  </div>
                  <div className="empty-chat-copy">
                    {platform === "linkedin"
                      ? "LinkedIn conversations from your connected account will appear here."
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
  const {
    isInternalAdmin,
    isAdminCustomerMode,
  } = useWorkspace();

  if (
    isInternalAdmin &&
    !isAdminCustomerMode
  ) {
    return (
      <AdminInboxOverview />
    );
  }

  return <CustomerInboxPage />;
}
