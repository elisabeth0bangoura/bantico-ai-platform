"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  serverTimestamp,
  setDoc,
} from "firebase/firestore";
import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";
import {
  EllipsisVertical,
  GitBranch,
  MessageSquareText,
  Plus,
  Search,
} from "lucide-react";
import CreateFlowModal from "./CreateFlowModal";
import DeleteFlowModal from "./DeleteFlowModal";

const PURPLE = "#918df6";
const GREEN = "#33c758";
const AMBER = "#ffa600";
const GRAY = "#999";

type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

function getWorkspaceRef(context: BanticoWorkspaceContext) {
  return doc(
    db,
    "Organisation",
    context.organisationId,
    "WorkSpace",
    context.workspaceId,
  );
}

function getAutomationFlowsRef(context: BanticoWorkspaceContext) {
  return collection(
    db,
    "Organisation",
    context.organisationId,
    "WorkSpace",
    context.workspaceId,
    "AutomationFlows",
  );
}

function getAutomationFlowRef(
  context: BanticoWorkspaceContext,
  flowId: string,
) {
  return doc(
    db,
    "Organisation",
    context.organisationId,
    "WorkSpace",
    context.workspaceId,
    "AutomationFlows",
    flowId,
  );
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

function firestoreMillis(value: unknown) {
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


type NodeKind = {
  label: string;
  hue: string;
};

type StepNode = {
  id: string;
  row: number;
  x: number;
  w: number;
  kind?: NodeKind;
  hue?: string;
  title?: string;
  caption?: string;
  icon?: "trigger" | "message" | "wait" | "check" | "stop";
  condition?: boolean;
};

type Edge = {
  from: string;
  to: string;
  label?: string;
};

type AutomationFlowRecord = {
  id: string;
  name: string;
  status: "active" | "draft";
  steps: StepNode[];
  edges: Edge[];
  messageSelections: Record<string, string>;
  updatedAt: number;
};

type AutomationMessageRecord = {
  id: string;
  flowId: string;
  flowName: string;
  title: string;
  caption: string;
  status: "active" | "draft";
  updatedAt: number;
};

type AdminAutomationBaseRow = {
  id: string;
  organisationId: string;
  workspaceId: string;
  companyName: string;
  country: string;
  flowCount: number;
  activeFlowCount: number;
  draftFlowCount: number;
  messageCount: number;
  updatedAt: number;
};

const DEFAULT_STEPS: StepNode[] = [
  {
    id: "trigger",
    row: 0,
    x: 0.5,
    w: 318,
    kind: { label: "Trigger", hue: PURPLE },
    hue: PURPLE,
    icon: "trigger",
    title: "Qualified Reddit prospect found",
    caption: "Strong buying intent detected on Reddit",
  },
  {
    id: "first-message",
    row: 1,
    x: 0.5,
    w: 318,
    kind: { label: "Action", hue: GREEN },
    hue: GREEN,
    icon: "message",
    title: "Send first message",
    caption: "AI personalized · auto-send or review first",
  },
  {
    id: "wait",
    row: 2,
    x: 0.5,
    w: 318,
    kind: { label: "Wait", hue: GRAY },
    hue: GRAY,
    icon: "wait",
    title: "Wait 2 days",
    caption: "Continue only if the prospect has not replied",
  },
  {
    id: "condition",
    row: 3,
    x: 0.5,
    w: 390,
    kind: { label: "If / Else", hue: AMBER },
    condition: true,
  },
  {
    id: "stop",
    row: 4,
    x: 0.3,
    w: 300,
    kind: { label: "Replied", hue: GREEN },
    hue: GREEN,
    icon: "stop",
    title: "Stop automation",
    caption: "Move the conversation to Inbox",
  },
  {
    id: "follow-up",
    row: 4,
    x: 0.7,
    w: 300,
    kind: { label: "No reply", hue: PURPLE },
    hue: PURPLE,
    icon: "message",
    title: "Send follow-up",
    caption: "Use AI, a template, or your exact message",
  },
];

const DEFAULT_EDGES: Edge[] = [
  { from: "trigger", to: "first-message" },
  { from: "first-message", to: "wait" },
  { from: "wait", to: "condition" },
  { from: "condition", to: "stop", label: "Yes" },
  { from: "condition", to: "follow-up", label: "No" },
];

const css = `
:root {
  --font-mono: SF Mono, Menlo, "OpenRunde", "Open Runde", sans-serif;
  --background: #fff;
  --bg-2: #f5f5f5;
  --bg-3: #f0f0f0;
  --fg-1: #b3b3b3;
  --fg-2: #999;
  --fg-3: #666;
  --fg-4: #181925;
  --bg-a1: #00000008;
  --bg-a2: #0000000d;
  --green-1: #effbf2;
  --green-4: #33c758;
  --purple-1: #f1f1fe;
  --purple-4: #918df6;
  --default-font-family: "OpenRunde", "Open Runde", "Inter", sans-serif;
}

*,
*::before,
*::after {
  box-sizing: border-box;
}

button,
input {
  font: inherit;
}

button {
  border: 0;
}

svg {
  display: block;
}

.automation-page {
  min-height: 100dvh;
  width: 100%;
  overflow-x: hidden;
  background: var(--background);
  color: var(--fg-3);
  font-family: var(--default-font-family, ui-sans-serif, system-ui, sans-serif);
  letter-spacing: -.02em;
}

.automation-shell {
  width: 100%;
  max-width: none;
  padding: 58px 28px 120px;
  display: flex;
  flex-direction: column;
  gap: 42px;
}

.automation-header {
  width: 100%;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 24px;
}

.automation-title {
  margin: 0;
  color: var(--fg-4);
  font-size: 30px;
  line-height: 38px;
  font-weight: 500;
  letter-spacing: -.04em;
}

.automation-subtitle {
  max-width: 680px;
  margin: 4px 0 0;
  color: var(--fg-2);
  font-size: 14px;
  line-height: 20px;
}

.new-flow-button {
  height: 34px;
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 0 13px;
  border: 1px solid rgba(24,25,37,.12);
  border-radius: 7px;
  background: #fff;
  color: var(--fg-4);
  font-size: 13px;
  line-height: 20px;
  font-weight: 500;
  cursor: pointer;
  box-shadow: 0 1px 2px rgba(0,0,0,.025);
  transition: background .15s ease, border-color .15s ease;
}

.new-flow-button:hover {
  background: #fafafa;
  border-color: rgba(24,25,37,.18);
}

.new-flow-button:disabled {
  cursor: not-allowed;
  opacity: .5;
}

.automation-summary-row {
  width: 100%;
  min-height: 38px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  margin-bottom: 14px;
}

.automation-summary-copy {
  display: flex;
  align-items: center;
  gap: 26px;
  color: var(--fg-3);
  font-size: 16px;
  line-height: 22px;
}

.automation-summary-copy strong {
  color: var(--fg-4);
  font-weight: 500;
}

.automation-summary-meta {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: var(--fg-2);
  font-size: 12px;
}

.automation-summary-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--green-4);
}

.automation-toolbar {
  width: 100%;
  min-height: 34px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 14px;
}

.search-wrap {
  position: relative;
  width: min(360px, 100%);
}

.search-icon {
  position: absolute;
  left: 10px;
  top: 50%;
  z-index: 2;
  transform: translateY(-50%);
  color: var(--fg-2);
  pointer-events: none;
}

.search-input {
  width: 100%;
  height: 34px;
  padding: 0 12px 0 32px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: var(--bg-2);
  color: var(--fg-4);
  outline: none;
  font-size: 13px;
}

.search-input::placeholder {
  color: var(--fg-1);
}

.search-input:focus {
  border-color: rgba(145,141,246,.35);
  box-shadow: 0 0 0 2px rgba(145,141,246,.10);
}

.view-switch {
  display: inline-flex;
  height: 32px;
  align-items: stretch;
  justify-content: center;
  gap: 2px;
  padding: 1px;
  border-radius: 999px;
  background: var(--bg-a1);
}

.view-switch-button {
  min-width: 68px;
  height: 30px;
  padding: 0 10px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  background: transparent;
  color: var(--fg-2);
  font-size: 12px;
  line-height: 18px;
  font-weight: 500;
  cursor: pointer;
  transition: background .15s ease, color .15s ease, box-shadow .15s ease;
}

.view-switch-button:hover {
  color: var(--fg-4);
}

.view-switch-button.active {
  background: #fff;
  color: var(--fg-4);
  box-shadow: 0 1px 1px rgba(0,0,0,.08), 0 0 0 1px rgba(0,0,0,.04);
}

.automation-section {
  width: 100%;
}

.section-heading {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  margin-bottom: 12px;
}

.section-heading h2 {
  margin: 0;
  color: var(--fg-4);
  font-size: 16px;
  line-height: 22px;
  font-weight: 500;
}

.section-heading span {
  color: var(--fg-2);
  font-size: 12px;
}

.table-shell {
  width: 100%;
  overflow-x: auto;
  border: 1px solid rgba(24,25,37,.105);
  border-radius: 8px;
  background: #fff;
}

.table-header,
.flow-row,
.message-row {
  min-width: 900px;
  display: grid;
  align-items: center;
  gap: 18px;
}

.table-header.flows,
.flow-row {
  grid-template-columns: minmax(300px,1.6fr) 110px 110px 110px 42px;
}

.table-header.messages,
.message-row {
  grid-template-columns: minmax(320px,1.6fr) minmax(220px,1fr) 110px 110px;
}

.table-header {
  min-height: 42px;
  padding: 0 14px;
  border-bottom: 1px solid rgba(24,25,37,.08);
  background: #fff;
  color: var(--fg-2);
  font-family: var(--font-mono);
  font-size: 10px;
  line-height: 14px;
  font-weight: 600;
  letter-spacing: .09em;
  text-transform: uppercase;
}

.flow-row,
.message-row {
  min-height: 64px;
  padding: 10px 14px;
  border-bottom: 1px solid rgba(24,25,37,.065);
  background: #fff;
  cursor: pointer;
  transition: background-color .12s ease;
}

.flow-row:last-child,
.message-row:last-child {
  border-bottom: 0;
}

.flow-row:hover,
.message-row:hover {
  background: #fafafa;
}

.row-primary {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
}

.row-icon {
  width: 32px;
  height: 32px;
  flex: 0 0 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(24,25,37,.09);
  border-radius: 7px;
  background: #fff;
  color: var(--fg-3);
}

.row-copy {
  min-width: 0;
}

.row-title {
  display: block;
  color: var(--fg-4);
  font-size: 13px;
  line-height: 18px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row-caption {
  display: block;
  width: 100%;
  margin-top: 2px;
  color: var(--fg-2);
  font-size: 11px;
  line-height: 16px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cell-copy {
  color: var(--fg-3);
  font-size: 12px;
  line-height: 17px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.steps-pill,
.status-pill {
  width: fit-content;
  min-width: 42px;
  min-height: 22px;
  padding: 0 7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 5px;
  background: var(--bg-2);
  color: var(--fg-3);
  font-size: 11px;
  line-height: 16px;
  font-weight: 500;
}

.status-pill.active {
  background: var(--green-1);
  color: var(--green-4);
}

.more-button {
  width: 30px;
  height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--fg-2);
  cursor: pointer;
}

.more-button:hover {
  border-color: rgba(24,25,37,.10);
  background: var(--bg-2);
  color: var(--fg-4);
}

.empty-state {
  min-height: 240px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 36px;
  color: var(--fg-2);
  text-align: center;
}

.empty-icon {
  width: 42px;
  height: 42px;
  margin-bottom: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(24,25,37,.10);
  border-radius: 9px;
  color: var(--fg-3);
}

.empty-title {
  color: var(--fg-4);
  font-size: 14px;
  font-weight: 500;
}

.empty-copy {
  max-width: 440px;
  margin-top: 4px;
  font-size: 12px;
  line-height: 18px;
}

@media (max-width: 900px) {
  .automation-shell {
    padding-left: 18px;
    padding-right: 18px;
  }
}

@media (max-width: 640px) {
  .automation-header {
    flex-direction: column;
    align-items: stretch;
  }

  .new-flow-button {
    align-self: flex-start;
  }

  .automation-summary-row {
    align-items: flex-start;
    flex-direction: column;
  }

  .automation-summary-copy {
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
  }

  .automation-toolbar {
    align-items: flex-start;
    flex-direction: column;
  }

  .search-wrap {
    width: 100%;
  }
}
`;

const adminAutomationCss = `
.admin-automation-page {
  width: 100%;
  min-height: 100dvh;
  padding: 58px 28px 96px;
  background: #fff;
  color: #181925;
  font-family: "OpenRunde","Open Runde","Inter",ui-sans-serif,system-ui,sans-serif;
  letter-spacing: -.02em;
}

.admin-automation-title {
  margin: 0;
  color: #181925;
  font-size: 30px;
  line-height: 38px;
  font-weight: 500;
  letter-spacing: -.04em;
}

.admin-automation-subtitle {
  margin: 4px 0 0;
  color: #999;
  font-size: 14px;
  line-height: 20px;
}

.admin-automation-inline-stats {
  margin-top: 44px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 26px;
  color: #666;
  font-size: 14px;
  line-height: 20px;
}

.admin-automation-inline-stats strong {
  color: #181925;
  font-weight: 500;
}

.admin-automation-cards {
  margin-top: 22px;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.admin-automation-card {
  min-height: 100px;
  padding: 14px;
  border: 1px solid rgba(24,25,37,.10);
  border-radius: 8px;
  background: #fff;
}

.admin-automation-card-label {
  color: #999;
  font-family: SF Mono, Menlo, "OpenRunde", "Open Runde", monospace;
  font-size: 9px;
  line-height: 14px;
  font-weight: 600;
  letter-spacing: .07em;
  text-transform: uppercase;
}

.admin-automation-card-value {
  margin-top: 18px;
  color: #181925;
  font-size: 20px;
  line-height: 26px;
  font-weight: 500;
}

.admin-automation-section {
  margin-top: 38px;
}

.admin-automation-section-heading {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
}

.admin-automation-section-title {
  margin: 0;
  color: #181925;
  font-size: 15px;
  line-height: 22px;
  font-weight: 500;
}

.admin-automation-section-copy {
  margin: 2px 0 0;
  color: #999;
  font-size: 12px;
  line-height: 18px;
}

.admin-automation-count {
  color: #999;
  font-size: 11px;
  line-height: 16px;
}

.admin-automation-toolbar {
  margin-top: 16px;
  display: flex;
  align-items: center;
  justify-content: flex-start;
}

.admin-automation-search-wrap {
  position: relative;
  display: block;
  width: 230px;
  max-width: 230px;
  flex: 0 0 230px;
}

.admin-automation-search-icon {
  position: absolute;
  left: 9px;
  top: 50%;
  transform: translateY(-50%);
  color: #aaa;
  pointer-events: none;
}

.admin-automation-search {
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

.admin-automation-search::placeholder {
  color: #b3b3b3;
}

.admin-automation-search:focus {
  border-color: rgba(24,25,37,.22);
}

.admin-automation-table {
  margin-top: 16px;
  width: 100%;
  overflow: hidden;
  border: 1px solid rgba(24,25,37,.10);
  border-radius: 8px;
  background: #fff;
}

.admin-automation-head,
.admin-automation-row {
  display: grid;
  grid-template-columns:
    minmax(220px, 2fr)
    100px
    100px
    100px
    110px
    120px
    120px;
  align-items: center;
  gap: 16px;
  min-width: 940px;
  padding: 0 12px;
}

.admin-automation-head {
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

.admin-automation-row {
  min-height: 48px;
  border-top: 1px solid rgba(24,25,37,.07);
  color: #555;
  font-size: 12px;
  line-height: 16px;
}

.admin-automation-base {
  min-width: 0;
}

.admin-automation-base-name {
  overflow: hidden;
  color: #181925;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.admin-automation-base-meta {
  margin-top: 2px;
  overflow: hidden;
  color: #aaa;
  font-size: 10.5px;
  line-height: 14px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.admin-automation-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  width: fit-content;
  color: #888;
  font-size: 10.5px;
  line-height: 14px;
}

.admin-automation-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: #d1d5db;
}

.admin-automation-status-dot.active {
  background: #33c758;
}

.admin-automation-open {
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

.admin-automation-open:hover {
  background: #fafafa;
  border-color: rgba(24,25,37,.18);
}

.admin-automation-empty,
.admin-automation-error {
  padding: 34px 16px;
  color: #999;
  font-size: 12px;
  line-height: 18px;
  text-align: center;
}

.admin-automation-error {
  color: #c84a4a;
}

@media (max-width: 1050px) {
  .admin-automation-cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .admin-automation-table {
    overflow-x: auto;
  }
}

@media (max-width: 640px) {
  .admin-automation-page {
    padding-left: 18px;
    padding-right: 18px;
  }

  .admin-automation-cards {
    grid-template-columns: 1fr;
  }

  .admin-automation-search-wrap {
    width: 100%;
  }
}
`;

function makeFlowId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }

  return `flow-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function cloneSteps(steps: StepNode[]) {
  return steps.map((step) => ({
    ...step,
    kind: step.kind ? { ...step.kind } : undefined,
  }));
}

function cloneEdges(edges: Edge[]) {
  return edges.map((edge) => ({ ...edge }));
}

function normalizeFlowRecord(value: unknown): AutomationFlowRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const flow = value as Record<string, unknown>;

  if (
    typeof flow.id !== "string" ||
    typeof flow.name !== "string" ||
    !Array.isArray(flow.steps) ||
    !Array.isArray(flow.edges)
  ) {
    return null;
  }

  const messageSelections =
    flow.messageSelections &&
    typeof flow.messageSelections === "object" &&
    !Array.isArray(flow.messageSelections)
      ? (flow.messageSelections as Record<string, string>)
      : {};

  return {
    id: flow.id,
    name: flow.name,
    status: flow.status === "draft" ? "draft" : "active",
    steps: flow.steps as StepNode[],
    edges: flow.edges as Edge[],
    messageSelections,
    updatedAt:
      typeof flow.updatedAtMs === "number"
        ? flow.updatedAtMs
        : firestoreMillis(flow.updatedAt) ||
          (typeof flow.updatedAt === "number"
            ? flow.updatedAt
            : Date.now()),
  };
}

function formatFlowUpdatedAt(value: number) {
  const diff = Math.max(0, Date.now() - value);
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

function adminAutomationCompanyName(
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

function formatAdminAutomationUpdatedAt(
  value: number,
) {
  if (!value) return "—";
  return formatFlowUpdatedAt(value);
}

function AdminAutomationOverview() {
  const router = useRouter();

  const {
    user,
    loading: workspaceLoading,
    isInternalAdmin,
    enterCustomerBase,
  } = useWorkspace();

  const [rows, setRows] =
    useState<AdminAutomationBaseRow[]>([]);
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

    const loadAutomationBases =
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
            AdminAutomationBaseRow[] = [];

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

              const flows =
                flowsSnapshot.docs
                  .map((flowDocument) =>
                    normalizeFlowRecord({
                      ...flowDocument.data(),
                      id: flowDocument.id,
                    }),
                  )
                  .filter(
                    (
                      flow,
                    ): flow is AutomationFlowRecord =>
                      flow !== null,
                  );

              const activeFlowCount =
                flows.filter(
                  (flow) =>
                    flow.status ===
                    "active",
                ).length;

              const messageCount =
                flows.reduce(
                  (
                    total,
                    flow,
                  ) =>
                    total +
                    flow.steps.filter(
                      (step) =>
                        step.icon ===
                          "message" ||
                        step.kind?.label.toLowerCase() ===
                          "action",
                    ).length,
                  0,
                );

              const updatedAt =
                flows.reduce(
                  (
                    latest,
                    flow,
                  ) =>
                    Math.max(
                      latest,
                      flow.updatedAt,
                    ),
                  0,
                );

              nextRows.push({
                id: `${organisationDocument.id}:${workspaceDocument.id}`,
                organisationId:
                  organisationDocument.id,
                workspaceId:
                  workspaceDocument.id,
                companyName:
                  adminAutomationCompanyName(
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
                  flows.length,
                activeFlowCount,
                draftFlowCount:
                  flows.length -
                  activeFlowCount,
                messageCount,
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
            "[Bantico Admin Automation] Could not load automation bases:",
            loadError,
          );

          if (!cancelled) {
            setRows([]);
            setError(
              loadError instanceof Error
                ? loadError.message
                : "Could not load automation.",
            );
          }
        } finally {
          if (!cancelled) {
            setLoading(false);
          }
        }
      };

    void loadAutomationBases();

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
          flows:
            current.flows +
            row.flowCount,
          activeFlows:
            current.activeFlows +
            row.activeFlowCount,
          messages:
            current.messages +
            row.messageCount,
        }),
        {
          customerBases: 0,
          flows: 0,
          activeFlows: 0,
          messages: 0,
        },
      );
    }, [
      rows,
    ]);

  const openBase =
    (
      row:
        AdminAutomationBaseRow,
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
        "/automation",
      );
    };

  return (
    <>
      <style
        dangerouslySetInnerHTML={{
          __html:
            adminAutomationCss,
        }}
      />

      <main className="admin-automation-page">
        <header>
          <h1 className="admin-automation-title">
            Automation
          </h1>

          <p className="admin-automation-subtitle">
            Monitor automation flows and messages across all customer bases.
          </p>
        </header>

        <div className="admin-automation-inline-stats">
          <span>
            <strong>
              {totals.activeFlows}
            </strong>{" "}
            active flows
          </span>

          <span>
            <strong>
              {totals.flows}
            </strong>{" "}
            total flows
          </span>

          <span>
            <strong>
              {totals.messages}
            </strong>{" "}
            messages
          </span>
        </div>

        <section className="admin-automation-cards">
          <AdminAutomationStatCard
            label="Customer bases"
            value={
              totals.customerBases
            }
          />

          <AdminAutomationStatCard
            label="Total flows"
            value={totals.flows}
          />

          <AdminAutomationStatCard
            label="Active flows"
            value={
              totals.activeFlows
            }
          />

          <AdminAutomationStatCard
            label="Messages"
            value={
              totals.messages
            }
          />
        </section>

        <section className="admin-automation-section">
          <div className="admin-automation-section-heading">
            <div>
              <h2 className="admin-automation-section-title">
                All customer bases
              </h2>

              <p className="admin-automation-section-copy">
                Open a base to manage its flows and automation messages.
              </p>
            </div>

            <span className="admin-automation-count">
              {
                filteredRows.length
              }{" "}
              {filteredRows.length ===
              1
                ? "base"
                : "bases"}
            </span>
          </div>

          <div className="admin-automation-toolbar">
            <label className="admin-automation-search-wrap">
              <Search
                size={13}
                className="admin-automation-search-icon"
              />

              <input
                className="admin-automation-search"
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

          <div className="admin-automation-table">
            <div className="admin-automation-head">
              <span>Base</span>
              <span>Flows</span>
              <span>Active</span>
              <span>Drafts</span>
              <span>Messages</span>
              <span>Last updated</span>
              <span />
            </div>

            {loading ? (
              <div className="admin-automation-empty">
                Loading automation…
              </div>
            ) : error ? (
              <div className="admin-automation-error">
                {error}
              </div>
            ) : filteredRows.length ===
              0 ? (
              <div className="admin-automation-empty">
                {rows.length === 0
                  ? "No customer bases found."
                  : "No customer bases match this search."}
              </div>
            ) : (
              filteredRows.map(
                (row) => (
                  <div
                    className="admin-automation-row"
                    key={row.id}
                  >
                    <div className="admin-automation-base">
                      <div className="admin-automation-base-name">
                        {
                          row.companyName
                        }
                      </div>

                      <div className="admin-automation-base-meta">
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
                        row.activeFlowCount
                      }
                    </span>

                    <span>
                      {
                        row.draftFlowCount
                      }
                    </span>

                    <span>
                      {
                        row.messageCount
                      }
                    </span>

                    <span>
                      {
                        formatAdminAutomationUpdatedAt(
                          row.updatedAt,
                        )
                      }
                    </span>

                    <button
                      type="button"
                      className="admin-automation-open"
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

function AdminAutomationStatCard({
  label,
  value,
}: {
  label: string;
  value: number | string;
}) {
  return (
    <div className="admin-automation-card">
      <div className="admin-automation-card-label">
        {label}
      </div>

      <div className="admin-automation-card-value">
        {value}
      </div>
    </div>
  );
}

function CustomerAutomationPage() {
  const router = useRouter();

  const {
    user,
    loading: workspaceLoading,
    organisationId,
    workspaceId,
  } = useWorkspace();

  const workspaceContext =
    useMemo<BanticoWorkspaceContext | null>(() => {
      const resolvedOrganisationId =
        cleanWorkspaceId(organisationId);

      const resolvedWorkspaceId =
        cleanWorkspaceId(workspaceId);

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

  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState<"flows" | "messages">("flows");
  const [flows, setFlows] = useState<AutomationFlowRecord[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [createFlowOpen, setCreateFlowOpen] = useState(false);
  const [flowToDelete, setFlowToDelete] = useState<AutomationFlowRecord | null>(null);
  const [deleteFlowLoading, setDeleteFlowLoading] = useState(false);

  useEffect(() => {
    /*
     * WorkspaceContext is the single source of truth.
     *
     * In internal-admin customer mode this is Kevin/Omar/the currently
     * selected customer base. Never resolve a workspace from the signed-in
     * admin's ownerUid, browser storage, or old local flow cache.
     */
    setFlows([]);
    setFlowToDelete(null);

    if (workspaceLoading) {
      setHydrated(false);
      return;
    }

    if (!user || !workspaceContext) {
      setHydrated(true);
      return;
    }

    setHydrated(false);

    const flowsRef =
      getAutomationFlowsRef(
        workspaceContext,
      );

    console.debug(
      "[Bantico Flows] Reading selected customer collection:",
      `/Organisation/${workspaceContext.organisationId}/WorkSpace/${workspaceContext.workspaceId}/AutomationFlows`,
    );

    return onSnapshot(
      flowsRef,
      (snapshot) => {
        const nextFlows =
          snapshot.docs
            .map((flowDocument) =>
              normalizeFlowRecord({
                ...flowDocument.data(),
                id: flowDocument.id,
              }),
            )
            .filter(
              (
                flow,
              ): flow is AutomationFlowRecord =>
                flow !== null,
            )
            .sort(
              (first, second) =>
                second.updatedAt -
                first.updatedAt,
            );

        setFlows(nextFlows);
        setHydrated(true);
      },
      (error) => {
        console.error(
          "[Bantico Flows] Could not load AutomationFlows:",
          error,
        );
        setFlows([]);
        setHydrated(true);
      },
    );
  }, [
    user?.uid,
    workspaceLoading,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  const filteredFlows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return flows;

    return flows.filter((flow) =>
      flow.name.toLowerCase().includes(q),
    );
  }, [flows, query]);

  const messages = useMemo<AutomationMessageRecord[]>(() => {
    return flows
      .flatMap((flow) =>
        flow.steps
          .filter(
            (step) =>
              step.icon === "message" ||
              step.kind?.label.toLowerCase() === "action",
          )
          .map((step) => ({
            id: `${flow.id}:${step.id}`,
            flowId: flow.id,
            flowName: flow.name,
            title:
              step.title?.trim() ||
              step.kind?.label ||
              "Automation message",
            caption:
              step.caption?.trim() ||
              flow.messageSelections[step.id] ||
              "Message step",
            status: flow.status,
            updatedAt: flow.updatedAt,
          })),
      )
      .sort((first, second) => second.updatedAt - first.updatedAt);
  }, [flows]);

  const filteredMessages = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return messages;

    return messages.filter((message) =>
      [
        message.title,
        message.caption,
        message.flowName,
      ]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [messages, query]);

  const activeFlowCount = useMemo(
    () =>
      flows.filter(
        (flow) => flow.status === "active",
      ).length,
    [flows],
  );

  const draftFlowCount = flows.length - activeFlowCount;

  const openFlow = (flow: AutomationFlowRecord) => {
    router.push(`/automation/flow/${encodeURIComponent(flow.id)}`);
  };

  const deleteFlow = async (flowId: string) => {
    if (!workspaceContext) return;

    setDeleteFlowLoading(true);

    try {
      await deleteDoc(
        getAutomationFlowRef(
          workspaceContext,
          flowId,
        ),
      );

      setFlowToDelete(null);
    } catch (error) {
      console.error(
        "[Bantico Flows] Could not delete flow:",
        error,
      );
    } finally {
      setDeleteFlowLoading(false);
    }
  };

  const createFlow = async (name: string) => {
    if (!workspaceContext) return;

    const flow: AutomationFlowRecord = {
      id: makeFlowId(),
      name: name.trim(),
      status: "draft",
      steps: cloneSteps(DEFAULT_STEPS),
      edges: cloneEdges(DEFAULT_EDGES),
      messageSelections: {},
      updatedAt: Date.now(),
    };

    const flowRef =
      getAutomationFlowRef(
        workspaceContext,
        flow.id,
      );

    console.debug(
      "[Bantico Flows] Saving flow to canonical path:",
      `/Organisation/${workspaceContext.organisationId}/WorkSpace/${workspaceContext.workspaceId}/AutomationFlows/${flow.id}`,
    );

    await setDoc(flowRef, {
      id: flow.id,
      name: flow.name,
      status: flow.status,
      active: false,
      steps: cloneSteps(flow.steps),
      edges: cloneEdges(flow.edges),
      messageSelections: {},
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      updatedAtMs: flow.updatedAt,
    });

    setCreateFlowOpen(false);

    router.push(
      `/automation/flow/${encodeURIComponent(flow.id)}`,
    );
  };

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: css }} />

      <div className="automation-page">
        <main className="automation-shell">
          <header className="automation-header">
            <div>
              <h1 className="automation-title">
                Automation
              </h1>

              <p className="automation-subtitle">
                Create outreach flows and manage the messages used inside them.
              </p>
            </div>

            <button
              type="button"
              className="new-flow-button"
              onClick={() => {
                if (activeTab === "messages") {
                  router.push("/automation/messages");
                  return;
                }

                setCreateFlowOpen(true);
              }}
              disabled={!workspaceContext}
            >
              <Plus
                size={14}
                strokeWidth={1.5}
              />
              {activeTab === "messages" ? "New message" : "New flow"}
            </button>
          </header>

          <section>
            <div className="automation-summary-row">
              <div className="automation-summary-copy">
                <span>
                  <strong>
                    {hydrated ? flows.length : 0}
                  </strong>{" "}
                  Flows
                </span>

                <span>
                  <strong>
                    {hydrated ? messages.length : 0}
                  </strong>{" "}
                  Messages
                </span>
              </div>

              <div className="automation-summary-meta">
                <span
                  className="automation-summary-dot"
                  aria-hidden="true"
                />
                {activeFlowCount} active
              </div>
            </div>

            <div className="automation-toolbar">
              <div className="search-wrap">
                <Search
                  className="search-icon"
                  size={14}
                  strokeWidth={1.5}
                  aria-hidden="true"
                />

                <input
                  className="search-input"
                  value={query}
                  onChange={(event) =>
                    setQuery(event.target.value)
                  }
                  placeholder={
                    activeTab === "flows"
                      ? "Search flows"
                      : "Search messages"
                  }
                  aria-label={
                    activeTab === "flows"
                      ? "Search flows"
                      : "Search messages"
                  }
                />
              </div>

              <div
                className="view-switch"
                role="group"
                aria-label="Automation view"
              >
                <button
                  type="button"
                  className={`view-switch-button ${
                    activeTab === "flows"
                      ? "active"
                      : ""
                  }`}
                  onClick={() => {
                    setActiveTab("flows");
                    setQuery("");
                  }}
                >
                  <GitBranch
                    size={13}
                    strokeWidth={1.7}
                  />
                  Flows
                </button>

                <button
                  type="button"
                  className={`view-switch-button ${
                    activeTab === "messages"
                      ? "active"
                      : ""
                  }`}
                  onClick={() => {
                    setQuery("");
                    router.push("/automation/messages");
                  }}
                >
                  <MessageSquareText
                    size={13}
                    strokeWidth={1.7}
                  />
                  Messages
                </button>
              </div>
            </div>

            {activeTab === "flows" ? (
              <section className="automation-section">
                <div className="section-heading">
                  <h2>Flows</h2>
                  <span>
                    {filteredFlows.length}{" "}
                    {filteredFlows.length === 1
                      ? "flow"
                      : "flows"}
                  </span>
                </div>

                <div className="table-shell">
                  <div className="table-header flows">
                    <span>Flow</span>
                    <span>Steps</span>
                    <span>Status</span>
                    <span>Updated</span>
                    <span />
                  </div>

                  {filteredFlows.length > 0 ? (
                    filteredFlows.map((flow) => (
                      <div
                        key={flow.id}
                        role="button"
                        tabIndex={0}
                        className="flow-row"
                        onClick={() => openFlow(flow)}
                        onKeyDown={(event) => {
                          if (
                            event.key === "Enter" ||
                            event.key === " "
                          ) {
                            event.preventDefault();
                            openFlow(flow);
                          }
                        }}
                      >
                        <div className="row-primary">
                          <span
                            className="row-icon"
                            aria-hidden="true"
                          >
                            <GitBranch
                              size={15}
                              strokeWidth={1.6}
                            />
                          </span>

                          <div className="row-copy">
                            <span className="row-title">
                              {flow.name}
                            </span>

                            <span className="row-caption">
                              {flow.status === "active"
                                ? "Automation is running"
                                : "Draft automation"}
                            </span>
                          </div>
                        </div>

                        <span className="steps-pill">
                          {flow.steps.length} steps
                        </span>

                        <span
                          className={`status-pill ${
                            flow.status === "active"
                              ? "active"
                              : ""
                          }`}
                        >
                          {flow.status === "active"
                            ? "Active"
                            : "Draft"}
                        </span>

                        <span className="cell-copy">
                          {formatFlowUpdatedAt(
                            flow.updatedAt,
                          )}
                        </span>

                        <div
                          onClick={(event) =>
                            event.stopPropagation()
                          }
                          onPointerDown={(event) =>
                            event.stopPropagation()
                          }
                        >
                          <button
                            type="button"
                            className="more-button"
                            aria-label={`Delete ${flow.name}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              setFlowToDelete(flow);
                            }}
                          >
                            <EllipsisVertical
                              size={16}
                              strokeWidth={1.8}
                            />
                          </button>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="empty-state">
                      <div className="empty-icon">
                        <GitBranch
                          size={18}
                          strokeWidth={1.6}
                        />
                      </div>

                      <div className="empty-title">
                        {query
                          ? "No flows match your search"
                          : "No flows yet"}
                      </div>

                      <div className="empty-copy">
                        {query
                          ? "Try another flow name."
                          : "Create your first automation flow."}
                      </div>
                    </div>
                  )}
                </div>
              </section>
            ) : (
              <section className="automation-section">
                <div className="section-heading">
                  <h2>Messages</h2>
                  <span>
                    {filteredMessages.length}{" "}
                    {filteredMessages.length === 1
                      ? "message"
                      : "messages"}
                  </span>
                </div>

                <div className="table-shell">
                  <div className="table-header messages">
                    <span>Message</span>
                    <span>Flow</span>
                    <span>Status</span>
                    <span>Updated</span>
                  </div>

                  {filteredMessages.length > 0 ? (
                    filteredMessages.map(
                      (message) => (
                        <div
                          key={message.id}
                          role="button"
                          tabIndex={0}
                          className="message-row"
                          onClick={() => {
                            const flow = flows.find(
                              (item) =>
                                item.id ===
                                message.flowId,
                            );

                            if (flow) {
                              openFlow(flow);
                            }
                          }}
                          onKeyDown={(event) => {
                            if (
                              event.key !== "Enter" &&
                              event.key !== " "
                            ) {
                              return;
                            }

                            event.preventDefault();

                            const flow = flows.find(
                              (item) =>
                                item.id ===
                                message.flowId,
                            );

                            if (flow) {
                              openFlow(flow);
                            }
                          }}
                        >
                          <div className="row-primary">
                            <span
                              className="row-icon"
                              aria-hidden="true"
                            >
                              <MessageSquareText
                                size={15}
                                strokeWidth={1.6}
                              />
                            </span>

                            <div className="row-copy">
                              <span className="row-title">
                                {message.title}
                              </span>

                              <span className="row-caption">
                                {message.caption}
                              </span>
                            </div>
                          </div>

                          <span className="cell-copy">
                            {message.flowName}
                          </span>

                          <span
                            className={`status-pill ${
                              message.status ===
                              "active"
                                ? "active"
                                : ""
                            }`}
                          >
                            {message.status ===
                            "active"
                              ? "Active"
                              : "Draft"}
                          </span>

                          <span className="cell-copy">
                            {formatFlowUpdatedAt(
                              message.updatedAt,
                            )}
                          </span>
                        </div>
                      ),
                    )
                  ) : (
                    <div className="empty-state">
                      <div className="empty-icon">
                        <MessageSquareText
                          size={18}
                          strokeWidth={1.6}
                        />
                      </div>

                      <div className="empty-title">
                        {query
                          ? "No messages match your search"
                          : "No messages yet"}
                      </div>

                      <div className="empty-copy">
                        {query
                          ? "Try another message or flow name."
                          : "Message steps from your flows will appear here."}
                      </div>
                    </div>
                  )}
                </div>
              </section>
            )}
          </section>
        </main>
      </div>

      <DeleteFlowModal
        open={Boolean(flowToDelete)}
        flowName={flowToDelete?.name}
        loading={deleteFlowLoading}
        onClose={() => {
          if (deleteFlowLoading) return;
          setFlowToDelete(null);
        }}
        onDelete={() => {
          if (!flowToDelete) return;
          return deleteFlow(flowToDelete.id);
        }}
      />

      <CreateFlowModal
        open={createFlowOpen}
        onClose={() => setCreateFlowOpen(false)}
        onCreate={createFlow}
      />
    </>
  );
}

export default function AutomationPage() {
  const {
    isInternalAdmin,
    isAdminCustomerMode,
  } = useWorkspace();

  if (
    isInternalAdmin &&
    !isAdminCustomerMode
  ) {
    return (
      <AdminAutomationOverview />
    );
  }

  return (
    <CustomerAutomationPage />
  );
}
