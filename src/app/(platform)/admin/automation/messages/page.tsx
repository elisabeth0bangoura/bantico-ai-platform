"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter, useSearchParams } from "next/navigation";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
} from "firebase/firestore";

import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../../WorkspaceContext";
import {
  Braces,
  ChevronDown,
  MessageSquareText,
  MoreHorizontal,
  Plus,
  Search,
  Sparkles,
  UserRound,
  X,
} from "lucide-react";

type MessageType = "outreach" | "conversation";
type MessageContext = "post" | "comment" | "reply" | "follow-up";

type SavedMessage = {
  id: string;
  name: string;
  body: string;
  type: MessageType;
  context: MessageContext;
  updatedAt: number;
};

type AdminMessageBaseRow = {
  id: string;
  organisationId: string;
  workspaceId: string;
  companyName: string;
  country: string;
  flowCount: number;
  messageCount: number;
  outreachCount: number;
  conversationCount: number;
  updatedAt: number;
};

type MessageVariable = {
  label: string;
  token: string;
  description: string;
  kind: "prospect" | "context" | "ai";
};

type SelectionRange = {
  start: number;
  end: number;
};

type SelectionToolbarPosition = {
  left: number;
  top: number;
};




function makeId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `message-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}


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


async function resolveAutomationFlowId(
  context: BanticoWorkspaceContext,
  requestedFlowId: string
) {
  const requestedId = cleanId(requestedFlowId);

  if (requestedId) {
    const requestedFlowRef = doc(
      db,
      "Organisation",
      context.organisationId,
      "WorkSpace",
      context.workspaceId,
      "AutomationFlows",
      requestedId
    );

    const requestedFlowSnapshot =
      await getDoc(requestedFlowRef);

    if (requestedFlowSnapshot.exists()) {
      return requestedId;
    }
  }

  const automationFlowsSnapshot =
    await getDocs(
      query(
        collection(
          db,
          "Organisation",
          context.organisationId,
          "WorkSpace",
          context.workspaceId,
          "AutomationFlows"
        ),
        limit(1)
      )
    );

  if (!automationFlowsSnapshot.empty) {
    return automationFlowsSnapshot.docs[0].id;
  }

  const fallbackFlowId = "default";
  const fallbackFlowRef = doc(
    db,
    "Organisation",
    context.organisationId,
    "WorkSpace",
    context.workspaceId,
    "AutomationFlows",
    fallbackFlowId
  );

  await setDoc(
    fallbackFlowRef,
    {
      id: fallbackFlowId,
      name: "Default automation",
      status: "draft",
      source: "messages",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  return fallbackFlowId;
}


function firestoreTimeToMillis(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (
    value &&
    typeof value === "object" &&
    "toMillis" in value &&
    typeof (value as { toMillis?: unknown }).toMillis === "function"
  ) {
    return (
      value as {
        toMillis: () => number;
      }
    ).toMillis();
  }

  return Date.now();
}

function formatUpdatedAt(value: number) {
  const diff = Date.now() - value;
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (diff < minute) return "just now";
  if (diff < hour) return `${Math.max(1, Math.floor(diff / minute))}m ago`;
  if (diff < day) return `${Math.floor(diff / hour)}h ago`;

  const days = Math.floor(diff / day);
  if (days === 1) return "yesterday";
  if (days < 7) return `${days}d ago`;

  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
  }).format(new Date(value));
}

function typeLabel(type: MessageType) {
  return type === "outreach" ? "New outreach" : "Conversation";
}

function contextLabel(context: MessageContext) {
  switch (context) {
    case "post":
      return "Reddit post";
    case "comment":
      return "Reddit comment";
    case "reply":
      return "Reply";
    case "follow-up":
      return "Follow-up";
  }
}

function normalizeSavedMessage(message: Partial<SavedMessage>): SavedMessage {
  const inferredConversation =
    message.context === "reply" ||
    message.context === "follow-up" ||
    /follow[- ]?up|reply/i.test(message.name ?? "");

  const type: MessageType =
    message.type === "conversation" || inferredConversation
      ? "conversation"
      : "outreach";

  const defaultContext: MessageContext =
    type === "conversation" ? "follow-up" : "post";

  return {
    id: message.id ?? makeId(),
    name: message.name ?? "Untitled message",
    body: message.body ?? "",
    type,
    context: message.context ?? defaultContext,
    updatedAt: message.updatedAt ?? Date.now(),
  };
}

function variablesForContext(context: MessageContext): MessageVariable[] {
  const common: MessageVariable[] = [
    {
      label: "Reddit username",
      token: "{{username}}",
      description: "The prospect's Reddit username",
      kind: "prospect",
    },
    {
      label: "Pain point",
      token: "{{pain_point}}",
      description: "AI extracts the problem they are trying to solve",
      kind: "ai",
    },
    {
      label: "Personalized observation",
      token: "{{personalized_observation}}",
      description: "AI writes a short observation from the Reddit context",
      kind: "ai",
    },
    {
      label: "Your offer",
      token: "{{offer}}",
      description: "The offer configured for this campaign",
      kind: "context",
    },
  ];

  if (context === "post") {
    return [
      ...common,
      {
        label: "Post topic",
        token: "{{post_topic}}",
        description: "AI summarizes what the prospect's post is about",
        kind: "ai",
      },
      {
        label: "Post title",
        token: "{{post_title}}",
        description: "The title of the Reddit post",
        kind: "context",
      },
      {
        label: "Post excerpt",
        token: "{{post_excerpt}}",
        description: "A relevant excerpt from the Reddit post",
        kind: "context",
      },
      {
        label: "Subreddit",
        token: "{{subreddit}}",
        description: "The subreddit where Bantico found the post",
        kind: "context",
      },
    ];
  }

  if (context === "comment") {
    return [
      ...common,
      {
        label: "Comment topic",
        token: "{{comment_topic}}",
        description: "AI summarizes what the prospect's comment is about",
        kind: "ai",
      },
      {
        label: "Comment excerpt",
        token: "{{comment_excerpt}}",
        description: "A relevant excerpt from the prospect's comment",
        kind: "context",
      },
      {
        label: "Thread title",
        token: "{{thread_title}}",
        description: "The title of the post they commented on",
        kind: "context",
      },
      {
        label: "Comment context",
        token: "{{comment_context}}",
        description: "AI summarizes the surrounding thread context",
        kind: "ai",
      },
      {
        label: "Subreddit",
        token: "{{subreddit}}",
        description: "The subreddit where Bantico found the comment",
        kind: "context",
      },
    ];
  }

  return [
    ...common,
    {
      label: "Last prospect message",
      token: "{{last_message}}",
      description: "The prospect's most recent message",
      kind: "context",
    },
    {
      label: "Conversation context",
      token: "{{conversation_context}}",
      description: "AI summarizes the conversation so far",
      kind: "ai",
    },
  ];
}

/**
 * Returns the caret position inside a textarea relative to its content box.
 * A hidden mirror is used so the selection toolbar can sit below the actual
 * highlighted text instead of being pinned to a generic textarea corner.
 */
function getTextareaCaretPosition(
  textarea: HTMLTextAreaElement,
  position: number,
) {
  const style = window.getComputedStyle(textarea);
  const mirror = document.createElement("div");

  const properties = [
    "boxSizing",
    "width",
    "height",
    "overflowX",
    "overflowY",
    "borderTopWidth",
    "borderRightWidth",
    "borderBottomWidth",
    "borderLeftWidth",
    "paddingTop",
    "paddingRight",
    "paddingBottom",
    "paddingLeft",
    "fontStyle",
    "fontVariant",
    "fontWeight",
    "fontStretch",
    "fontSize",
    "fontSizeAdjust",
    "lineHeight",
    "fontFamily",
    "textAlign",
    "textTransform",
    "textIndent",
    "textDecoration",
    "letterSpacing",
    "wordSpacing",
    "tabSize",
  ] as const;

  mirror.style.position = "absolute";
  mirror.style.visibility = "hidden";
  mirror.style.whiteSpace = "pre-wrap";
  mirror.style.wordWrap = "break-word";
  mirror.style.top = "0";
  mirror.style.left = "-9999px";

  for (const property of properties) {
    const value = style[property as keyof CSSStyleDeclaration];
    if (typeof value === "string") {
      (mirror.style as any)[property] = value;
    }
  }

  mirror.textContent = textarea.value.slice(0, position);

  const marker = document.createElement("span");
  marker.textContent = textarea.value.slice(position) || ".";
  mirror.appendChild(marker);
  document.body.appendChild(mirror);

  const left = marker.offsetLeft - textarea.scrollLeft;
  const top = marker.offsetTop - textarea.scrollTop;
  const parsedLineHeight = Number.parseFloat(style.lineHeight);
  const parsedFontSize = Number.parseFloat(style.fontSize);
  const lineHeight = Number.isFinite(parsedLineHeight)
    ? parsedLineHeight
    : parsedFontSize * 1.55;

  document.body.removeChild(mirror);

  return { left, top, lineHeight };
}

const messagesCss = `
:root {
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

  --purple-1: #f7ffd9;
  --purple-2: #eaff9b;
  --purple-3: #D6FE51;
  --purple-4: #D6FE51;

  --shadow-1: 0px 1px 1px #00000014, 0px 0px 0px 1px #0000000d;
  --shadow-2: 0px 1px 3px #00000014, 0px 0px 0px 1px #00000005;
  --shadow-3: 0px 1px 3px #0000000f, 0px 8px 16px #0000000f, 0px 0px 0px 1px #00000005;

  --radius-2xl: 1rem;

  --default-font-family: "OpenRunde", "Open Runde", "Inter", sans-serif;
}

* {
  box-sizing: border-box;
}

.bm-page {
  width: 100%;
  min-height: 100dvh;
  background: var(--background);
  color: var(--fg-3);
  font-family: var(
    --default-font-family,
    ui-sans-serif,
    system-ui,
    sans-serif
  );
  letter-spacing: -0.02em;
  -webkit-font-smoothing: antialiased;
}

.bm-shell {
  width: 100%;
  max-width: 768px;
  margin: 0 auto;
  padding: 54px 20px 80px;
}

.bm-header {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0;
  margin-bottom: 24px;
}

.bm-heading {
  min-width: 0;
}

.bm-title {
  margin: 0;
  color: var(--fg-4);
  font-size: 24px;
  line-height: 1.15;
  font-weight: 500;
  letter-spacing: -0.035em;
}

.bm-subtitle {
  margin: 7px 0 0;
  color: var(--fg-2);
  font-size: 14px;
  line-height: 1.45;
  font-weight: 400;
}

.bm-new-button {
  flex: 0 0 auto;
  height: 32px;
  padding: 0 10px;
  border: 0;
  border-radius: 999px;
  background: var(--background);
  color: var(--fg-4);
  box-shadow: 0px 1px 1px rgba(0,0,0,.08), 0px 0px 0px 1px rgba(0,0,0,.05);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font: inherit;
  font-size: 14px;
  line-height: 1;
  font-weight: 500;
  cursor: pointer;
  transition: all .15s;
}

.bm-new-button:hover {
  box-shadow: 0px 1px 1px rgba(0,0,0,.12), 0px 0px 0px 1px rgba(0,0,0,.10);
}

.bm-new-button:active {
  transform: scale(.99);
}

.bm-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 28px;
}

.bm-search-wrap {
  position: relative;
  width: 100%;
  max-width: 288px;
  height: 32px;
  min-width: 0;
  padding: 0 12px 0 10px;
  border-radius: 8px;
  background: var(--bg-2);
  display: flex;
  align-items: center;
  gap: 8px;
  outline: 2px solid transparent;
  transition: all 0.15s;
}

.bm-search-wrap:focus-within {
  outline-color: var(--purple-4);
  box-shadow: 0 0 0 2px var(--purple-2);
}

.bm-search-wrap svg {
  color: var(--fg-2);
  flex: 0 0 auto;
}

.bm-search {
  width: 100%;
  min-width: 0;
  height: 32px;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--fg-4);
  font: inherit;
  font-size: 14px;
  font-weight: 500;
}

.bm-search::placeholder {
  color: var(--fg-1);
}


.bm-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  column-gap: 20px;
  row-gap: 28px;
}

.bm-card-wrap {
  min-width: 0;
}

.bm-card {
  width: 100%;
  height: 214px;
  border: 0;
  padding: 0;
  border-radius: var(--radius-2xl);
  background: var(--bg-2);
  box-shadow: var(--shadow-1);
  overflow: hidden;
  cursor: pointer;
  position: relative;
  text-align: left;
  transition: box-shadow 150ms ease, transform 150ms ease;
}

.bm-card:hover {
  box-shadow: var(--shadow-3);
}

.bm-card:active {
  transform: scale(0.995);
}

.bm-paper {
  position: absolute;
  left: 50%;
  top: 44px;
  width: calc(100% - 52px);
  min-height: 196px;
  transform: translateX(-50%);
  padding: 20px 19px 38px;
  border-radius: 14px 14px 0 0;
  background: var(--background);
  box-shadow: var(--shadow-2);
  overflow: hidden;
}

.bm-paper-top {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-bottom: 15px;
  color: var(--fg-4);
  font-size: 10px;
  font-weight: 500;
}

.bm-paper-icon {
  width: 18px;
  height: 18px;
  border-radius: 6px;
  background: var(--bg-2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--fg-3);
}

.bm-paper-copy {
  color: var(--fg-3);
  font-size: 9.5px;
  line-height: 1.55;
  white-space: pre-wrap;
  display: -webkit-box;
  -webkit-line-clamp: 7;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.bm-card-meta {
  padding: 10px 6px 0;
}

.bm-card-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.bm-card-title {
  flex: 1;
  min-width: 0;
  color: var(--fg-4);
  font-size: 14px;
  line-height: 1.25;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.bm-card-menu {
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--fg-2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.bm-card-menu:hover {
  background: var(--bg-a1);
  color: var(--fg-4);
}

.bm-card-secondary {
  margin-top: 4px;
  color: var(--fg-2);
  font-size: 12px;
  line-height: 1.2;
}

.bm-empty {
  grid-column: 1 / -1;
  min-height: 300px;
  border-radius: var(--radius-2xl);
  background: var(--background);
  box-shadow: var(--shadow-1);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: var(--fg-2);
  text-align: center;
  padding: 32px;
}

.bm-empty-icon {
  width: 40px;
  height: 36px;
  border-radius: 999px;
  border: 1px solid var(--bg-3);
  color: var(--fg-1);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 12px;
}

.bm-empty-title {
  color: var(--fg-4);
  font-size: 14px;
  font-weight: 500;
}

.bm-empty-copy {
  margin-top: 5px;
  max-width: 340px;
  color: var(--fg-2);
  font-size: 13px;
  line-height: 1.45;
}

/* Editor — Visitors-style dialog */
.bm-backdrop {
  position: fixed;
  inset: 0;
  z-index: 100000;
  background: rgba(24, 25, 37, 0.18);
  backdrop-filter: blur(3px);
  -webkit-backdrop-filter: blur(3px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.bm-editor {
  position: relative;
  width: min(430px, calc(100vw - 24px));
  max-height: min(860px, calc(100dvh - 40px));
  overflow: hidden;
  border-radius: 22px;
  background: var(--background);
  box-shadow: 0 3px 12px rgba(0,0,0,.06), 0 4px 16px rgba(0,0,0,.06), 0 0 0 1px rgba(0,0,0,.05);
  display: flex;
  flex-direction: column;
}

.bm-editor-header {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 24px 24px 0;
  text-align: center;
  flex: 0 0 auto;
  background: var(--background);
}

.bm-editor-heading {
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.bm-editor-icon {
  width: 48px;
  height: 40px;
  border-radius: 999px;
  border: 1px solid #BBE62C;
  color: #BBE62C;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0 auto 2px;
}

.bm-editor-title {
  margin: 0;
  color: var(--fg-4);
  font-size: 20px;
  line-height: 28px;
  font-weight: 500;
  letter-spacing: -0.035em;
}

.bm-editor-caption {
  max-width: 390px;
  margin: 0;
  color: var(--fg-3);
  font-size: 14px;
  line-height: 20px;
  text-wrap: balance;
}

.bm-close {
  position: absolute;
  top: 12px;
  right: 12px;
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 999px;
  background: var(--bg-a1);
  color: var(--fg-2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: all .15s;
}

.bm-close:hover {
  color: var(--fg-4);
  background: var(--bg-a2);
}

.bm-editor-main {
  width: 100%;
  min-height: 0;
  padding: 20px 24px;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 16px;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: none;
}

.bm-editor-main::-webkit-scrollbar {
  display: none;
}

.bm-field {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.bm-field + .bm-field {
  margin-top: 0;
}

.bm-label {
  color: var(--fg-4);
  font-size: 14px;
  line-height: 20px;
  font-weight: 500;
}

.bm-context-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 12px;
}

.bm-context-grid[data-has-context="true"] {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.bm-select-wrap {
  position: relative;
}

.bm-select-button {
  width: 100%;
  height: 44px;
  padding: 0 12px 0 14px;
  border: 0;
  border-radius: 12px;
  background: var(--bg-2);
  color: var(--fg-4);
  box-shadow: inset 0 0 0 1px var(--bg-a1);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font: inherit;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: box-shadow .15s, background .15s;
}

.bm-select-button:hover {
  background: var(--bg-3);
}

.bm-select-button[data-open="true"] {
  background: var(--background);
  box-shadow: inset 0 0 0 1px var(--purple-3), 0 0 0 3px var(--purple-1);
}

.bm-select-value {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
}

.bm-select-value svg {
  flex: 0 0 auto;
  color: var(--fg-2);
}

.bm-select-chevron {
  flex: 0 0 auto;
  color: var(--fg-2);
  transition: transform .15s;
}

.bm-select-button[data-open="true"] .bm-select-chevron {
  transform: rotate(180deg);
}

.bm-select-menu {
  position: absolute;
  z-index: 100010;
  top: calc(100% + 6px);
  left: 0;
  width: 100%;
  padding: 5px;
  border-radius: 12px;
  background: var(--background);
  box-shadow: var(--shadow-3);
}

.bm-select-menu-label {
  padding: 6px 8px 5px;
  color: var(--fg-2);
  font-size: 12px;
  font-weight: 500;
}

.bm-select-option {
  width: 100%;
  min-height: 36px;
  padding: 7px 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--fg-4);
  display: flex;
  align-items: center;
  gap: 9px;
  text-align: left;
  font: inherit;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
}

.bm-select-option:hover {
  background: var(--bg-a1);
}

.bm-select-option svg {
  color: var(--fg-2);
  flex: 0 0 auto;
}

.bm-card-context {
  margin-top: 4px;
  color: var(--fg-2);
  font-size: 12px;
  line-height: 1.25;
}

.bm-input,
.bm-textarea {
  width: 100%;
  border: 0;
  outline: 0;
  border-radius: 12px;
  background: var(--bg-2);
  color: var(--fg-4);
  font: inherit;
  font-size: 14px;
  box-shadow: inset 0 0 0 1px var(--bg-a1);
  transition: box-shadow .15s, background .15s;
}

.bm-input {
  height: 44px;
  padding: 0 14px;
}

.bm-textarea {
  min-height: 310px;
  resize: vertical;
  padding: 14px;
  line-height: 1.55;
}

.bm-input::placeholder,
.bm-textarea::placeholder {
  color: var(--fg-1);
}

.bm-input:focus,
.bm-textarea:focus {
  background: var(--background);
  box-shadow: inset 0 0 0 1px var(--purple-3), 0 0 0 3px var(--purple-1);
}


.bm-message-wrap {
  position: relative;
}

.bm-selection-toolbar {
  position: absolute;
  z-index: 100050;
  transform: translateX(-50%);
  pointer-events: auto;
}

.bm-selection-pill {
  position: relative;
  display: flex;
  width: fit-content;
  height: 34px;
  align-items: center;
  padding: 3px;
  border-radius: 999px;
  background: var(--background);
  color: var(--fg-4);
  box-shadow:
    0 1px 3px rgba(0,0,0,.08),
    0 8px 18px rgba(0,0,0,.08),
    0 0 0 1px rgba(0,0,0,.06);
  animation: bm-selection-pop 160ms cubic-bezier(.23,1,.32,1) both;
}

@keyframes bm-selection-pop {
  from {
    opacity: 0;
    transform: translateY(-3px) scale(.96);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

.bm-selection-action {
  height: 28px;
  padding: 0 10px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--fg-4);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  white-space: nowrap;
  font: inherit;
  font-size: 12.5px;
  line-height: 1;
  font-weight: 500;
  cursor: pointer;
  transition: background .15s, transform .15s;
}

.bm-selection-action:hover {
  background: var(--bg-a1);
}

.bm-selection-action:active {
  transform: scale(.97);
}

.bm-selection-action svg {
  color: var(--fg-2);
  flex: 0 0 auto;
}


.bm-variable-menu {
  position: fixed;
  z-index: 100200;
  width: min(320px, calc(100vw - 32px));
  max-height: 260px;
  overflow: auto;
  scrollbar-width: none;
  padding: 5px;
  border-radius: 12px;
  background: var(--background);
  box-shadow:
    0 12px 32px rgba(0,0,0,.14),
    0 2px 8px rgba(0,0,0,.08),
    0 0 0 1px rgba(0,0,0,.05);
}

.bm-variable-menu::-webkit-scrollbar {
  display: none;
}

.bm-variable-menu-label {
  padding: 7px 8px 6px;
  color: var(--fg-2);
  font-size: 12px;
  font-weight: 500;
}

.bm-variable-option {
  width: 100%;
  min-height: 52px;
  padding: 7px 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--fg-4);
  display: flex;
  align-items: flex-start;
  gap: 8px;
  text-align: left;
  font: inherit;
  cursor: pointer;
}

.bm-variable-option:hover {
  background: var(--bg-a1);
}

.bm-variable-option-icon {
  width: 18px;
  height: 20px;
  flex: 0 0 18px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--fg-2);
}

.bm-variable-option-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.bm-variable-option-title {
  width: 100%;
  display: block;
  color: var(--fg-4);
  font-size: 13px;
  line-height: 18px;
  font-weight: 500;
}

.bm-variable-option-title > span:first-child {
  display: block;
  min-width: 0;
  white-space: nowrap;
}

.bm-variable-token {
  display: block;
  margin-top: 2px;
  color: var(--fg-2);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10px;
  line-height: 14px;
  font-weight: 400;
  white-space: nowrap;
}

.bm-variable-description {
  margin-top: 2px;
  color: var(--fg-2);
  font-size: 11px;
  line-height: 15px;
  font-weight: 400;
}


.bm-editor-note {
  padding: 12px 14px;
  border-radius: 12px;
  background: var(--bg-a1);
  color: var(--fg-2);
  font-size: 12px;
  line-height: 1.5;
}

.bm-editor-footer {
  width: 100%;
  padding: 12px 24px 24px;
  flex: 0 0 auto;
  background: var(--background);
}

.bm-button-secondary {
  display: none;
}

.bm-button-primary {
  width: 100%;
  height: 44px;
  padding: 0 20px;
  border: 1px solid #D6FE51;
  border-radius: 999px;
  background: #D6FE51;
  color: #000;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font: inherit;
  font-size: 14px;
  line-height: 1;
  font-weight: 500;
  cursor: pointer;
  transition: opacity .15s, transform .15s;
}

.bm-button-primary:disabled {
  cursor: not-allowed;
  background: var(--purple-2);
  border-color: #D6FE51;
  color: #000;
  opacity: 1;
}

.bm-button-primary:not(:disabled):hover {
  opacity: .9;
}

.bm-button-primary:not(:disabled):active {
  transform: scale(.99);
}

@media (max-width: 720px) {
  .bm-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 520px) {
  .bm-shell {
    padding: 28px 16px 56px;
  }

  .bm-header {
    align-items: flex-start;
  }

  .bm-toolbar {
    align-items: center;
    gap: 10px;
  }

  .bm-search-wrap {
    max-width: none;
    flex: 1;
  }

  .bm-grid {
    grid-template-columns: 1fr;
  }

  .bm-context-grid {
    grid-template-columns: 1fr;
  }

}
`;

const adminMessagesCss = `
.admin-messages-page {
  width: 100%;
  min-height: 100dvh;
  padding: 58px 28px 96px;
  background: #fff;
  color: #181925;
  font-family: "OpenRunde","Open Runde","Inter",ui-sans-serif,system-ui,sans-serif;
  letter-spacing: -.02em;
}

.admin-messages-title {
  margin: 0;
  color: #181925;
  font-size: 30px;
  line-height: 38px;
  font-weight: 500;
  letter-spacing: -.04em;
}

.admin-messages-subtitle {
  margin: 4px 0 0;
  color: #999;
  font-size: 14px;
  line-height: 20px;
}

.admin-messages-inline-stats {
  margin-top: 44px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 26px;
  color: #666;
  font-size: 14px;
  line-height: 20px;
}

.admin-messages-inline-stats strong {
  color: #181925;
  font-weight: 500;
}

.admin-messages-cards {
  margin-top: 22px;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.admin-messages-card {
  min-height: 100px;
  padding: 14px;
  border: 1px solid rgba(24,25,37,.10);
  border-radius: 8px;
  background: #fff;
}

.admin-messages-card-label {
  color: #999;
  font-family: SF Mono, Menlo, "OpenRunde", "Open Runde", monospace;
  font-size: 9px;
  line-height: 14px;
  font-weight: 600;
  letter-spacing: .07em;
  text-transform: uppercase;
}

.admin-messages-card-value {
  margin-top: 18px;
  color: #181925;
  font-size: 20px;
  line-height: 26px;
  font-weight: 500;
}

.admin-messages-section {
  margin-top: 38px;
}

.admin-messages-section-heading {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
}

.admin-messages-section-title {
  margin: 0;
  color: #181925;
  font-size: 15px;
  line-height: 22px;
  font-weight: 500;
}

.admin-messages-section-copy {
  margin: 2px 0 0;
  color: #999;
  font-size: 12px;
  line-height: 18px;
}

.admin-messages-count {
  color: #999;
  font-size: 11px;
  line-height: 16px;
}

.admin-messages-toolbar {
  margin-top: 16px;
}

.admin-messages-search-wrap {
  position: relative;
  width: 230px;
}

.admin-messages-search-icon {
  position: absolute;
  left: 9px;
  top: 50%;
  transform: translateY(-50%);
  color: #aaa;
  pointer-events: none;
}

.admin-messages-search {
  width: 100%;
  height: 32px;
  padding: 0 10px 0 30px;
  border: 1px solid rgba(24,25,37,.10);
  border-radius: 7px;
  outline: none;
  background: #fff;
  color: #181925;
  font-size: 12px;
}

.admin-messages-search::placeholder {
  color: #b3b3b3;
}

.admin-messages-search:focus {
  border-color: rgba(24,25,37,.22);
}

.admin-messages-table {
  margin-top: 16px;
  width: 100%;
  overflow: hidden;
  border: 1px solid rgba(24,25,37,.10);
  border-radius: 8px;
  background: #fff;
}

.admin-messages-head,
.admin-messages-row {
  display: grid;
  grid-template-columns:
    minmax(220px, 2fr)
    100px
    110px
    110px
    120px
    120px
    110px;
  align-items: center;
  gap: 16px;
  min-width: 940px;
  padding: 0 12px;
}

.admin-messages-head {
  min-height: 32px;
  background: #fafafa;
  color: #999;
  font-family: SF Mono, Menlo, "OpenRunde", "Open Runde", monospace;
  font-size: 9px;
  line-height: 13px;
  font-weight: 600;
  letter-spacing: .06em;
  text-transform: uppercase;
}

.admin-messages-row {
  min-height: 48px;
  border-top: 1px solid rgba(24,25,37,.07);
  color: #555;
  font-size: 12px;
  line-height: 16px;
}

.admin-messages-base {
  min-width: 0;
}

.admin-messages-base-name {
  overflow: hidden;
  color: #181925;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.admin-messages-base-meta {
  margin-top: 2px;
  overflow: hidden;
  color: #aaa;
  font-size: 10.5px;
  line-height: 14px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.admin-messages-open {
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

.admin-messages-open:hover {
  background: #fafafa;
  border-color: rgba(24,25,37,.18);
}

.admin-messages-empty,
.admin-messages-error {
  padding: 34px 16px;
  color: #999;
  font-size: 12px;
  line-height: 18px;
  text-align: center;
}

.admin-messages-error {
  color: #c84a4a;
}

@media (max-width: 1050px) {
  .admin-messages-cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .admin-messages-table {
    overflow-x: auto;
  }
}

@media (max-width: 640px) {
  .admin-messages-page {
    padding-left: 18px;
    padding-right: 18px;
  }

  .admin-messages-cards {
    grid-template-columns: 1fr;
  }

  .admin-messages-search-wrap {
    width: 100%;
  }
}
`;

function adminMessagesCompanyName(
  workspaceData: Record<string, unknown>,
  organisationData: Record<string, unknown>,
  workspaceId: string,
) {
  return (
    String(
      workspaceData.companyName ??
        workspaceData.businessName ??
        workspaceData.workspaceName ??
        workspaceData.name ??
        organisationData.companyName ??
        organisationData.businessName ??
        organisationData.name ??
        workspaceId,
    ).trim() || workspaceId
  );
}

function adminMessageMillis(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (value && typeof value === "object") {
    const timestamp = value as {
      toMillis?: () => number;
      toDate?: () => Date;
      seconds?: number;
    };

    if (typeof timestamp.toMillis === "function") {
      return timestamp.toMillis();
    }

    if (typeof timestamp.toDate === "function") {
      return timestamp.toDate().getTime();
    }

    if (typeof timestamp.seconds === "number") {
      return timestamp.seconds * 1000;
    }
  }

  return 0;
}

function AdminMessagesOverview() {
  const router = useRouter();

  const {
    user,
    loading: workspaceLoading,
    isInternalAdmin,
    enterCustomerBase,
  } = useWorkspace();

  const [rows, setRows] =
    useState<AdminMessageBaseRow[]>([]);
  const [loading, setLoading] =
    useState(true);
  const [error, setError] =
    useState("");
  const [search, setSearch] =
    useState("");

  useEffect(() => {
    let cancelled = false;

    if (workspaceLoading) {
      setLoading(true);

      return () => {
        cancelled = true;
      };
    }

    if (!user || !isInternalAdmin) {
      setRows([]);
      setLoading(false);
      setError(
        "Internal admin access is required.",
      );

      return () => {
        cancelled = true;
      };
    }

    const loadMessageBases =
      async () => {
        setLoading(true);
        setError("");

        try {
          const organisationSnapshot =
            await getDocs(
              collection(
                db,
                "Organisation",
              ),
            );

          const nextRows:
            AdminMessageBaseRow[] = [];

          for (
            const organisationDocument of
            organisationSnapshot.docs
          ) {
            const organisationData =
              organisationDocument.data() as Record<
                string,
                unknown
              >;

            const workspaceSnapshot =
              await getDocs(
                collection(
                  db,
                  "Organisation",
                  organisationDocument.id,
                  "WorkSpace",
                ),
              );

            for (
              const workspaceDocument of
              workspaceSnapshot.docs
            ) {
              const workspaceData =
                workspaceDocument.data() as Record<
                  string,
                  unknown
                >;

              const flowsSnapshot =
                await getDocs(
                  collection(
                    db,
                    "Organisation",
                    organisationDocument.id,
                    "WorkSpace",
                    workspaceDocument.id,
                    "AutomationFlows",
                  ),
                );

              let messageCount = 0;
              let outreachCount = 0;
              let conversationCount = 0;
              let updatedAt = 0;

              for (
                const flowDocument of
                flowsSnapshot.docs
              ) {
                updatedAt = Math.max(
                  updatedAt,
                  adminMessageMillis(
                    flowDocument.data()
                      .updatedAt,
                  ),
                  typeof flowDocument.data()
                    .updatedAtMs ===
                  "number"
                    ? flowDocument.data()
                        .updatedAtMs
                    : 0,
                );

                const messagesSnapshot =
                  await getDocs(
                    collection(
                      db,
                      "Organisation",
                      organisationDocument.id,
                      "WorkSpace",
                      workspaceDocument.id,
                      "AutomationFlows",
                      flowDocument.id,
                      "Messages",
                    ),
                  );

                messageCount +=
                  messagesSnapshot.size;

                for (
                  const messageDocument of
                  messagesSnapshot.docs
                ) {
                  const messageData =
                    messageDocument.data() as Record<
                      string,
                      unknown
                    >;

                  if (
                    messageData.type ===
                    "conversation"
                  ) {
                    conversationCount += 1;
                  } else {
                    outreachCount += 1;
                  }

                  updatedAt = Math.max(
                    updatedAt,
                    adminMessageMillis(
                      messageData.updatedAt,
                    ),
                  );
                }
              }

              nextRows.push({
                id: `${organisationDocument.id}:${workspaceDocument.id}`,
                organisationId:
                  organisationDocument.id,
                workspaceId:
                  workspaceDocument.id,
                companyName:
                  adminMessagesCompanyName(
                    workspaceData,
                    organisationData,
                    workspaceDocument.id,
                  ),
                country:
                  String(
                    workspaceData.country ??
                      organisationData.country ??
                      "",
                  ).trim(),
                flowCount:
                  flowsSnapshot.size,
                messageCount,
                outreachCount,
                conversationCount,
                updatedAt,
              });
            }
          }

          nextRows.sort(
            (first, second) =>
              second.updatedAt -
                first.updatedAt ||
              first.companyName.localeCompare(
                second.companyName,
              ),
          );

          if (!cancelled) {
            setRows(nextRows);
          }
        } catch (loadError) {
          console.error(
            "[Bantico Admin Messages] Could not load customer messages:",
            loadError,
          );

          if (!cancelled) {
            setRows([]);
            setError(
              loadError instanceof Error
                ? loadError.message
                : "Could not load automation messages.",
            );
          }
        } finally {
          if (!cancelled) {
            setLoading(false);
          }
        }
      };

    void loadMessageBases();

    return () => {
      cancelled = true;
    };
  }, [
    user?.uid,
    workspaceLoading,
    isInternalAdmin,
  ]);

  const filteredRows =
    useMemo(() => {
      const normalized =
        search
          .trim()
          .toLowerCase();

      if (!normalized) {
        return rows;
      }

      return rows.filter(
        (row) =>
          row.companyName
            .toLowerCase()
            .includes(normalized) ||
          row.country
            .toLowerCase()
            .includes(normalized),
      );
    }, [
      rows,
      search,
    ]);

  const totals =
    useMemo(() => {
      return rows.reduce(
        (
          current,
          row,
        ) => ({
          customerBases:
            current.customerBases + 1,
          messages:
            current.messages +
            row.messageCount,
          outreach:
            current.outreach +
            row.outreachCount,
          conversation:
            current.conversation +
            row.conversationCount,
        }),
        {
          customerBases: 0,
          messages: 0,
          outreach: 0,
          conversation: 0,
        },
      );
    }, [
      rows,
    ]);

  const openBase =
    (
      row:
        AdminMessageBaseRow,
    ) => {
      setError("");

      const entered =
        enterCustomerBase({
          organisationId:
            row.organisationId,
          workspaceId:
            row.workspaceId,
          companyName:
            row.companyName,
        });

      if (!entered) {
        setError(
          `Could not open ${row.companyName}.`,
        );
        return;
      }

      router.push(
        "/automation/messages",
      );
    };

  return (
    <>
      <style>
        {adminMessagesCss}
      </style>

      <main className="admin-messages-page">
        <header>
          <h1 className="admin-messages-title">
            Messages
          </h1>

          <p className="admin-messages-subtitle">
            Monitor reusable automation messages across all customer bases.
          </p>
        </header>

        <div className="admin-messages-inline-stats">
          <span>
            <strong>
              {totals.messages}
            </strong>{" "}
            messages
          </span>

          <span>
            <strong>
              {totals.outreach}
            </strong>{" "}
            outreach
          </span>

          <span>
            <strong>
              {totals.conversation}
            </strong>{" "}
            conversation
          </span>
        </div>

        <section className="admin-messages-cards">
          <AdminMessagesStatCard
            label="Customer bases"
            value={
              totals.customerBases
            }
          />

          <AdminMessagesStatCard
            label="Total messages"
            value={
              totals.messages
            }
          />

          <AdminMessagesStatCard
            label="Outreach"
            value={
              totals.outreach
            }
          />

          <AdminMessagesStatCard
            label="Conversation"
            value={
              totals.conversation
            }
          />
        </section>

        <section className="admin-messages-section">
          <div className="admin-messages-section-heading">
            <div>
              <h2 className="admin-messages-section-title">
                All customer bases
              </h2>

              <p className="admin-messages-section-copy">
                Open a base to view, create and edit its automation messages.
              </p>
            </div>

            <span className="admin-messages-count">
              {
                filteredRows.length
              }{" "}
              {filteredRows.length ===
              1
                ? "base"
                : "bases"}
            </span>
          </div>

          <div className="admin-messages-toolbar">
            <label className="admin-messages-search-wrap">
              <Search
                size={13}
                className="admin-messages-search-icon"
              />

              <input
                className="admin-messages-search"
                value={search}
                onChange={
                  (event) =>
                    setSearch(
                      event.target.value,
                    )
                }
                placeholder="Search customer base"
                aria-label="Search customer base"
              />
            </label>
          </div>

          <div className="admin-messages-table">
            <div className="admin-messages-head">
              <span>Base</span>
              <span>Flows</span>
              <span>Messages</span>
              <span>Outreach</span>
              <span>Conversation</span>
              <span>Last updated</span>
              <span />
            </div>

            {loading ? (
              <div className="admin-messages-empty">
                Loading messages…
              </div>
            ) : error ? (
              <div className="admin-messages-error">
                {error}
              </div>
            ) : filteredRows.length ===
              0 ? (
              <div className="admin-messages-empty">
                {rows.length === 0
                  ? "No customer bases found."
                  : "No customer bases match this search."}
              </div>
            ) : (
              filteredRows.map(
                (row) => (
                  <div
                    className="admin-messages-row"
                    key={row.id}
                  >
                    <div className="admin-messages-base">
                      <div className="admin-messages-base-name">
                        {
                          row.companyName
                        }
                      </div>

                      <div className="admin-messages-base-meta">
                        {row.country ||
                          "Customer base"}
                      </div>
                    </div>

                    <span>
                      {
                        row.flowCount
                      }
                    </span>

                    <span>
                      {
                        row.messageCount
                      }
                    </span>

                    <span>
                      {
                        row.outreachCount
                      }
                    </span>

                    <span>
                      {
                        row.conversationCount
                      }
                    </span>

                    <span>
                      {row.updatedAt
                        ? formatUpdatedAt(
                            row.updatedAt,
                          )
                        : "—"}
                    </span>

                    <button
                      type="button"
                      className="admin-messages-open"
                      onClick={() =>
                        openBase(
                          row,
                        )
                      }
                    >
                      Open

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

function AdminMessagesStatCard({
  label,
  value,
}: {
  label: string;
  value: number | string;
}) {
  return (
    <div className="admin-messages-card">
      <div className="admin-messages-card-label">
        {label}
      </div>

      <div className="admin-messages-card-value">
        {value}
      </div>
    </div>
  );
}

function CustomerMessagesPage() {
  const searchParams = useSearchParams();

  const {
    user,
    loading: workspaceLoading,
    organisationId,
    workspaceId,
  } = useWorkspace();

  const workspaceContext =
    useMemo<BanticoWorkspaceContext | null>(() => {
      const resolvedOrganisationId =
        cleanId(organisationId);

      const resolvedWorkspaceId =
        cleanId(workspaceId);

      if (
        !resolvedOrganisationId ||
        !resolvedWorkspaceId
      ) {
        return null;
      }

      return {
        organisationId:
          resolvedOrganisationId,
        workspaceId:
          resolvedWorkspaceId,
      };
    }, [
      organisationId,
      workspaceId,
    ]);

  const requestedAutomationFlowId = cleanId(
    searchParams.get("flowId") ||
      searchParams.get("automationFlowId") ||
      ""
  );

  const [messages, setMessages] = useState<SavedMessage[]>([]);
  const [query, setQuery] = useState("");
  const [automationFlowId, setAutomationFlowId] = useState("");
  const [messagesLoading, setMessagesLoading] = useState(true);
  const [messagesError, setMessagesError] = useState("");

  const [editorOpen, setEditorOpen] = useState(false);
  const [editorError, setEditorError] = useState("");
  const [savingMessage, setSavingMessage] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [body, setBody] = useState("");
  const [messageType, setMessageType] = useState<MessageType>("outreach");
  const [messageContext, setMessageContext] = useState<MessageContext>("post");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [selectionRange, setSelectionRange] = useState<SelectionRange | null>(null);
  const [selectionPosition, setSelectionPosition] =
    useState<SelectionToolbarPosition | null>(null);
  const variableButtonRef = useRef<HTMLButtonElement>(null);
  const [variableMenuOpen, setVariableMenuOpen] = useState(false);
  const [variableMenuPosition, setVariableMenuPosition] =
    useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    let cancelled = false;

    /*
     * WorkspaceContext is the single source of truth.
     * The signed-in Firebase user only proves there is an authenticated
     * session; it never chooses which customer's messages are loaded.
     */
    setAutomationFlowId("");
    setMessages([]);
    setMessagesError("");

    if (workspaceLoading) {
      setMessagesLoading(true);

      return () => {
        cancelled = true;
      };
    }

    if (!user) {
      setMessagesLoading(false);
      setMessagesError(
        "Please sign in to load messages."
      );

      return () => {
        cancelled = true;
      };
    }

    if (!workspaceContext) {
      setMessagesLoading(false);
      setMessagesError(
        "Messages workspace could not be loaded."
      );

      return () => {
        cancelled = true;
      };
    }

    setMessagesLoading(true);

    void resolveAutomationFlowId(
      workspaceContext,
      requestedAutomationFlowId
    )
      .then((flowId) => {
        if (cancelled) return;

        setAutomationFlowId(flowId);
      })
      .catch((error) => {
        if (cancelled) return;

        console.error(
          "Messages automation flow could not be resolved for the selected customer workspace:",
          error
        );

        setAutomationFlowId("");
        setMessages([]);
        setMessagesLoading(false);
        setMessagesError(
          error instanceof Error
            ? error.message
            : "Messages could not be loaded."
        );
      });

    return () => {
      cancelled = true;
    };
  }, [
    user?.uid,
    workspaceLoading,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
    requestedAutomationFlowId,
  ]);

  useEffect(() => {
    if (!workspaceContext || !automationFlowId) {
      if (!messagesError) {
        setMessages([]);
      }
      return;
    }

    setMessagesLoading(true);
    setMessagesError("");

    const messagesRef = collection(
      db,
      "Organisation",
      workspaceContext.organisationId,
      "WorkSpace",
      workspaceContext.workspaceId,
      "AutomationFlows",
      automationFlowId,
      "Messages"
    );

    console.debug(
      "[Bantico Messages] Loading:",
      `/Organisation/${workspaceContext.organisationId}/WorkSpace/${workspaceContext.workspaceId}/AutomationFlows/${automationFlowId}/Messages`
    );

    return onSnapshot(
      messagesRef,
      (snapshot) => {
        const nextMessages = snapshot.docs
          .map((messageDocument) => {
            const data =
              messageDocument.data() as Record<string, unknown>;

            return normalizeSavedMessage({
              id: messageDocument.id,
              name: String(data.name ?? "Untitled message"),
              body: String(data.body ?? ""),
              type:
                data.type === "conversation"
                  ? "conversation"
                  : "outreach",
              context:
                data.context === "comment" ||
                data.context === "reply" ||
                data.context === "follow-up"
                  ? data.context
                  : "post",
              updatedAt: firestoreTimeToMillis(data.updatedAt),
            });
          })
          .sort(
            (first, second) =>
              second.updatedAt - first.updatedAt
          );

        setMessages(nextMessages);
        setMessagesLoading(false);
        setMessagesError("");
      },
      (error) => {
        console.error("Failed to load automation messages:", error);
        setMessages([]);
        setMessagesLoading(false);
        setMessagesError(
          error instanceof Error
            ? error.message
            : "Messages could not be loaded."
        );
      }
    );
  }, [
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
    automationFlowId,
    messagesError,
  ]);

  const filteredMessages = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return messages;

    return messages.filter((message) => {
      return (
        message.name.toLowerCase().includes(normalized) ||
        message.body.toLowerCase().includes(normalized) ||
        typeLabel(message.type).toLowerCase().includes(normalized) ||
        contextLabel(message.context).toLowerCase().includes(normalized)
      );
    });
  }, [messages, query]);

  function openNewMessage() {
    setEditorError("");
    setSavingMessage(false);
    setEditingId(null);
    setName("");
    setBody("");
    setMessageType("outreach");
    setMessageContext("post");
    setSelectionRange(null);
    setSelectionPosition(null);
    setVariableMenuOpen(false);
    setVariableMenuPosition(null);
    setEditorOpen(true);
  }

  function openMessage(message: SavedMessage) {
    setEditorError("");
    setSavingMessage(false);
    setEditingId(message.id);
    setName(message.name);
    setBody(message.body);
    setMessageType(message.type);
    setMessageContext(message.context);
    setSelectionRange(null);
    setSelectionPosition(null);
    setVariableMenuOpen(false);
    setVariableMenuPosition(null);
    setEditorOpen(true);
  }

  function closeEditor() {
    setEditorOpen(false);
    setEditorError("");
    setSavingMessage(false);
    setEditingId(null);
    setName("");
    setBody("");
    setMessageType("outreach");
    setMessageContext("post");
    setSelectionRange(null);
    setSelectionPosition(null);
    setVariableMenuOpen(false);
    setVariableMenuPosition(null);
  }

  function syncMessageSelection() {
    const textarea = textareaRef.current;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;

    if (start === end) {
      setSelectionRange(null);
      setSelectionPosition(null);
      setVariableMenuOpen(false);
      return;
    }

    const caret = getTextareaCaretPosition(textarea, end);
    const maxLeft = Math.max(90, textarea.clientWidth - 90);
    const left = Math.min(Math.max(caret.left + 14, 90), maxLeft);
    const top = Math.min(
      Math.max(caret.top + caret.lineHeight + 10, 8),
      textarea.clientHeight - 6,
    );

    setSelectionRange({ start, end });
    setSelectionPosition({ left, top });
  }

  function toggleVariableMenu() {
    if (variableMenuOpen) {
      setVariableMenuOpen(false);
      setVariableMenuPosition(null);
      return;
    }

    const button = variableButtonRef.current;
    if (!button || typeof window === "undefined") return;

    const rect = button.getBoundingClientRect();
    const viewportPadding = 16;
    const menuWidth = Math.min(
      320,
      window.innerWidth - viewportPadding * 2,
    );
    const menuHeight = 260;

    const left = Math.min(
      window.innerWidth - menuWidth - viewportPadding,
      Math.max(
        viewportPadding,
        rect.left,
      ),
    );

    let top = rect.top - menuHeight - 8;

    if (top < viewportPadding) {
      top = Math.min(
        window.innerHeight - menuHeight - viewportPadding,
        rect.bottom + 8,
      );
    }

    setVariableMenuPosition({
      left,
      top: Math.max(viewportPadding, top),
    });
    setVariableMenuOpen(true);
  }

  function insertVariable(variable: MessageVariable) {
    const textarea = textareaRef.current;
    if (!selectionRange) return;

    const { start, end } = selectionRange;
    const nextBody =
      body.slice(0, start) + variable.token + body.slice(end);

    setBody(nextBody);
    setVariableMenuOpen(false);
    setVariableMenuPosition(null);
    setSelectionRange(null);
    setSelectionPosition(null);

    requestAnimationFrame(() => {
      if (!textarea) return;
      const cursor = start + variable.token.length;
      textarea.focus();
      textarea.setSelectionRange(cursor, cursor);
    });
  }

  async function saveMessage() {
    const cleanName = name.trim();
    const cleanBody = body.trim();

    if (!cleanName || !cleanBody || savingMessage) return;

    if (!workspaceContext || !automationFlowId) {
      setEditorError(
        "Bantico is still connecting this message to your automation. Please try again."
      );
      return;
    }

    const messageId = editingId || makeId();

    setSavingMessage(true);
    setEditorError("");

    try {
      await setDoc(
        doc(
          db,
          "Organisation",
          workspaceContext.organisationId,
          "WorkSpace",
          workspaceContext.workspaceId,
          "AutomationFlows",
          automationFlowId,
          "Messages",
          messageId
        ),
        {
          id: messageId,
          name: cleanName,
          body: cleanBody,
          type: messageType,
          context: messageContext,
          automationFlowId,
          organisationId: workspaceContext.organisationId,
          workspaceId: workspaceContext.workspaceId,
          active: true,
          updatedAt: serverTimestamp(),
          ...(editingId
            ? {}
            : {
                createdAt: serverTimestamp(),
              }),
        },
        { merge: true }
      );

      closeEditor();
    } catch (error) {
      console.error("Failed to save automation message:", error);

      const message =
        error instanceof Error
          ? error.message
          : "Message could not be saved.";

      setEditorError(message);
      setMessagesError(message);
      setSavingMessage(false);
    }
  }

  async function deleteMessage(messageId: string) {
    if (!workspaceContext || !automationFlowId) {
      setMessagesError(
        "The current automation flow is not available."
      );
      return;
    }

    try {
      await deleteDoc(
        doc(
          db,
          "Organisation",
          workspaceContext.organisationId,
          "WorkSpace",
          workspaceContext.workspaceId,
          "AutomationFlows",
          automationFlowId,
          "Messages",
          messageId
        )
      );

      if (editingId === messageId) {
        closeEditor();
      }
    } catch (error) {
      console.error("Failed to delete automation message:", error);
      setMessagesError(
        error instanceof Error
          ? error.message
          : "Message could not be deleted."
      );
    }
  }

  useEffect(() => {
    if (!editorOpen) return;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        closeEditor();
      }

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void saveMessage();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editorOpen, editingId, name, body, messageType, messageContext]);

  return (
    <>
      <style>{messagesCss}</style>

      <div className="bm-page">
        <main className="bm-shell">
          <header className="bm-header">
            <div className="bm-heading">
              <h1 className="bm-title">Messages</h1>
              <p className="bm-subtitle">
                Create reusable outreach messages for your automations. If you
                do not choose one, Bantico writes the message automatically.
              </p>
            </div>

          </header>

          <div className="bm-toolbar">
            <label className="bm-search-wrap">
              <Search size={14} strokeWidth={1.5} />
              <input
                className="bm-search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search messages..."
                aria-label="Search messages"
              />
            </label>

            <button
              type="button"
              className="bm-new-button"
              onClick={openNewMessage}
            >
              <Plus size={14} strokeWidth={1.5} />
              New message
            </button>
          </div>

          <section className="bm-grid">
            {filteredMessages.map((message) => (
              <article key={message.id} className="bm-card-wrap">
                <button
                  type="button"
                  className="bm-card"
                  onClick={() => openMessage(message)}
                  aria-label={`Open ${message.name}`}
                >
                  <div className="bm-paper">
                    <div className="bm-paper-top">
                      <span className="bm-paper-icon">
                        <MessageSquareText size={11} strokeWidth={1.8} />
                      </span>
                      Saved message
                    </div>

                    <div className="bm-paper-copy">{message.body}</div>
                  </div>
                </button>

                <div className="bm-card-meta">
                  <div className="bm-card-title-row">
                    <div className="bm-card-title">{message.name}</div>

                    <button
                      type="button"
                      className="bm-card-menu"
                      aria-label={`Delete ${message.name}`}
                      title="Delete message"
                      onClick={() => deleteMessage(message.id)}
                    >
                      <MoreHorizontal size={16} strokeWidth={1.8} />
                    </button>
                  </div>

                  <div className="bm-card-context">
                    {typeLabel(message.type)} · {contextLabel(message.context)}
                  </div>
                  <div className="bm-card-secondary">
                    Updated {formatUpdatedAt(message.updatedAt)}
                  </div>
                </div>
              </article>
            ))}

            {filteredMessages.length === 0 && (
              <div className="bm-empty">
                <div className="bm-empty-icon">
                  <MessageSquareText size={18} strokeWidth={1.6} />
                </div>
                <div className="bm-empty-title">
                  {messagesLoading
                    ? "Loading messages"
                    : messagesError
                      ? "Messages unavailable"
                      : "No messages found"}
                </div>
                <div className="bm-empty-copy">
                  {messagesError ||
                    (messagesLoading
                      ? "Loading messages from this automation flow."
                      : "Create a message you can reuse inside this automation flow.")}
                </div>
              </div>
            )}
          </section>
        </main>
      </div>

      {editorOpen && (
        <div
          className="bm-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              closeEditor();
            }
          }}
        >
          <section
            className="bm-editor"
            role="dialog"
            aria-modal="true"
            aria-labelledby="message-editor-title"
          >
            <header className="bm-editor-header">
              <div className="bm-editor-heading">
                <div className="bm-editor-icon" aria-hidden="true">
                  <MessageSquareText size={20} strokeWidth={1.5} />
                </div>
                <h2 id="message-editor-title" className="bm-editor-title">
                  {editingId ? "Edit message" : "Create message"}
                </h2>
                <p className="bm-editor-caption">
                  Create the message Bantico should use. Reddit source context is handled automatically.
                </p>
              </div>

              <button
                type="button"
                className="bm-close"
                onClick={closeEditor}
                aria-label="Close"
              >
                <X size={16} strokeWidth={1.8} />
              </button>
            </header>

            <div className="bm-editor-main">
              <label className="bm-field">
                <span className="bm-label">Name</span>
                <input
                  className="bm-input"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="e.g. Founder outreach"
                  autoFocus
                />
              </label>

              <label className="bm-field">
                <span className="bm-label">Message</span>

                <div className="bm-message-wrap">
                  <textarea
                    ref={textareaRef}
                    className="bm-textarea"
                    value={body}
                    onChange={(event) => {
                      setBody(event.target.value);
                      setSelectionRange(null);
                      setSelectionPosition(null);
                      setVariableMenuOpen(false);
                    }}
                    onSelect={syncMessageSelection}
                    onMouseUp={syncMessageSelection}
                    onKeyUp={syncMessageSelection}
                    onScroll={() => {
                      if (selectionRange) syncMessageSelection();
                    }}
                    placeholder="Write the message you want Bantico to send..."
                  />

                  {selectionRange && selectionPosition && (
                    <div
                      className="bm-selection-toolbar"
                      style={{
                        left: selectionPosition.left,
                        top: selectionPosition.top,
                      }}
                      onMouseDown={(event) => {
                        // Keep the textarea selection alive while interacting
                        // with the contextual variable bar.
                        event.preventDefault();
                      }}
                    >
                      <div className="bm-selection-pill">
                        <button
                          ref={variableButtonRef}
                          type="button"
                          className="bm-selection-action"
                          aria-expanded={variableMenuOpen}
                          onClick={toggleVariableMenu}
                        >
                          <Braces size={14} strokeWidth={1.8} />
                          Variable
                          <ChevronDown size={13} strokeWidth={1.8} />
                        </button>

                        {variableMenuOpen &&
                        variableMenuPosition &&
                        typeof document !== "undefined"
                          ? createPortal(
                              <div
                                className="bm-variable-menu"
                                style={{
                                  left: variableMenuPosition.left,
                                  top: variableMenuPosition.top,
                                }}
                                onMouseDown={(event) =>
                                  event.preventDefault()
                                }
                              >
                            <div className="bm-variable-menu-label">
                              Use variable
                            </div>

                            {variablesForContext(messageContext).map(
                              (variable) => (
                                <button
                                  key={variable.token}
                                  type="button"
                                  className="bm-variable-option"
                                  onClick={() => insertVariable(variable)}
                                >
                                  <span className="bm-variable-option-icon">
                                    {variable.kind === "prospect" ? (
                                      <UserRound
                                        size={15}
                                        strokeWidth={1.8}
                                      />
                                    ) : variable.kind === "ai" ? (
                                      <Sparkles
                                        size={15}
                                        strokeWidth={1.8}
                                      />
                                    ) : (
                                      <Braces
                                        size={15}
                                        strokeWidth={1.8}
                                      />
                                    )}
                                  </span>

                                  <span className="bm-variable-option-copy">
                                    <span className="bm-variable-option-title">
                                      <span>{variable.label}</span>
                                      <span className="bm-variable-token">
                                        {variable.token}
                                      </span>
                                    </span>
                                    <span className="bm-variable-description">
                                      {variable.description}
                                    </span>
                                  </span>
                                </button>
                              ),
                            )}
                              </div>,
                              document.body,
                            )
                          : null}
                      </div>
                    </div>
                  )}
                </div>
              </label>

              <div className="bm-editor-note">
                Highlight any part of the message to replace it with a variable.
                Bantico resolves variables from the prospect's real Reddit context,
                whether the lead came from a post or a comment, so your wording and
                framing stay consistent.
              </div>
            </div>

            <footer className="bm-editor-footer">
              {editorError ? (
                <div
                  style={{
                    marginBottom: 8,
                    color: "#FF3B30",
                    fontSize: 12,
                    lineHeight: 1.4,
                    textAlign: "center",
                  }}
                >
                  {editorError}
                </div>
              ) : null}

              <button
                type="button"
                className="bm-button-primary"
                onClick={() => void saveMessage()}
                disabled={
                  !name.trim() ||
                  !body.trim() ||
                  savingMessage ||
                  !workspaceContext ||
                  !automationFlowId
                }
              >
                {savingMessage
                  ? "Creating..."
                  : editingId
                    ? "Save changes"
                    : "Create message"}
              </button>
            </footer>
          </section>
        </div>
      )}
    </>
  );
}


export default function BanticoMessagesPage() {
  const {
    isInternalAdmin,
    isAdminCustomerMode,
  } = useWorkspace();

  if (
    isInternalAdmin &&
    !isAdminCustomerMode
  ) {
    return (
      <AdminMessagesOverview />
    );
  }

  return (
    <CustomerMessagesPage />
  );
}
