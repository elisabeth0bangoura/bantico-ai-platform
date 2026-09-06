"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  where,
} from "firebase/firestore";

import { auth, db } from "@/lib/firebaseClient";

type InboxTab = "primary" | "interested" | "requests";

const SYNC_REDDIT_CHATS_URL =
  "https://syncredditchatsfromzernio-d75swaux4a-ew.a.run.app";

/*
 * Firestore itself is realtime. The only latency is pulling fresh Reddit
 * replies from Zernio into Firestore. While Inbox is visible, refresh that
 * upstream source every 5 seconds. syncInFlight below prevents overlapping
 * requests if one sync takes longer than the interval.
 */
const INBOX_SYNC_INTERVAL_MS = 5_000;

type Conversation = {
  id: string;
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
  height: 100dvh;
  min-height: 0;
  padding: 0;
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
  grid-template-columns: 360px minmax(0, 1fr);
  overflow: hidden;
  border-radius: 0;
  background: var(--background);
  box-shadow: none;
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

.thread-header {
  height: 64px;
  padding: 0 18px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.thread-header-title {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--fg-4);
  font-size: 16px;
  line-height: 20px;
  font-weight: 500;
}

.thread-header-title span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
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

.inbox-tabs {
  height: 44px;
  padding: 0 12px;
  display: flex;
  align-items: stretch;
  border-bottom: 1px solid var(--bg-a2);
}

.inbox-tab {
  position: relative;
  flex: 1;
  padding: 0 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  color: var(--fg-2);
  font-size: 13px;
  line-height: 18px;
  font-weight: 500;
  cursor: pointer;
}

.inbox-tab:hover {
  color: var(--fg-4);
}

.inbox-tab.active {
  color: var(--fg-4);
}

.inbox-tab.active::after {
  content: "";
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: -1px;
  height: 2px;
  border-radius: 999px 999px 0 0;
  background: var(--fg-4);
}

.tab-count {
  height: 18px;
  min-width: 18px;
  margin-left: 5px;
  padding: 0 5px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--purple-1);
  color: var(--purple-4);
  font-size: 11px;
  line-height: 14px;
  font-weight: 500;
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

@media (max-width: 820px) {
  .inbox-shell {
    grid-template-columns: 320px minmax(0, 1fr);
  }
}

@media (max-width: 680px) {
  .inbox-shell {
    display: block;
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

function readStoredWorkspaceContext(): BanticoWorkspaceContext {
  if (typeof window === "undefined") {
    return {
      organisationId: "",
      workspaceId: "",
    };
  }

  return {
    organisationId:
      cleanId(
        window.localStorage.getItem("bantico:organisationId") ||
        window.localStorage.getItem("organisationId") ||
        window.localStorage.getItem("organizationId") ||
        ""
      ),
    workspaceId:
      cleanId(
        window.localStorage.getItem("bantico:selectedWorkspaceId") ||
        window.localStorage.getItem("bantico:workspaceId") ||
        window.localStorage.getItem("workspaceId") ||
        ""
      ),
  };
}

function persistWorkspaceContext(
  context: BanticoWorkspaceContext
) {
  if (typeof window === "undefined") return;

  window.localStorage.setItem(
    "bantico:organisationId",
    context.organisationId
  );
  window.localStorage.setItem(
    "bantico:selectedWorkspaceId",
    context.workspaceId
  );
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

async function resolveWorkspaceContext(
  user: User
): Promise<BanticoWorkspaceContext> {
  const stored =
    readStoredWorkspaceContext();

  if (
    stored.organisationId &&
    stored.workspaceId
  ) {
    const workspaceSnapshot =
      await getDoc(
        doc(
          db,
          "Organisation",
          stored.organisationId,
          "WorkSpace",
          stored.workspaceId
        )
      );

    if (workspaceSnapshot.exists()) {
      persistWorkspaceContext(stored);
      return stored;
    }
  }

  const ownedOrganisations =
    await getDocs(
      query(
        collection(db, "Organisation"),
        where("ownerUid", "==", user.uid),
        limit(5)
      )
    );

  const selectedWorkspaceHint =
    typeof window !== "undefined"
      ? cleanId(
          window.localStorage.getItem("bantico:selectedWorkspaceId") ||
          window.localStorage.getItem("workspaceId") ||
          ""
        )
      : "";

  for (
    const organisationDocument
    of ownedOrganisations.docs
  ) {
    const organisationId =
      organisationDocument.id;

    const organisationData =
      organisationDocument.data() as Record<string, unknown>;

    const currentWorkspaceId =
      cleanId(
        organisationData.currentWorkspaceId
      );

    for (
      const workspaceId
      of Array.from(
        new Set(
          [
            selectedWorkspaceHint,
            currentWorkspaceId,
          ].filter(Boolean)
        )
      )
    ) {
      const workspaceSnapshot =
        await getDoc(
          doc(
            db,
            "Organisation",
            organisationId,
            "WorkSpace",
            workspaceId
          )
        );

      if (workspaceSnapshot.exists()) {
        const context = {
          organisationId,
          workspaceId,
        };

        persistWorkspaceContext(context);
        return context;
      }
    }

    const workspaces =
      await getDocs(
        query(
          collection(
            db,
            "Organisation",
            organisationId,
            "WorkSpace"
          ),
          where("ownerUid", "==", user.uid),
          limit(5)
        )
      );

    if (!workspaces.empty) {
      const context = {
        organisationId,
        workspaceId:
          workspaces.docs[0].id,
      };

      persistWorkspaceContext(context);
      return context;
    }
  }

  const organisations =
    await getDocs(
      query(
        collection(db, "Organisation"),
        limit(25)
      )
    );

  for (
    const organisationDocument
    of organisations.docs
  ) {
    const organisationId =
      organisationDocument.id;

    const workspaces =
      await getDocs(
        query(
          collection(
            db,
            "Organisation",
            organisationId,
            "WorkSpace"
          ),
          limit(25)
        )
      );

    for (
      const workspaceDocument
      of workspaces.docs
    ) {
      const memberSnapshot =
        await getDoc(
          doc(
            db,
            "Organisation",
            organisationId,
            "WorkSpace",
            workspaceDocument.id,
            "People",
            user.uid
          )
        );

      if (!memberSnapshot.exists()) {
        continue;
      }

      const memberData =
        memberSnapshot.data() as Record<string, unknown>;

      const status =
        cleanText(memberData.status)
          .toLowerCase();

      if (
        memberData.active === false ||
        status === "disabled" ||
        status === "inactive" ||
        status === "removed"
      ) {
        continue;
      }

      const context = {
        organisationId,
        workspaceId:
          workspaceDocument.id,
      };

      persistWorkspaceContext(context);
      return context;
    }
  }

  throw new Error(
    "Your Bantico Organisation / WorkSpace could not be found."
  );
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

export default function BanticoInboxPage() {
  const [tab, setTab] = useState<InboxTab>("primary");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [draft, setDraft] = useState("");
  const [emojiOpen, setEmojiOpen] = useState(false);

  const messageAreaRef =
    useRef<HTMLDivElement | null>(null);

  const [workspaceContext, setWorkspaceContext] =
    useState<BanticoWorkspaceContext | null>(null);
  const [conversations, setConversations] =
    useState<Conversation[]>([]);
  const [messagesByConversation, setMessagesByConversation] =
    useState<Record<string, Message[]>>({});
  const [inboxLoading, setInboxLoading] = useState(true);
  const [inboxError, setInboxError] = useState("");
  const [sendingMessage, setSendingMessage] = useState(false);
  const [sendError, setSendError] = useState("");

  const emojis = [
    "😀", "😃", "😄", "😁", "😅", "😂", "🙂", "😊",
    "😍", "🥰", "😎", "🤝", "👍", "🙏", "🔥", "🚀",
    "💯", "✨", "🎉", "👀", "💬", "❤️", "✅", "🙌",
  ];

  useEffect(() => {
    let cancelled = false;

    const unsubscribeAuth =
      onAuthStateChanged(
        auth,
        (user) => {
          if (!user) {
            setWorkspaceContext(null);
            setConversations([]);
            setMessagesByConversation({});
            setSelectedId("");
            setInboxLoading(false);
            setInboxError(
              "Please sign in to load Reddit conversations."
            );
            return;
          }

          setInboxLoading(true);
          setInboxError("");

          void resolveWorkspaceContext(user)
            .then((context) => {
              if (cancelled) return;
              setWorkspaceContext(context);
            })
            .catch((error) => {
              if (cancelled) return;

              console.error(
                "Inbox workspace could not be resolved:",
                error
              );

              setWorkspaceContext(null);
              setConversations([]);
              setMessagesByConversation({});
              setSelectedId("");
              setInboxLoading(false);
              setInboxError(
                error instanceof Error
                  ? error.message
                  : "Inbox workspace could not be loaded."
              );
            });
        }
      );

    return () => {
      cancelled = true;
      unsubscribeAuth();
    };
  }, []);

  useEffect(() => {
    if (!workspaceContext) {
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

      const user = auth.currentUser;

      if (!user) {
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
  }, [workspaceContext]);

  useEffect(() => {
    if (!workspaceContext) {
      return;
    }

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
       * within two minutes of each other.
       */
      const seenExact =
        new Set<string>();

      const recentOutgoingByText =
        new Map<string, number>();

      const OUTGOING_DUPLICATE_WINDOW_MS =
        2 * 60 * 1000;

      const deduped =
        merged.filter((message) => {
          const normalizedText =
            message.text
              .trim()
              .replace(/\\s+/g, " ")
              .toLowerCase();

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

          setSelectedId((current) => {
            if (
              current &&
              nextConversations.some(
                (conversation) =>
                  conversation.id === current
              )
            ) {
              return current;
            }

            return (
              nextConversations[0]?.id ??
              ""
            );
          });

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
  }, [workspaceContext]);

  const visibleConversations = useMemo(() => {
    const q = query.trim().toLowerCase();

    return conversations.filter((conversation) => {
      // Primary is the complete Reddit inbox.
      // Interested and Requests are focused filters on top of it.
      const matchesTab =
        tab === "primary"
          ? true
          : conversation.tab === tab;

      const matchesQuery =
        !q ||
        conversation.name.toLowerCase().includes(q) ||
        conversation.preview.toLowerCase().includes(q);

      return matchesTab && matchesQuery;
    });
  }, [conversations, query, tab]);

  const selected =
    conversations.find((conversation) => conversation.id === selectedId) ?? null;

  const messages = selected ? messagesByConversation[selected.id] ?? [] : [];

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

    const conversationId =
      cleanId(selected.zernioConversationId);

    if (!conversationId) {
      setSendError(
        "This Reddit conversation is missing its Zernio conversation ID. Refresh the inbox and try again."
      );
      return;
    }

    const user = auth.currentUser;

    if (!user) {
      setSendError("Please sign in again before sending a message.");
      return;
    }

    setSendingMessage(true);
    setSendError("");

    try {
      await sendRedditMessageThroughZernio(
        user,
        workspaceContext,
        conversationId,
        message
      );

      setDraft("");
      setEmojiOpen(false);
    } catch (error) {
      console.error(
        "[Bantico Inbox] Reddit message send failed:",
        error
      );

      setSendError(
        error instanceof Error
          ? error.message
          : "Could not send the Reddit message."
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
          <aside className="thread-panel">
            <div className="thread-header">
              <button className="thread-header-title" type="button">
                <span>Inbox</span>
                <ChevronDown />
              </button>

              <button
                className="icon-button"
                type="button"
                aria-label="New message"
              >
                <ComposeIcon />
              </button>
            </div>

            <div className="inbox-tabs" role="tablist">
              <button
                className={`inbox-tab ${tab === "primary" ? "active" : ""}`}
                type="button"
                role="tab"
                aria-selected={tab === "primary"}
                onClick={() => setTab("primary")}
              >
                Primary
              </button>

              <button
                className={`inbox-tab ${tab === "interested" ? "active" : ""}`}
                type="button"
                role="tab"
                aria-selected={tab === "interested"}
                onClick={() => setTab("interested")}
              >
                Interested
              </button>

              <button
                className={`inbox-tab ${tab === "requests" ? "active" : ""}`}
                type="button"
                role="tab"
                aria-selected={tab === "requests"}
                onClick={() => setTab("requests")}
              >
                Requests
                {conversations.filter((conversation) => conversation.tab === "requests").length > 0 ? (
                  <span className="tab-count">
                    {
                      conversations.filter(
                        (conversation) =>
                          conversation.tab === "requests"
                      ).length
                    }
                  </span>
                ) : null}
              </button>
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
              {inboxLoading ? (
                <InboxThreadSkeleton />
              ) : inboxError ? (
                <div
                  style={{
                    padding: "18px 12px",
                    color: "var(--red-4)",
                    fontSize: 12,
                    lineHeight: "17px",
                  }}
                >
                  {inboxError}
                </div>
              ) : visibleConversations.length === 0 ? (
                <div
                  style={{
                    padding: "18px 12px",
                    color: "var(--fg-2)",
                    fontSize: 12,
                  }}
                >
                  {tab === "primary"
                    ? "No Reddit conversations yet."
                    : `No ${tab} conversations.`}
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
                    <img
                      className="thread-avatar"
                      src={conversation.avatar}
                      alt=""
                      referrerPolicy="no-referrer"
                    />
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
            {inboxLoading ? (
              <InboxChatSkeleton />
            ) : selected ? (
              <>
                <header className="chat-header">
                  <div className="chat-profile">
                    <img
                      className="chat-avatar"
                      src={selected.avatar}
                      alt=""
                      referrerPolicy="no-referrer"
                    />

                    <div className="chat-profile-copy">
                      <div className="chat-profile-name-row">
                        <span className="chat-profile-name">{selected.name}</span>
                        <IntentBadge value={selected.intent} />
                      </div>
                      <div className="chat-profile-sub">
                        u/{selected.username.replace(/^u\//, "")}
                      </div>
                    </div>
                  </div>

                  <div className="chat-actions">
                    <button
                      className="soft-action"
                      type="button"
                      onClick={() => {
                        const username = selected.username.replace(/^u\//, "");
                        window.open(
                          `https://www.reddit.com/user/${encodeURIComponent(username)}`,
                          "_blank",
                          "noopener,noreferrer"
                        );
                      }}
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
                    <img
                      className="chat-avatar"
                      src={selected.avatar}
                      alt=""
                      referrerPolicy="no-referrer"
                    />

                    <div className="chat-intro-name">{selected.name}</div>

                    <div className="chat-intro-username">
                      u/{selected.username.replace(/^u\//, "")} · Reddit
                    </div>

                    <button
                      className="chat-intro-action"
                      type="button"
                      onClick={() => {
                        const username = selected.username.replace(/^u\//, "");
                        window.open(
                          `https://www.reddit.com/user/${encodeURIComponent(username)}`,
                          "_blank",
                          "noopener,noreferrer"
                        );
                      }}
                    >
                      View lead
                    </button>
                  </div>

                  <div className="message-thread">
                    <div className="conversation-context">
                      Bantico found this prospect through a campaign based on
                      their recent Reddit activity and buying intent.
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
                  <div className="empty-chat-title">Your messages</div>
                  <div className="empty-chat-copy">
                    Select a conversation or start a new message.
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
