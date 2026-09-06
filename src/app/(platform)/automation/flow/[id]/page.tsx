"use client";

import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useParams, useRouter } from "next/navigation";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query as firestoreQuery,
  serverTimestamp,
  setDoc,
  where,
} from "firebase/firestore";
import { auth, db } from "@/lib/firebaseClient";
import {
  ArrowLeft,
  ChevronDown,
  Clock,
  GitBranch,
  MessageSquare,
  Minus,
  OctagonPause,
  Plus,
  Search,
  Trash2,
} from "lucide-react";

/**
 * Bantico Automation Flowchart
 *
 * Adapted from the supplied draggable flowchart pattern for Bantico outbound.
 *
 * Default workflow:
 * Qualified prospect found
 * → Send first message
 * → Wait 2 days
 * → If prospect replied?
 *    ├─ Replied → Stop automation
 *    └─ No reply → Send follow-up
 *
 * Works for Reddit.
 */

const PURPLE = "#918df6";
const GREEN = "#33c758";
const AMBER = "#ffa600";
const GRAY = "#999";

const PAD_Y = 28;
const ROW_GAP = 62;
const PILL_OFFSET = 30;

type NodeKind = {
  label: string;
  hue: string;
};

export type StepNode = {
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
  conditionValue?: string;
  waitValue?: number;
  waitUnit?: "minutes" | "hours" | "days";
};

type Edge = {
  from: string;
  to: string;
  label?: string;
};

type SavedMessage = {
  id: string;
  name: string;
  body: string;
  type?: "outreach" | "conversation";
  context?: "post" | "comment" | "reply" | "follow-up";
  updatedAt?: number;
};

const FLOW_LIBRARY_STORAGE_KEY = "bantico:automation-flows";

const ORGANISATION_ID_SESSION_KEY =
  "bantico.signup.organisationId";
const WORKSPACE_ID_SESSION_KEY =
  "bantico.signup.workspaceId";
const SIGNUP_STORAGE_KEY =
  "bantico_signup_draft";

type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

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

function persistWorkspaceContext(
  context: BanticoWorkspaceContext,
) {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.setItem(
      ORGANISATION_ID_SESSION_KEY,
      context.organisationId,
    );
    window.sessionStorage.setItem(
      WORKSPACE_ID_SESSION_KEY,
      context.workspaceId,
    );
    window.localStorage.setItem(
      "banticoOrganisationId",
      context.organisationId,
    );
    window.localStorage.setItem(
      "organisationId",
      context.organisationId,
    );
    window.localStorage.setItem(
      "bantico:selectedWorkspaceId",
      context.workspaceId,
    );
    window.localStorage.setItem(
      "workspaceId",
      context.workspaceId,
    );
  } catch {
    // Browser storage should never block the flow editor.
  }
}

function readStoredWorkspaceContext(): BanticoWorkspaceContext {
  if (typeof window === "undefined") {
    return {
      organisationId: "",
      workspaceId: "",
    };
  }

  let organisationId = "";
  let workspaceId = "";

  try {
    const params =
      new URLSearchParams(window.location.search);

    organisationId =
      cleanWorkspaceId(params.get("organisationId")) ||
      cleanWorkspaceId(params.get("organizationId")) ||
      cleanWorkspaceId(
        window.sessionStorage.getItem(
          ORGANISATION_ID_SESSION_KEY,
        ),
      ) ||
      cleanWorkspaceId(
        window.localStorage.getItem("banticoOrganisationId"),
      ) ||
      cleanWorkspaceId(
        window.localStorage.getItem("organisationId"),
      );

    workspaceId =
      cleanWorkspaceId(params.get("workspaceId")) ||
      cleanWorkspaceId(params.get("workSpaceId")) ||
      cleanWorkspaceId(
        window.sessionStorage.getItem(
          WORKSPACE_ID_SESSION_KEY,
        ),
      ) ||
      cleanWorkspaceId(
        window.localStorage.getItem("bantico:selectedWorkspaceId"),
      ) ||
      cleanWorkspaceId(
        window.localStorage.getItem("workspaceId"),
      );

    if (!organisationId || !workspaceId) {
      const rawDraft =
        window.sessionStorage.getItem(SIGNUP_STORAGE_KEY);

      if (rawDraft) {
        const draft = JSON.parse(rawDraft) as {
          organisationId?: unknown;
          organizationId?: unknown;
          workspaceId?: unknown;
          workSpaceId?: unknown;
        };

        organisationId =
          organisationId ||
          cleanWorkspaceId(draft.organisationId) ||
          cleanWorkspaceId(draft.organizationId);

        workspaceId =
          workspaceId ||
          cleanWorkspaceId(draft.workspaceId) ||
          cleanWorkspaceId(draft.workSpaceId);
      }
    }
  } catch {
    // Ignore malformed browser storage.
  }

  return {
    organisationId,
    workspaceId,
  };
}

async function resolveWorkspaceContext(
  user: User,
): Promise<BanticoWorkspaceContext> {
  const stored = readStoredWorkspaceContext();

  if (stored.organisationId && stored.workspaceId) {
    const workspaceSnapshot = await getDoc(
      doc(
        db,
        "Organisation",
        stored.organisationId,
        "WorkSpace",
        stored.workspaceId,
      ),
    );

    if (workspaceSnapshot.exists()) {
      persistWorkspaceContext(stored);
      return stored;
    }
  }

  const organisations = await getDocs(
    firestoreQuery(
      collection(db, "Organisation"),
      where("ownerUid", "==", user.uid),
      limit(5),
    ),
  );

  for (const organisationDocument of organisations.docs) {
    const organisationId = organisationDocument.id;
    const organisationData =
      organisationDocument.data() as Record<string, unknown>;

    const currentWorkspaceId =
      cleanWorkspaceId(organisationData.currentWorkspaceId);

    if (currentWorkspaceId) {
      const currentWorkspaceSnapshot = await getDoc(
        doc(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
          currentWorkspaceId,
        ),
      );

      if (currentWorkspaceSnapshot.exists()) {
        const context = {
          organisationId,
          workspaceId: currentWorkspaceId,
        };

        persistWorkspaceContext(context);
        return context;
      }
    }

    const workspaces = await getDocs(
      firestoreQuery(
        collection(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
        ),
        where("ownerUid", "==", user.uid),
        limit(5),
      ),
    );

    if (!workspaces.empty) {
      const context = {
        organisationId,
        workspaceId: workspaces.docs[0].id,
      };

      persistWorkspaceContext(context);
      return context;
    }
  }

  throw new Error(
    "Your Bantico Organisation/WorkSpace could not be resolved.",
  );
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

type AutomationFlowRecord = {
  id: string;
  name: string;
  status: "active" | "draft";
  steps: StepNode[];
  edges: Edge[];
  messageSelections: Record<string, string>;
  updatedAt: number;
};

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

  return {
    id: flow.id,
    name: flow.name,
    status: flow.status === "draft" ? "draft" : "active",
    steps: flow.steps as StepNode[],
    edges: flow.edges as Edge[],
    messageSelections:
      flow.messageSelections &&
      typeof flow.messageSelections === "object" &&
      !Array.isArray(flow.messageSelections)
        ? (flow.messageSelections as Record<string, string>)
        : {},
    updatedAt:
      typeof flow.updatedAtMs === "number"
        ? flow.updatedAtMs
        : firestoreMillis(flow.updatedAt) ||
          (typeof flow.updatedAt === "number"
            ? flow.updatedAt
            : Date.now()),
  };
}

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
    waitValue: 2,
    waitUnit: "days",
  },
  {
    id: "condition",
    row: 3,
    x: 0.5,
    w: 390,
    kind: { label: "If / Else", hue: AMBER },
    condition: true,
    conditionValue: "has replied",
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

const EST_H: Record<string, number> = {
  trigger: 92,
  "first-message": 92,
  wait: 92,
  condition: 116,
  stop: 92,
  "follow-up": 92,
};

const flowCss = `
:root {
  --bf-background: #fff;
  --bf-page: #fafafa;
  --bf-fg-1: #b3b3b3;
  --bf-fg-2: #999;
  --bf-fg-3: #666;
  --bf-fg-4: #181925;
  --bf-bg-a1: #00000008;
  --bf-bg-a2: #0000000d;
  --bf-bg-a3: #00000014;
  --bf-line: #e8e8e8;
  --bf-line-strong: #d8d8d8;
  --bf-purple: #918df6;
  --bf-green: #33c758;
  --bf-amber: #ffa600;
  --bf-shadow-1: 0px 1px 1px #00000014,0px 0px 0px 1px #0000000d;
  --bf-shadow-2: 0px 1px 3px #00000014,0px 0px 0px 1px #00000005;
  --bf-shadow-3: 0px 1px 3px #0000000f,0px 8px 16px #0000000f,0px 0px 0px 1px #00000005;
  --bf-font: "OpenRunde","Open Runde","Inter",sans-serif;
}

.bf-root,
.bf-root * {
  box-sizing: border-box;
}

.bf-root {
  position: relative;
  width: 100%;
  min-height: 100dvh;
  color: var(--bf-fg-3);
  font-family: var(--bf-font);
  letter-spacing: -.02em;
  -webkit-font-smoothing: antialiased;
  background: #fff;
}

.bf-canvas {
  position: relative;
  width: 100%;
  height: 100dvh;
  min-height: 100dvh;
  overflow: auto;
  border-radius: 0;
  background-color: #fff;
  background-image: radial-gradient(var(--bf-line-strong) 1px, transparent 1.25px);
  background-size: 22px 22px;
  background-position: center;
  box-shadow: var(--bf-shadow-1);
  user-select: none;
  overscroll-behavior: contain;
}

.bf-stage {
  position: relative;
  min-width: 760px;
  margin: 0 auto;
  transform-origin: top center;
}

.bf-zoom-controls {
  position: fixed;
  right: 22px;
  top: 50%;
  z-index: 120000;

  display: flex;
  flex-direction: column;

  overflow: hidden;
  border-radius: 12px;

  background: var(--bf-background);
  box-shadow: var(--bf-shadow-3);
}

.bf-zoom-button {
  width: 38px;
  height: 38px;

  border: 0;
  background: var(--bf-background);
  color: var(--bf-fg-3);

  display: inline-flex;
  align-items: center;
  justify-content: center;

  cursor: pointer;
}

.bf-zoom-button + .bf-zoom-button {
  border-top: 1px solid var(--bf-bg-3);
}

.bf-zoom-button:hover {
  background: var(--bf-bg-a1);
  color: var(--bf-fg-4);
}

.bf-zoom-button:disabled {
  color: var(--bf-fg-1);
  cursor: default;
}

.bf-node-wrap {
  position: absolute;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  transform: translateX(-50%);
  touch-action: none;
}

/* Lift the ENTIRE workflow node when a dropdown is open.
   Child z-index values cannot escape a lower parent stacking context. */
.bf-node-wrap:has(.bf-select[aria-expanded="true"]),
.bf-node-wrap:has(.bf-menu),
.bf-node-wrap:has(.bf-wait-unit-menu),
.bf-node-wrap:has(.bf-message-picker),
.bf-node-wrap[data-message-picker-open="true"] {
  z-index: 100000 !important;
}

.bf-kind-pill {
  height: 24px;
  padding: 0 8px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  font-size: 11.5px;
  line-height: 16px;
  font-weight: 500;
}

.bf-node-delete {
  position: absolute;
  z-index: 30;
  top: 30px;
  right: 8px;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: rgba(255,255,255,.94);
  color: #999;
  box-shadow: 0 0 0 1px rgba(0,0,0,.06);
  opacity: 0;
  pointer-events: none;
  cursor: pointer;
  transition:
    opacity .15s ease,
    color .15s ease,
    background .15s ease,
    box-shadow .15s ease;
}

.bf-node-wrap:hover .bf-node-delete,
.bf-node-wrap:focus-within .bf-node-delete {
  opacity: 1;
  pointer-events: auto;
}

.bf-node-delete:hover {
  color: #dc2626;
  background: #fff;
  box-shadow:
    0 1px 3px rgba(0,0,0,.10),
    0 0 0 1px rgba(220,38,38,.16);
}

.bf-node-delete:focus-visible {
  opacity: 1;
  pointer-events: auto;
  outline: 2px solid rgba(220,38,38,.18);
  outline-offset: 2px;
}

.bf-node-wrap:not(:has(.bf-kind-pill)) .bf-node-delete {
  top: 8px;
}

.bf-card {
  width: 100%;
  overflow: visible;
  border: 0;
  border-radius: 12px;
  background: var(--bf-background);
  color: var(--bf-fg-4);
  box-shadow: var(--bf-shadow-2);
  text-align: left;
  outline: none;
  cursor: grab;
  transition: box-shadow .15s ease;
}

.bf-card:hover {
  box-shadow: var(--bf-shadow-3);
}

.bf-card:active {
  cursor: grabbing;
}

.bf-card-selected {
  box-shadow: 0 0 0 1.5px var(--bf-purple), 0 2px 10px rgba(0,0,0,.045);
}

.bf-step-body {
  min-height: 76px;
  padding: 12px;
  display: flex;
  align-items: center;
  gap: 11px;
}

.bf-step-icon {
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  border-radius: 9px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.bf-step-copy {
  min-width: 0;
  display: block;
}

.bf-step-title {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--bf-fg-4);
  font-size: 13px;
  line-height: 17px;
  font-weight: 600;
}

.bf-step-caption {
  display: block;
  margin-top: 2px;
  color: var(--bf-fg-2);
  font-size: 12px;
  line-height: 16px;
}

.bf-message-select-area {
  padding: 0 12px 12px 59px;
}

.bf-wait-config {
  padding: 0 12px 12px 59px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.bf-wait-input {
  width: 72px;
  height: 34px;
  padding: 0 10px;
  border: 0;
  border-radius: 8px;
  outline: none;
  background: var(--bf-bg-2);
  color: var(--bf-fg-4);
  box-shadow: inset 0 0 0 1px var(--bf-bg-a1);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
}

.bf-wait-input:focus {
  background: var(--bf-background);
  box-shadow:
    inset 0 0 0 1px #b5b3f9,
    0 0 0 2px #f1f1fe;
}

.bf-wait-unit-wrap {
  position: relative;
  flex: 1;
}

.bf-wait-unit-button {
  width: 100%;
  height: 34px;
  padding: 0 10px;
  border: 0;
  border-radius: 8px;
  background: var(--bf-bg-2);
  color: var(--bf-fg-4);
  box-shadow: inset 0 0 0 1px var(--bf-bg-a1);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.bf-wait-unit-button[aria-expanded="true"] {
  background: var(--bf-background);
  box-shadow:
    inset 0 0 0 1px #b5b3f9,
    0 0 0 2px #f1f1fe;
}

.bf-wait-unit-menu {
  position: absolute;
  z-index: 100010;
  left: 0;
  top: calc(100% + 6px);
  width: 100%;
  min-width: 118px;
  padding: 5px;
  border-radius: 10px;
  background: #fff;
  color: var(--bf-fg-4);
  box-shadow:
    0 1px 3px rgba(0,0,0,.08),
    0 8px 18px rgba(0,0,0,.08),
    0 0 0 1px rgba(0,0,0,.06);
}

.bf-wait-unit-option {
  width: 100%;
  height: 32px;
  padding: 0 9px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--bf-fg-4);
  display: flex;
  align-items: center;
  justify-content: space-between;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
}

.bf-wait-unit-option:hover {
  background: var(--bf-bg-a1);
}

.bf-message-select-button {
  width: 100%;
  height: 34px;
  padding: 0 9px 0 10px;
  border: 0;
  border-radius: 8px;
  background: var(--bf-bg-2);
  color: var(--bf-fg-4);
  box-shadow: inset 0 0 0 1px var(--bf-bg-a1);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font: inherit;
  font-size: 12px;
  line-height: 16px;
  font-weight: 500;
  cursor: pointer;
  transition: background .15s ease, box-shadow .15s ease;
}

.bf-message-select-button:hover {
  background: var(--bf-bg-3);
}

.bf-message-select-button[aria-expanded="true"] {
  background: var(--bf-background);
  box-shadow:
    inset 0 0 0 1px #b5b3f9,
    0 0 0 2px #f1f1fe;
}

.bf-message-select-left {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 7px;
}

.bf-message-select-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bf-message-select-button svg {
  flex: 0 0 auto;
  color: var(--bf-fg-2);
}

.bf-condition {
  position: relative;
  z-index: 1;
  width: 100%;
  overflow: visible;
  border-radius: 12px;
  background: var(--bf-background);
  box-shadow: var(--bf-shadow-2);
}

.bf-condition-body {
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.bf-condition-row {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 7px;
}

.bf-condition-label {
  width: 30px;
  flex-shrink: 0;
  color: var(--bf-fg-2);
  font-size: 12.5px;
}

.bf-source-chip {
  height: 24px;
  padding: 0 7px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: var(--bf-background);
  color: var(--bf-fg-4);
  box-shadow: var(--bf-shadow-1);
  font-size: 12px;
  font-weight: 500;
}

.bf-select-wrap {
  position: relative;
  z-index: 2;
  min-width: 0;
  display: inline-flex;
}

.bf-select-wrap:has(.bf-select[aria-expanded="true"]) {
  z-index: 100010;
}

.bf-select {
  height: 24px;
  min-width: 0;
  padding: 0 7px;
  border: 0;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: var(--bf-bg-a1);
  color: var(--bf-fg-4);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.bf-select:hover,
.bf-select-open {
  background: var(--bf-bg-a2);
}

.bf-menu {
  position: absolute;
  left: 0;
  bottom: calc(100% + 7px);
  z-index: 100010;
  width: 220px;
  min-width: 8rem;
  padding: 5px;
  overflow: hidden;
  border-radius: 12px;
  background: var(--bf-background);
  color: var(--bf-fg-2);
  box-shadow: var(--bf-shadow-3);
  transform-origin: bottom left;
}

.bf-menu-right {
  left: auto;
  right: 0;
  transform-origin: bottom right;
}

.bf-menu-item {
  position: relative;
  width: 100%;
  min-height: 32px;
  padding: 6px 8px;
  border: 0;
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  background: transparent;
  color: var(--bf-fg-4);
  font-size: 14px;
  line-height: 20px;
  font-weight: 500;
  text-align: left;
  cursor: default;
  user-select: none;
  outline: none;
}

.bf-menu-item:hover {
  background: var(--bf-bg-a1);
}

.bf-menu-check {
  color: var(--bf-fg-2);
}

/* Saved-message picker — mirrors the compact Visitors command dropdown. */
.bf-node-wrap:has(.bf-message-picker) {
  z-index: 100000 !important;
}

.bf-node-wrap[data-message-picker-open="true"] .bf-card {
  position: relative;
  z-index: 1;
}

.bf-node-wrap[data-message-picker-open="true"] .bf-message-picker {
  z-index: 100010;
}

.bf-message-picker {
  position: absolute;
  z-index: 100020;
  top: calc(100% + 8px);
  left: 50%;
  width: 340px;
  overflow: hidden;
  border-radius: 12px;
  background: var(--bf-background);
  color: var(--bf-fg-2);
  box-shadow: var(--bf-shadow-3);
  transform: translateX(-50%);
  transform-origin: top center;
}

.bf-message-picker-up {
  top: auto;
  bottom: calc(100% + 8px);
  transform-origin: bottom center;
}

.bf-message-picker-head {
  height: 38px;
  padding: 8px 10px 5px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.bf-message-picker-title {
  color: var(--bf-fg-2);
  font-size: 12px;
  line-height: 18px;
  font-weight: 500;
}

.bf-message-picker-count {
  color: var(--bf-fg-1);
  font-size: 11px;
  line-height: 16px;
  font-weight: 500;
}

.bf-message-search-wrap {
  position: relative;
  padding: 0 8px 6px;
}

.bf-message-search-icon {
  position: absolute;
  z-index: 1;
  left: 18px;
  top: 50%;
  color: var(--bf-fg-1);
  pointer-events: none;
  transform: translateY(-62%);
}

.bf-message-search {
  width: 100%;
  height: 32px;
  padding: 0 10px 0 30px;
  border: 0;
  border-radius: 8px;
  outline: 2px solid transparent;
  background: #f5f5f5;
  color: var(--bf-fg-4);
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  font-weight: 500;
  transition: outline-color .15s ease, box-shadow .15s ease, background .15s ease;
}

.bf-message-search::placeholder {
  color: var(--bf-fg-1);
}

.bf-message-search:focus {
  background: var(--bf-background);
  outline-color: var(--bf-purple);
  box-shadow: 0 0 0 2px #dad9fc;
}

.bf-message-list {
  max-height: 278px;
  overflow-x: hidden;
  overflow-y: auto;
  padding: 2px 5px 5px;
  scrollbar-width: none;
}

.bf-message-list::-webkit-scrollbar {
  display: none;
}

.bf-message-item {
  width: 100%;
  min-height: 54px;
  padding: 7px 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--bf-fg-4);
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr) 16px;
  column-gap: 8px;
  align-items: start;
  text-align: left;
  font: inherit;
  cursor: pointer;
  outline: none;
}

.bf-message-item:hover,
.bf-message-item[data-selected="true"] {
  background: var(--bf-bg-a1);
}

.bf-message-item-icon {
  width: 20px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--bf-fg-2);
}

.bf-message-item-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.bf-message-item-name {
  overflow: hidden;
  color: var(--bf-fg-4);
  font-size: 13px;
  line-height: 18px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bf-message-item-body {
  overflow: hidden;
  color: var(--bf-fg-2);
  font-size: 11px;
  line-height: 15px;
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bf-message-item-check {
  width: 16px;
  height: 20px;
  color: var(--bf-fg-2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.bf-message-empty {
  padding: 18px 14px 20px;
  color: var(--bf-fg-2);
  font-size: 12px;
  line-height: 18px;
  text-align: center;
}

.bf-handle {
  flex-shrink: 0;
  color: var(--bf-fg-1);
}

.bf-edge-label {
  position: absolute;
  z-index: 2;
  padding: 2px 6px;
  border-radius: 5px;
  background: var(--bf-background);
  color: var(--bf-fg-2);
  box-shadow: var(--bf-shadow-1);
  font-size: 10.5px;
  line-height: 15px;
  pointer-events: none;
}


.bf-add-wrap {
  position: absolute;
  z-index: 20;
  transform: translate(-50%, -50%);
}

/* Only the + whose menu is actually open gets lifted. */
.bf-add-wrap:has(.bf-add-menu) {
  z-index: 90000;
}

.bf-add-button {
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid var(--bf-line);
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--bf-background);
  color: var(--bf-fg-2);
  box-shadow: var(--bf-shadow-1);
  cursor: pointer;
  transition:
    color .15s ease,
    border-color .15s ease,
    box-shadow .15s ease,
    transform .15s ease;
}

.bf-add-button:hover,
.bf-add-button[data-open="true"] {
  color: var(--bf-fg-4);
  border-color: var(--bf-line-strong);
  box-shadow: var(--bf-shadow-2);
  transform: scale(1.04);
}

.bf-add-button svg {
  pointer-events: none;
}

.bf-add-menu {
  position: absolute;
  left: 50%;
  top: calc(100% + 7px);
  z-index: 100020;
  width: 220px;
  min-width: 8rem;
  padding: 5px;
  overflow: visible;
  border-radius: 12px;
  background: var(--bf-background);
  color: var(--bf-fg-2);
  box-shadow: var(--bf-shadow-3);
  transform: translateX(-50%);
  transform-origin: top center;
}

.bf-add-menu-up {
  top: auto;
  bottom: calc(100% + 7px);
  transform-origin: bottom center;
}


.bf-add-menu-title,
.bf-menu-title {
  padding: 6px 8px 4px;
  color: var(--bf-fg-2);
  font-size: 14px;
  line-height: 20px;
  font-weight: 500;
}

.bf-add-menu-item {
  position: relative;
  width: 100%;
  min-height: 32px;
  padding: 6px 8px;
  border: 0;
  border-radius: 6px;
  display: flex;
  align-items: center;
  gap: 8px;
  background: transparent;
  color: var(--bf-fg-4);
  text-align: left;
  cursor: pointer;
  user-select: none;
  outline: none;
}

.bf-add-menu-item:hover {
  background: var(--bf-bg-a1);
}

.bf-add-menu-icon {
  width: 18px;
  height: 18px;
  flex-shrink: 0;

  display: inline-flex;
  align-items: center;
  justify-content: center;

  border: 0;
  border-radius: 0;
  background: transparent;

  color: #858585;
}

.bf-add-menu-icon svg {
  width: 18px;
  height: 18px;
  stroke-width: 1.9;
}

.bf-add-menu-copy {
  min-width: 0;
  display: flex;
  align-items: center;
}

.bf-add-menu-label {
  font-size: 14px;
  line-height: 20px;
  font-weight: 500;
}

.bf-add-menu-sub {
  position: absolute;
  left: calc(100% + 8px);
  top: 50%;
  z-index: 100030;

  display: none;

  width: max-content;
  max-width: 240px;
  padding: 7px 9px;

  transform: translateY(-50%);

  border-radius: 8px;
  background: var(--bf-background);
  color: var(--bf-fg-3);
  box-shadow: var(--bf-shadow-3);

  font-size: 12px;
  line-height: 16px;
  font-weight: 400;
  white-space: nowrap;

  pointer-events: none;
}

.bf-add-menu-item:hover .bf-add-menu-sub,
.bf-add-menu-item:focus-visible .bf-add-menu-sub {
  display: block;
}


.bf-branch-add {
  position: absolute;
  z-index: 20;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
}

.bf-branch-add:has(.bf-add-menu) {
  z-index: 90000;
}

.bf-branch-label {
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--bf-background);
  color: var(--bf-fg-2);
  box-shadow: var(--bf-shadow-1);
  font-size: 10.5px;
  line-height: 20px;
  font-weight: 500;
  pointer-events: none;
}

.bf-leaf-add {
  position: absolute;
  z-index: 20;
  transform: translateX(-50%);
}

.bf-leaf-add:has(.bf-add-menu) {
  z-index: 90000;
}


/* Automation library — same UI rhythm as the existing Bantico Leads page */
.bf-library-page {
  min-height:100dvh;
  width:100%;
  background:var(--bf-background);
  color:var(--bf-fg-3);
}

.bf-library-root {
  position:relative;
  display:flex;
  min-height:100dvh;
  flex-direction:column;
}

.bf-library-heading {
  width:100%;
  display:flex;
  justify-content:center;
  align-items:center;
  flex-direction:column;
  padding-top:54px;
  gap:4px;
}

.bf-library-heading h1 {
  margin:0;
  color:var(--bf-fg-4);
  font-size:24px;
  line-height:32px;
  font-weight:500;
  letter-spacing:-.025em;
}

.bf-library-heading p {
  margin:0;
  color:var(--bf-fg-3);
  font-size:14px;
  line-height:20px;
}

.bf-library-body {
  display:flex;
  flex:1;
  flex-direction:column;
  gap:24px;
  width:100%;
  padding-top:48px;
  padding-bottom:48px;
}

.bf-library-controls-shell {
  width:100%;
  max-width:48rem;
  margin-inline:auto;
  padding:0 20px;
  display:flex;
  flex-direction:column;
  gap:24px;
}

.bf-library-controls-row {
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:16px;
}

.bf-library-search-wrap {
  position:relative;
  width:100%;
  max-width:288px;
}

.bf-library-search-icon {
  position:absolute;
  left:10px;
  top:50%;
  transform:translateY(-50%);
  color:var(--bf-fg-2);
  pointer-events:none;
  z-index:5;
}

.bf-library-search {
  width:100%;
  height:32px;
  padding:0 12px 0 32px;
  border-radius:8px;
  background:#f5f5f5;
  color:var(--bf-fg-4);
  outline:2px solid transparent;
  border:0;
  font:inherit;
  font-size:14px;
  font-weight:500;
  transition:all .15s;
}

.bf-library-search::placeholder {
  color:var(--bf-fg-1);
}

.bf-library-search:focus {
  outline-color:var(--bf-purple);
  box-shadow:0 0 0 2px #dad9fc;
}

.bf-library-controls-right {
  width:100%;
  display:flex;
  align-items:center;
  justify-content:flex-end;
  gap:16px;
}

.bf-new-flow-button {
  height:32px;
  padding:0 10px;
  border:0;
  border-radius:999px;
  background:var(--bf-background);
  color:var(--bf-fg-4);
  box-shadow:0px 1px 1px rgba(0,0,0,.08),0px 0px 0px 1px rgba(0,0,0,.05);
  display:inline-flex;
  align-items:center;
  justify-content:center;
  gap:7px;
  font:inherit;
  font-size:14px;
  line-height:1;
  font-weight:500;
  cursor:pointer;
  transition:all .15s;
}

.bf-new-flow-button:hover {
  box-shadow:0px 1px 1px rgba(0,0,0,.12),0px 0px 0px 1px rgba(0,0,0,.10);
}

.bf-new-flow-button:active {
  transform:scale(.99);
}

/* Same list proportions as Outreach leads */
.bf-flow-list-root {
  display:flex;
  flex-direction:column;
  gap:32px;
  overflow-x:clip;
}

.bf-flow-list-section {
  display:flex;
  flex-direction:column;
}

.bf-flow-section-header {
  display:flex;
  flex-direction:column;
  align-items:center;
  margin-bottom:-1px;
}

.bf-flow-section-header-inner {
  width:100%;
  max-width:48rem;
  margin-inline:auto;
  padding:8px 20px;
  border-bottom:1px solid var(--bf-bg-a1);
  color:var(--bf-fg-2);
  font-size:14px;
  font-weight:500;
}

.bf-flow-row {
  position:relative;
  width:100%;
  height:40px;
  padding:0;
  border:0;
  background:transparent;
  display:flex;
  align-items:center;
  justify-content:center;
  cursor:pointer;
  outline:none;
  font:inherit;
  text-align:left;
  transition:background-color .12s ease;
}

.bf-flow-row:hover,
.bf-flow-row:focus-visible,
.bf-flow-row:focus-within {
  background:transparent;
  outline:none;
}

.bf-flow-row:hover .bf-flow-row-inner,
.bf-flow-row:focus-visible .bf-flow-row-inner,
.bf-flow-row:focus-within .bf-flow-row-inner {
  background:#f5f5f5;
}

.bf-flow-row-inner {
  position:relative;
  z-index:10;
  width:100%;
  height:100%;
  max-width:48rem;
  margin-inline:auto;
  padding:0 20px;
  display:flex;
  align-items:center;
  justify-content:center;
  gap:16px;
  overflow:hidden;
  border-radius:6px;
  transition:background-color .12s ease;
}

.bf-flow-primary {
  display:flex;
  flex:1;
  min-width:0;
  align-items:center;
  gap:8px;
  overflow:hidden;
}

.bf-flow-icon-wrap {
  width:16px;
  height:16px;
  display:flex;
  align-items:center;
  justify-content:center;
  flex-shrink:0;
  color:var(--bf-fg-2);
}

.bf-flow-name-wrap {
  flex:1;
  min-width:0;
  display:flex;
  align-items:center;
  gap:4px;
  overflow:hidden;
}

.bf-flow-name {
  margin:0;
  color:var(--bf-fg-4);
  font-size:14px;
  font-weight:500;
  white-space:nowrap;
  overflow:hidden;
  text-overflow:ellipsis;
}

.bf-flow-row:hover .bf-flow-name,
.bf-flow-row:focus-visible .bf-flow-name,
.bf-flow-row:focus-within .bf-flow-name {
  text-decoration:underline;
  text-underline-offset:2px;
}

.bf-flow-source-column {
  display:flex;
  flex:1;
  align-items:center;
  position:relative;
}

.bf-flow-source-pill {
  max-width:100%;
  height:24px;
  display:inline-flex;
  align-items:center;
  gap:5px;
  padding:0 9px 0 7px;
  border-radius:999px;
  background:var(--bf-background);
  border:1px solid rgba(24,25,37,.10);
  background-clip:padding-box;
  color:var(--bf-fg-4);
  font-size:12px;
  white-space:nowrap;
}

.bf-flow-status-column {
  width:80px;
  flex-shrink:0;
  color:var(--bf-fg-2);
  font-size:13px;
  font-weight:500;
  white-space:nowrap;
  overflow:hidden;
  text-overflow:ellipsis;
}

.bf-flow-status-column.active {
  color:var(--bf-green);
}

.bf-flow-time-column {
  width:62px;
  flex-shrink:0;
  text-align:right;
  color:var(--bf-fg-2);
  font-size:13px;
  white-space:nowrap;
}

.bf-flow-empty {
  width:100%;
  max-width:48rem;
  margin-inline:auto;
  padding:48px 20px;
  color:var(--bf-fg-2);
  font-size:14px;
  text-align:center;
}

.bf-editor-toolbar {
  position:absolute;
  z-index:200000;
  top:16px;
  left:16px;
  display:flex;
  align-items:center;
  gap:10px;
  pointer-events:none;
}

.bf-back-button {
  height:32px;
  padding:0 10px 0 8px;
  border:0;
  border-radius:999px;
  background:var(--bf-background);
  color:var(--bf-fg-4);
  box-shadow:var(--bf-shadow-2);
  display:inline-flex;
  align-items:center;
  gap:6px;
  font:inherit;
  font-size:13px;
  line-height:1;
  font-weight:500;
  cursor:pointer;
  pointer-events:auto;
  transition:box-shadow .15s ease,transform .15s ease;
}

.bf-back-button:hover {
  box-shadow:var(--bf-shadow-3);
}

.bf-back-button:active {
  transform:scale(.99);
}

.bf-editor-flow-name {
  max-width:280px;
  height:30px;
  padding:0 10px;
  border-radius:999px;
  background:rgba(255,255,255,.92);
  color:var(--bf-fg-2);
  box-shadow:0 0 0 1px var(--bf-bg-a1);
  backdrop-filter:blur(8px);
  -webkit-backdrop-filter:blur(8px);
  display:inline-flex;
  align-items:center;
  overflow:hidden;
  font-size:12px;
  line-height:1;
  font-weight:500;
  text-overflow:ellipsis;
  white-space:nowrap;
  pointer-events:none;
}

/* Global stacking order:
   normal nodes < + controls < open add menus < any node-owned dropdown/picker.
   When a node owns an open overlay, lift the entire node stacking context too. */

@media (max-width: 760px) {
  .bf-canvas {
    min-height: 100dvh;
  }

  .bf-library-controls-shell {
    padding-inline:16px;
  }

  .bf-library-controls-row {
    gap:10px;
  }

  .bf-library-search-wrap {
    max-width:none;
    flex:1;
  }

  .bf-flow-source-column {
    display:none;
  }

  .bf-flow-status-column {
    width:68px;
  }

  .bf-editor-flow-name {
    display:none;
  }
}
`;

function mix(hue: string, pct: number, base = "#fff") {
  return `color-mix(in srgb, ${hue} ${pct}%, ${base})`;
}

function Chevron() {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M20 6L9 17l-5-5" />
    </svg>
  );
}

function formatWaitTitle(
  value: number | undefined,
  unit: StepNode["waitUnit"],
) {
  const safeValue = Math.max(1, Number.isFinite(value) ? Number(value) : 2);
  const safeUnit = unit ?? "days";

  const labels = {
    minutes: safeValue === 1 ? "minute" : "minutes",
    hours: safeValue === 1 ? "hour" : "hours",
    days: safeValue === 1 ? "day" : "days",
  };

  return `Wait ${safeValue} ${labels[safeUnit]}`;
}

function Handle() {
  return (
    <svg width="10" height="16" viewBox="0 0 10 16" className="bf-handle">
      {[3, 8, 13].flatMap((y) => [
        <circle key={`l${y}`} cx="3" cy={y} r="1.1" fill="currentColor" />,
        <circle key={`r${y}`} cx="7.5" cy={y} r="1.1" fill="currentColor" />,
      ])}
    </svg>
  );
}

function StepIcon({
  type,
  size = 17,
}: {
  type: NonNullable<StepNode["icon"]>;
  size?: number;
}) {
  if (type === "message") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <path
          d="M5 5.5h14v10H9l-4 3v-13Z"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (type === "wait") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.5" />
        <path
          d="M12 7.5V12l3 2"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (type === "stop") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <path
          d="m6.5 12 3.2 3.2 7.8-7.8"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <path
        d="M13.2 2.8 5.8 13h5l-1 8.2L18.2 10h-5l0-7.2Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Menu({
  label,
  items,
  value,
  align = "left",
  onPick,
}: {
  label: string;
  items: string[];
  value: string;
  align?: "left" | "right";
  onPick: (value: string) => void;
}) {
  return (
    <div className={`bf-menu ${align === "right" ? "bf-menu-right" : ""}`}>
      <div className="bf-menu-title">{label}</div>
      {items.map((item) => (
        <button
          key={item}
          type="button"
          className="bf-menu-item"
          onClick={() => onPick(item)}
        >
          <span>{item}</span>
          <span className={item === value ? "bf-menu-check" : ""}>
            {item === value ? <CheckIcon /> : null}
          </span>
        </button>
      ))}
    </div>
  );
}

function SelectChip({
  id,
  label,
  value,
  items,
  open,
  align,
  onToggle,
  onPick,
}: {
  id: string;
  label: string;
  value: string;
  items: string[];
  open: boolean;
  align?: "left" | "right";
  onToggle: (id: string) => void;
  onPick: (id: string, value: string) => void;
}) {
  return (
    <span className="bf-select-wrap" data-flow-ui>
      <button
        type="button"
        className={`bf-select ${open ? "bf-select-open" : ""}`}
        onClick={() => onToggle(id)}
        aria-expanded={open}
      >
        <span>{value}</span>
        <Chevron />
      </button>

      {open ? (
        <Menu
          label={label}
          items={items}
          value={value}
          align={align}
          onPick={(next) => onPick(id, next)}
        />
      ) : null}
    </span>
  );
}

type AddStepKind = "message" | "wait" | "condition" | "stop";

function AddStepDropdownIcon({
  kind,
}: {
  kind: AddStepKind;
}) {
  const props = {
    size: 18,
    strokeWidth: 1.9,
  };

  if (kind === "message") {
    return <MessageSquare {...props} />;
  }

  if (kind === "wait") {
    return <Clock {...props} />;
  }

  if (kind === "condition") {
    return <GitBranch {...props} />;
  }

  return <OctagonPause {...props} />;
}

function AddStepMenu({
  onPick,
  placement = "down",
}: {
  onPick: (kind: AddStepKind) => void;
  placement?: "down" | "up";
}) {
  const items: Array<{
    kind: AddStepKind;
    label: string;
    sub: string;
    hue: string;
  }> = [
    {
      kind: "message",
      label: "Send message",
      sub: "AI, template, or exact copy",
      hue: GREEN,
    },
    {
      kind: "wait",
      label: "Wait",
      sub: "Pause before the next step",
      hue: GRAY,
    },
    {
      kind: "condition",
      label: "If / Else",
      sub: "Branch based on a condition",
      hue: AMBER,
    },
    {
      kind: "stop",
      label: "Stop automation",
      sub: "End this branch",
      hue: GREEN,
    },
  ];

  return (
    <div
      className={`bf-add-menu ${
        placement === "up" ? "bf-add-menu-up" : ""
      }`}
      data-flow-ui
    >
      <div className="bf-add-menu-title">Add step</div>

      {items.map((item) => (
        <button
          key={item.kind}
          type="button"
          className="bf-add-menu-item"
          title={item.sub}
          aria-label={`${item.label} — ${item.sub}`}
          onClick={() => onPick(item.kind)}
        >
          <span className="bf-add-menu-icon" aria-hidden="true">
            <AddStepDropdownIcon kind={item.kind} />
          </span>

          <span className="bf-add-menu-copy">
            <span className="bf-add-menu-label">{item.label}</span>
            <span className="bf-add-menu-sub">{item.sub}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

function ConditionBody({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;

    const close = (event: PointerEvent) => {
      if (!(event.target as Element).closest("[data-flow-ui]")) {
        setOpen(null);
      }
    };

    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  const toggle = (id: string) =>
    setOpen((current) => (current === id ? null : id));

  const pick = (_id: string, nextValue: string) => {
    onChange(nextValue);
    setOpen(null);
  };

  return (
    <div className="bf-condition-body">
      <div className="bf-condition-row">
        <Handle />
        <span className="bf-condition-label">If</span>
        <span className="bf-source-chip">prospect</span>
        <SelectChip
          id="status"
          label="Condition"
          value={value}
          items={[
            "has replied",
            "has not replied",
            "answered yes",
            "answered no",
            "asked why",
            "is interested",
          ]}
          open={open === "status"}
          onToggle={toggle}
          onPick={pick}
        />
      </div>
    </div>
  );
}

function MessagePicker({
  messages,
  selectedId,
  query,
  placement = "down",
  onQueryChange,
  onPick,
}: {
  messages: SavedMessage[];
  selectedId?: string;
  query: string;
  placement?: "down" | "up";
  onQueryChange: (value: string) => void;
  onPick: (message: SavedMessage) => void;
}) {
  const normalized = query.trim().toLowerCase();
  const filtered = normalized
    ? messages.filter(
        (message) =>
          message.name.toLowerCase().includes(normalized) ||
          message.body.toLowerCase().includes(normalized),
      )
    : messages;

  return (
    <div
      className={`bf-message-picker ${
        placement === "up" ? "bf-message-picker-up" : ""
      }`}
      data-flow-ui
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="bf-message-picker-head">
        <span className="bf-message-picker-title">Choose message</span>
        <span className="bf-message-picker-count">
          {messages.length} saved
        </span>
      </div>

      <div className="bf-message-search-wrap">
        <Search
          className="bf-message-search-icon"
          size={14}
          strokeWidth={1.5}
          aria-hidden="true"
        />
        <input
          className="bf-message-search"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder="Search messages..."
          aria-label="Search saved messages"
          autoFocus
        />
      </div>

      <div className="bf-message-list">
        {filtered.map((message) => {
          const active = message.id === selectedId;

          return (
            <button
              key={message.id}
              type="button"
              className="bf-message-item"
              data-selected={active}
              onClick={() => onPick(message)}
            >
              <span className="bf-message-item-icon" aria-hidden="true">
                <MessageSquare size={15} strokeWidth={1.6} />
              </span>

              <span className="bf-message-item-copy">
                <span className="bf-message-item-name">{message.name}</span>
                <span className="bf-message-item-body">{message.body}</span>
              </span>

              <span className="bf-message-item-check">
                {active ? <CheckIcon /> : null}
              </span>
            </button>
          );
        })}

        {filtered.length === 0 ? (
          <div className="bf-message-empty">
            {messages.length === 0
              ? "No saved messages yet. Create one in Messages first."
              : "No messages match your search."}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function StepBody({
  node,
}: {
  node: StepNode;
}) {
  const hue = node.hue ?? PURPLE;

  return (
    <div className="bf-step-body">
      <span
        className="bf-step-icon"
        style={{
          background: mix(hue, 12),
          color: hue,
          boxShadow: `0 0 0 1px ${mix(hue, 20)}`,
        }}
      >
        <StepIcon type={node.icon ?? "trigger"} />
      </span>

      <span className="bf-step-copy">
        <span className="bf-step-title">{node.title}</span>
        <span className="bf-step-caption">{node.caption}</span>
      </span>
    </div>
  );
}

export default function BanticoAutomationFlowPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const flowId =
    typeof params?.id === "string" ? decodeURIComponent(params.id) : "";

  const initialSteps = DEFAULT_STEPS;
  const initialEdges = DEFAULT_EDGES;

  const canvasRef = useRef<HTMLDivElement>(null);
  const nodeRefs = useRef(new Map<string, HTMLElement>());
  const skipNextFlowAutosave = useRef(false);

  const [flowHydrated, setFlowHydrated] = useState(false);
  const [workspaceContext, setWorkspaceContext] =
    useState<BanticoWorkspaceContext | null>(null);
  const [flowName, setFlowName] = useState("Automation");
  const [flowStatus, setFlowStatus] =
    useState<AutomationFlowRecord["status"]>("draft");

  const [steps, setSteps] = useState<StepNode[]>(() =>
    cloneSteps(initialSteps),
  );
  const [edges, setEdges] = useState<Edge[]>(() =>
    cloneEdges(initialEdges),
  );
  const [addMenu, setAddMenu] = useState<
    | { type: "edge"; from: string; to: string }
    | { type: "leaf"; from: string }
    | { type: "branch"; from: string; label: "Yes" | "No" }
    | null
  >(null);
  const [openWaitUnitNodeId, setOpenWaitUnitNodeId] = useState<string | null>(null);

  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(0);
  const [heights, setHeights] =
    useState<Record<string, number>>(EST_H);
  const [selected, setSelected] = useState<string | null>(null);
  const [savedMessages, setSavedMessages] = useState<SavedMessage[]>([]);
  const [messageSelections, setMessageSelections] = useState<
    Record<string, string>
  >({});
  const [messagePickerNodeId, setMessagePickerNodeId] =
    useState<string | null>(null);
  const [messageSearch, setMessageSearch] = useState("");

  const [offsets, setOffsets] = useState<
    Record<string, { dx: number; dy: number }>
  >({});

  const drag = useRef<{
    id: string;
    startX: number;
    startY: number;
    baseDx: number;
    baseDy: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    if (!flowId) return;

    let cancelled = false;

    const unsubscribeAuth = onAuthStateChanged(
      auth,
      (user) => {
        if (!user) {
          router.replace("/automation");
          return;
        }

        setFlowHydrated(false);

        void resolveWorkspaceContext(user)
          .then(async (context) => {
            if (cancelled) return;

            setWorkspaceContext(context);

            const flowRef = doc(
              db,
              "Organisation",
              context.organisationId,
              "WorkSpace",
              context.workspaceId,
              "AutomationFlows",
              flowId,
            );

            let snapshot = await getDoc(flowRef);

            /*
             * Preserve the flow the user already built before Firebase
             * was connected. If this flow only exists in localStorage,
             * migrate it once into the workspace AutomationFlows collection.
             */
            if (!snapshot.exists() && typeof window !== "undefined") {
              try {
                const raw = window.localStorage.getItem(
                  FLOW_LIBRARY_STORAGE_KEY,
                );
                const parsed: unknown = raw ? JSON.parse(raw) : [];

                const legacyFlow = Array.isArray(parsed)
                  ? parsed
                      .map(normalizeFlowRecord)
                      .filter(
                        (
                          flow,
                        ): flow is AutomationFlowRecord =>
                          flow !== null,
                      )
                      .find((flow) => flow.id === flowId)
                  : undefined;

                if (legacyFlow) {
                  await setDoc(
                    flowRef,
                    {
                      id: legacyFlow.id,
                      name: legacyFlow.name,
                      status: legacyFlow.status,
                      active: legacyFlow.status === "active",
                      steps: cloneSteps(legacyFlow.steps),
                      edges: cloneEdges(legacyFlow.edges),
                      messageSelections: {
                        ...legacyFlow.messageSelections,
                      },
                      updatedAtMs: legacyFlow.updatedAt,
                      updatedAt: serverTimestamp(),
                      migratedFromLocalStorage: true,
                    },
                    { merge: true },
                  );

                  snapshot = await getDoc(flowRef);
                }
              } catch (error) {
                console.error(
                  "[Bantico Flow] Could not migrate legacy flow:",
                  error,
                );
              }
            }

            if (cancelled) return;

            if (!snapshot.exists()) {
              router.replace("/automation");
              return;
            }

            const flow = normalizeFlowRecord({
              ...snapshot.data(),
              id: snapshot.id,
            });

            if (!flow) {
              router.replace("/automation");
              return;
            }

            skipNextFlowAutosave.current = true;
            setFlowName(flow.name);
            setFlowStatus(flow.status);
            setSteps(cloneSteps(flow.steps));
            setEdges(cloneEdges(flow.edges));
            setMessageSelections({ ...flow.messageSelections });
            setOffsets({});
            setSelected(null);
            setAddMenu(null);
            setMessagePickerNodeId(null);
            setMessageSearch("");
            setZoom(1);
            setFlowHydrated(true);
          })
          .catch((error) => {
            if (cancelled) return;

            console.error(
              "[Bantico Flow] Could not load flow from Firebase:",
              error,
            );
            router.replace("/automation");
          });
      },
    );

    return () => {
      cancelled = true;
      unsubscribeAuth();
    };
  }, [flowId, router]);

  useEffect(() => {
    if (!workspaceContext || !flowId) {
      setSavedMessages([]);
      return;
    }

    const messagesRef = collection(
      db,
      "Organisation",
      workspaceContext.organisationId,
      "WorkSpace",
      workspaceContext.workspaceId,
      "AutomationFlows",
      flowId,
      "Messages",
    );

    return onSnapshot(
      messagesRef,
      (snapshot) => {
        const nextMessages = snapshot.docs
          .map((messageDocument) => {
            const data =
              messageDocument.data() as Record<string, unknown>;

            const name =
              (typeof data.name === "string" && data.name.trim()) ||
              (typeof data.title === "string" && data.title.trim()) ||
              "Untitled message";

            const bodyCandidate = [
              data.body,
              data.message,
              data.text,
              data.content,
            ].find(
              (value) =>
                typeof value === "string" && value.trim().length > 0,
            );

            const rawContext =
              typeof data.context === "string"
                ? data.context.trim().toLowerCase()
                : "";

            const context:
              | "post"
              | "comment"
              | "reply"
              | "follow-up" =
              rawContext === "comment" ||
              rawContext === "reply" ||
              rawContext === "follow-up"
                ? rawContext
                : "post";

            const rawType =
              typeof data.type === "string"
                ? data.type.trim().toLowerCase()
                : "";

            const type: "outreach" | "conversation" =
              rawType === "conversation" ||
              context === "reply" ||
              context === "follow-up"
                ? "conversation"
                : "outreach";

            return {
              id: messageDocument.id,
              name,
              body:
                typeof bodyCandidate === "string"
                  ? bodyCandidate.trim()
                  : "",
              type,
              context,
              updatedAt:
                firestoreMillis(data.updatedAt) ||
                firestoreMillis(data.createdAt),
            } satisfies SavedMessage;
          })
          .filter((message) => Boolean(message.body))
          .sort((first, second) =>
            first.name.localeCompare(second.name),
          );

        setSavedMessages(nextMessages);
      },
      (error) => {
        console.error(
          "[Bantico Flow] Could not load Messages from Firebase:",
          error,
        );
        setSavedMessages([]);
      },
    );
  }, [
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
    flowId,
  ]);

  useEffect(() => {
    if (!messagePickerNodeId) return;

    const closePicker = (event: PointerEvent) => {
      if (!(event.target as Element).closest("[data-flow-ui]")) {
        setMessagePickerNodeId(null);
        setMessageSearch("");
      }
    };

    document.addEventListener("pointerdown", closePicker);
    return () => document.removeEventListener("pointerdown", closePicker);
  }, [messagePickerNodeId]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const measure = () => {
      setWidth(canvas.clientWidth);

      setHeights((previous) => {
        const next = { ...previous };
        let changed = false;

        nodeRefs.current.forEach((element, id) => {
          const height = element.offsetHeight;

          if (
            height &&
            Math.abs(height - (next[id] ?? 0)) > 0.5
          ) {
            next[id] = height;
            changed = true;
          }
        });

        return changed ? next : previous;
      });
    };

    measure();

    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    nodeRefs.current.forEach((element) => observer.observe(element));

    return () => observer.disconnect();
  }, [flowHydrated]);

  const goBackToAutomations = () => {
    setMessagePickerNodeId(null);
    setMessageSearch("");
    setAddMenu(null);
    setSelected(null);
    router.push("/automation");
  };

  useEffect(() => {
    if (
      !flowHydrated ||
      !flowId ||
      !workspaceContext
    ) {
      return;
    }

    if (skipNextFlowAutosave.current) {
      skipNextFlowAutosave.current = false;
      return;
    }

    const timeout = window.setTimeout(() => {
      const flowRef = doc(
        db,
        "Organisation",
        workspaceContext.organisationId,
        "WorkSpace",
        workspaceContext.workspaceId,
        "AutomationFlows",
        flowId,
      );

      void setDoc(
        flowRef,
        {
          id: flowId,
          name: flowName,
          status: flowStatus,
          active: flowStatus === "active",
          steps: cloneSteps(steps),
          edges: cloneEdges(edges),
          messageSelections: {
            ...messageSelections,
          },
          updatedAtMs: Date.now(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      ).catch((error) => {
        console.error(
          "[Bantico Flow] Could not autosave flow to Firebase:",
          error,
        );
      });
    }, 350);

    return () => {
      window.clearTimeout(timeout);
    };
  }, [
    steps,
    edges,
    messageSelections,
    flowHydrated,
    flowId,
    flowName,
    flowStatus,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  const rows = [...new Set(steps.map((node) => node.row))].sort(
    (a, b) => a - b,
  );

  const rowHeights = rows.map((row) =>
    Math.max(
      ...steps
        .filter((node) => node.row === row)
        .map((node) => heights[node.id] ?? 90),
    ),
  );

  const rowY: number[] = [];

  rows.forEach((_, index) => {
    rowY[index] =
      index === 0
        ? PAD_Y
        : rowY[index - 1] + rowHeights[index - 1] + ROW_GAP;
  });

  const canvasHeight =
    rowY[rows.length - 1] +
    rowHeights[rows.length - 1] +
    PAD_Y;

  // Extra workspace below the last node keeps leaf + menus fully reachable.
  const stageHeight = Math.max(canvasHeight + 260, 760);
  const canvasWidth = width || 760;

  const place = (node: StepNode) => {
    const nodeWidth = Math.min(node.w, canvasWidth * 0.9);
    const offset = offsets[node.id];

    return {
      w: nodeWidth,
      cx: node.x * canvasWidth + (offset?.dx ?? 0),
      top:
        rowY[rows.indexOf(node.row)] +
        (offset?.dy ?? 0),
    };
  };

  const anchors = (node: StepNode) => {
    const { cx, top } = place(node);

    return {
      top: {
        x: cx,
        y: top + (node.kind ? PILL_OFFSET : 0),
      },
      bottom: {
        x: cx,
        y: top + (heights[node.id] ?? 90),
      },
    };
  };

  const bezier = (edge: Edge) => {
    const fromNode = steps.find((node) => node.id === edge.from);
    const toNode = steps.find((node) => node.id === edge.to);

    if (!fromNode || !toNode) return "";

    const from = anchors(fromNode).bottom;
    const to = anchors(toNode).top;

    const vertical = Math.abs(to.y - from.y);
    const control = Math.min(Math.max(vertical * 0.52, 26), 88);

    return `M ${from.x} ${from.y}
      C ${from.x} ${from.y + control},
        ${to.x} ${to.y - control},
        ${to.x} ${to.y}`;
  };

  const edgeLabelPosition = (edge: Edge) => {
    const fromNode = steps.find((node) => node.id === edge.from);
    const toNode = steps.find((node) => node.id === edge.to);

    if (!fromNode || !toNode) return { left: 0, top: 0 };

    const from = anchors(fromNode).bottom;
    const to = anchors(toNode).top;

    return {
      left: (from.x + to.x) / 2,
      top: (from.y + to.y) / 2 - 10,
    };
  };

  const isLit = (edge: Edge) =>
    selected === edge.from || selected === edge.to;

  const onPointerDown =
    (node: StepNode) =>
    (event: React.PointerEvent<HTMLDivElement>) => {
      if ((event.target as Element).closest("[data-flow-ui]")) return;

      const offset = offsets[node.id];

      drag.current = {
        id: node.id,
        startX: event.clientX,
        startY: event.clientY,
        baseDx: offset?.dx ?? 0,
        baseDy: offset?.dy ?? 0,
        moved: false,
      };

      event.currentTarget.setPointerCapture(event.pointerId);
    };

  const onPointerMove =
    (node: StepNode) =>
    (event: React.PointerEvent<HTMLDivElement>) => {
      const current = drag.current;

      if (!current || current.id !== node.id) return;

      const dx =
        current.baseDx +
        (event.clientX - current.startX) / zoom;
      const dy =
        current.baseDy +
        (event.clientY - current.startY) / zoom;

      if (
        !current.moved &&
        Math.hypot(
          dx - current.baseDx,
          dy - current.baseDy,
        ) < 3
      ) {
        return;
      }

      current.moved = true;

      const { w } = place(node);
      const h = heights[node.id] ?? 90;
      const baseCx = node.x * canvasWidth;
      const baseTop = rowY[rows.indexOf(node.row)];

      const cx = Math.min(
        Math.max(baseCx + dx, w / 2 + 8),
        canvasWidth - w / 2 - 8,
      );

      const top = Math.min(
        Math.max(baseTop + dy, 8),
        stageHeight - h - 8,
      );

      setOffsets((previous) => ({
        ...previous,
        [node.id]: {
          dx: cx - baseCx,
          dy: top - baseTop,
        },
      }));
    };

  const onPointerUp =
    (node: StepNode) => () => {
      const current = drag.current;

      if (current?.id === node.id) {
        if (current.moved) {
          setTimeout(() => {
            drag.current = null;
          }, 0);
        } else {
          drag.current = null;
        }
      }
    };

  const wasDragged = () => drag.current?.moved === true;

  const selectedMessageForNode = (nodeId: string) => {
    const messageId = messageSelections[nodeId];
    return savedMessages.find((message) => message.id === messageId);
  };

  const toggleMessagePicker = (nodeId: string) => {
    setMessageSearch("");
    setMessagePickerNodeId((current) =>
      current === nodeId ? null : nodeId,
    );
  };

  const pickMessageForNode = (
    nodeId: string,
    message: SavedMessage,
  ) => {
    setMessageSelections((current) => ({
      ...current,
      [nodeId]: message.id,
    }));

    setMessagePickerNodeId(null);
    setMessageSearch("");
  };

  const makeNode = (
    kind: AddStepKind,
    row: number,
    x: number,
  ): StepNode => {
    const id = `${kind}-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 7)}`;

    if (kind === "condition") {
      return {
        id,
        row,
        x,
        w: 390,
        kind: { label: "If / Else", hue: AMBER },
        condition: true,
        conditionValue: "has replied",
      };
    }

    if (kind === "wait") {
      return {
        id,
        row,
        x,
        w: 318,
        kind: { label: "Wait", hue: GRAY },
        hue: GRAY,
        icon: "wait",
        title: "Wait 2 days",
        caption: "Choose how long to pause",
        waitValue: 2,
        waitUnit: "days",
      };
    }

    if (kind === "stop") {
      return {
        id,
        row,
        x,
        w: 300,
        kind: { label: "Stop", hue: GREEN },
        hue: GREEN,
        icon: "stop",
        title: "Stop automation",
        caption: "End this branch",
      };
    }

    return {
      id,
      row,
      x,
      w: 318,
      kind: { label: "Action", hue: GREEN },
      hue: GREEN,
      icon: "message",
      title: "Send message",
      caption: "AI, template, or your exact message",
    };
  };

  const addStep = (kind: AddStepKind) => {
    if (!addMenu) return;

    if (addMenu.type === "edge") {
      const fromNode = steps.find(
        (node) => node.id === addMenu.from,
      );
      const toNode = steps.find(
        (node) => node.id === addMenu.to,
      );

      if (!fromNode || !toNode) return;

      const originalEdge = edges.find(
        (edge) =>
          edge.from === addMenu.from &&
          edge.to === addMenu.to,
      );

      const insertRow = toNode.row;
      const newX = (fromNode.x + toNode.x) / 2;
      const inserted = makeNode(kind, insertRow, newX);

      // Shift everything at/below the destination down one row,
      // then insert the new step between the two connected nodes.
      setSteps((current) => [
        ...current.map((node) =>
          node.row >= insertRow
            ? { ...node, row: node.row + 1 }
            : node,
        ),
        inserted,
      ]);

      setEdges((current) => [
        ...current.filter(
          (edge) =>
            !(
              edge.from === addMenu.from &&
              edge.to === addMenu.to
            ),
        ),
        {
          from: addMenu.from,
          to: inserted.id,
          // Keep Yes/No on the segment leaving the If/Else node.
          label: originalEdge?.label,
        },
        { from: inserted.id, to: addMenu.to },
      ]);
    } else if (addMenu.type === "branch") {
      const fromNode = steps.find(
        (node) => node.id === addMenu.from,
      );

      if (!fromNode) return;

      const nextRow =
        Math.max(
          fromNode.row + 1,
          ...steps.map((node) => node.row),
        );

      // Yes goes left, No goes right. If one side already exists, keep
      // both branches visually separated and aligned on the same row.
      const branchX =
        addMenu.label === "Yes"
          ? Math.max(0.22, fromNode.x - 0.2)
          : Math.min(0.78, fromNode.x + 0.2);

      const inserted = makeNode(kind, nextRow, branchX);

      setSteps((current) => [...current, inserted]);
      setEdges((current) => [
        ...current,
        {
          from: addMenu.from,
          to: inserted.id,
          label: addMenu.label,
        },
      ]);
    } else {
      const fromNode = steps.find(
        (node) => node.id === addMenu.from,
      );

      if (!fromNode) return;

      const nextRow =
        Math.max(...steps.map((node) => node.row)) + 1;
      const inserted = makeNode(
        kind,
        nextRow,
        fromNode.x,
      );

      setSteps((current) => [...current, inserted]);
      setEdges((current) => [
        ...current,
        { from: addMenu.from, to: inserted.id },
      ]);
    }

    setAddMenu(null);
  };

  const deleteStep = (nodeId: string) => {
    // The trigger is the root of the workflow and should always remain.
    if (nodeId === "trigger") return;

    const nodeToDelete = steps.find((node) => node.id === nodeId);
    if (!nodeToDelete) return;

    const incomingEdges = edges.filter((edge) => edge.to === nodeId);
    const outgoingEdges = edges.filter((edge) => edge.from === nodeId);

    /*
     * Reconnect the workflow around the deleted node.
     *
     * Example:
     * A -> Wait -> B
     * becomes:
     * A -> B
     *
     * For an If / Else node, its outgoing branch labels are preserved so
     * deleting the condition does not silently destroy both branches.
     */
    const bridgedEdges: Edge[] = [];

    for (const incoming of incomingEdges) {
      for (const outgoing of outgoingEdges) {
        if (incoming.from === outgoing.to) continue;

        bridgedEdges.push({
          from: incoming.from,
          to: outgoing.to,
          label: outgoing.label ?? incoming.label,
        });
      }
    }

    setEdges((current) => {
      const remaining = current.filter(
        (edge) => edge.from !== nodeId && edge.to !== nodeId,
      );

      const next = [...remaining];

      for (const edge of bridgedEdges) {
        const duplicate = next.some(
          (candidate) =>
            candidate.from === edge.from &&
            candidate.to === edge.to &&
            candidate.label === edge.label,
        );

        if (!duplicate) {
          next.push(edge);
        }
      }

      return next;
    });

    setSteps((current) => {
      const remaining = current.filter((node) => node.id !== nodeId);

      // Close the visual gap only when the deleted node was the final node
      // occupying its row. This keeps parallel branches aligned.
      const rowStillUsed = remaining.some(
        (node) => node.row === nodeToDelete.row,
      );

      if (rowStillUsed) {
        return remaining;
      }

      return remaining.map((node) =>
        node.row > nodeToDelete.row
          ? { ...node, row: node.row - 1 }
          : node,
      );
    });

    setMessageSelections((current) => {
      if (!(nodeId in current)) return current;

      const next = { ...current };
      delete next[nodeId];
      return next;
    });

    setOffsets((current) => {
      if (!(nodeId in current)) return current;

      const next = { ...current };
      delete next[nodeId];
      return next;
    });

    setHeights((current) => {
      if (!(nodeId in current)) return current;

      const next = { ...current };
      delete next[nodeId];
      return next;
    });

    nodeRefs.current.delete(nodeId);

    setSelected((current) =>
      current === nodeId ? null : current,
    );

    setMessagePickerNodeId((current) =>
      current === nodeId ? null : current,
    );

    setMessageSearch("");
    setAddMenu(null);
  };

  const edgePlusPosition = (edge: Edge) => {
    const fromNode = steps.find(
      (node) => node.id === edge.from,
    );
    const toNode = steps.find(
      (node) => node.id === edge.to,
    );

    if (!fromNode || !toNode) return null;

    const from = anchors(fromNode).bottom;
    const to = anchors(toNode).top;

    return {
      left: (from.x + to.x) / 2,
      top: (from.y + to.y) / 2,
    };
  };

  const leafNodes = steps.filter(
    (node) =>
      !node.condition &&
      !edges.some((edge) => edge.from === node.id) &&
      node.icon !== "stop",
  );

  const conditionBranches = steps
    .filter((node) => node.condition)
    .flatMap((node) => {
      const existingLabels = new Set(
        edges
          .filter((edge) => edge.from === node.id)
          .map((edge) => edge.label),
      );

      return (["Yes", "No"] as const)
        .filter((label) => !existingLabels.has(label))
        .map((label) => ({ node, label }));
    });

  if (!flowHydrated) {
    return (
      <>
        <style dangerouslySetInnerHTML={{ __html: flowCss }} />
        <div
          className="bf-root"
          style={{ minHeight: "100dvh", background: "#fff" }}
        />
      </>
    );
  }

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: flowCss }} />

      <div className="bf-root">
        <div className="bf-editor-toolbar" data-flow-ui>
          <button
            type="button"
            className="bf-back-button"
            onClick={goBackToAutomations}
          >
            <ArrowLeft size={14} strokeWidth={1.7} />
            Flows
          </button>

          <span className="bf-editor-flow-name">
            {flowName}
          </span>
        </div>

        <div
          ref={canvasRef}
          className="bf-canvas"
        >
          <div className="bf-zoom-controls" data-flow-ui>
            <button
              type="button"
              className="bf-zoom-button"
              aria-label="Zoom in"
              disabled={zoom >= 1.5}
              onClick={() =>
                setZoom((current) =>
                  Math.min(1.5, Number((current + 0.1).toFixed(2))),
                )
              }
            >
              <Plus size={18} strokeWidth={1.8} />
            </button>

            <button
              type="button"
              className="bf-zoom-button"
              aria-label="Zoom out"
              disabled={zoom <= 0.6}
              onClick={() =>
                setZoom((current) =>
                  Math.max(0.6, Number((current - 0.1).toFixed(2))),
                )
              }
            >
              <Minus size={18} strokeWidth={1.8} />
            </button>
          </div>

          <div
            className="bf-stage"
            style={{
              width: canvasWidth,
              height: stageHeight,
              zoom,
            }}
          >
          <svg
            width={canvasWidth}
            height={stageHeight}
            style={{
              position: "absolute",
              inset: 0,
              pointerEvents: "none",
            }}
          >
            {edges.map((edge) => (
              <path
                key={`${edge.from}-${edge.to}`}
                d={bezier(edge)}
                fill="none"
                stroke={
                  isLit(edge)
                    ? "var(--bf-purple)"
                    : "var(--bf-line-strong)"
                }
                strokeWidth="1.25"
                style={{ transition: "stroke .15s ease" }}
              />
            ))}
          </svg>

          {edges
            .filter((edge) => edge.label)
            .map((edge) => {
              const position = edgeLabelPosition(edge);

              return (
                <span
                  key={`label-${edge.from}-${edge.to}`}
                  className="bf-edge-label"
                  style={{
                    left: position.left,
                    top: position.top,
                    transform: "translateX(-50%)",
                  }}
                >
                  {edge.label}
                </span>
              );
            })}

          {edges.map((edge) => {
            const position = edgePlusPosition(edge);

            if (!position) return null;

            const isOpen =
              addMenu?.type === "edge" &&
              addMenu.from === edge.from &&
              addMenu.to === edge.to;

            return (
              <div
                key={`add-${edge.from}-${edge.to}`}
                className="bf-add-wrap"
                style={{
                  left: position.left,
                  top: position.top,
                }}
                data-flow-ui
              >
                <button
                  type="button"
                  className="bf-add-button"
                  data-open={isOpen}
                  aria-label="Add workflow step"
                  aria-expanded={isOpen}
                  onClick={() =>
                    setAddMenu(
                      isOpen
                        ? null
                        : {
                            type: "edge",
                            from: edge.from,
                            to: edge.to,
                          },
                    )
                  }
                >
                  <PlusIcon />
                </button>

                {isOpen ? (
                  <AddStepMenu onPick={addStep} />
                ) : null}
              </div>
            );
          })}

          {conditionBranches.map(({ node, label }) => {
            const anchor = anchors(node).bottom;
            const branchOffset = label === "Yes" ? -92 : 92;
            const isOpen =
              addMenu?.type === "branch" &&
              addMenu.from === node.id &&
              addMenu.label === label;

            return (
              <div
                key={`branch-add-${node.id}-${label}`}
                className="bf-branch-add"
                style={{
                  left: anchor.x + branchOffset,
                  top: anchor.y + 28,
                }}
                data-flow-ui
              >
                <span className="bf-branch-label">{label}</span>

                <button
                  type="button"
                  className="bf-add-button"
                  data-open={isOpen}
                  aria-label={`Add ${label} branch step`}
                  aria-expanded={isOpen}
                  onClick={() =>
                    setAddMenu(
                      isOpen
                        ? null
                        : {
                            type: "branch",
                            from: node.id,
                            label,
                          },
                    )
                  }
                >
                  <PlusIcon />
                </button>

                {isOpen ? (
                  <AddStepMenu onPick={addStep} />
                ) : null}
              </div>
            );
          })}

          {leafNodes.map((node) => {
            const anchor = anchors(node).bottom;
            const isOpen =
              addMenu?.type === "leaf" &&
              addMenu.from === node.id;

            return (
              <div
                key={`leaf-add-${node.id}`}
                className="bf-leaf-add"
                style={{
                  left: anchor.x,
                  top: anchor.y + 28,
                }}
                data-flow-ui
              >
                <button
                  type="button"
                  className="bf-add-button"
                  data-open={isOpen}
                  aria-label="Add next workflow step"
                  aria-expanded={isOpen}
                  onClick={() =>
                    setAddMenu(
                      isOpen
                        ? null
                        : {
                            type: "leaf",
                            from: node.id,
                          },
                    )
                  }
                >
                  <PlusIcon />
                </button>

                {isOpen ? (
                  <AddStepMenu onPick={addStep} placement="up" />
                ) : null}
              </div>
            );
          })}

          {steps.map((node) => {
            const { w, cx, top } = place(node);
            const active = selected === node.id;

            return (
              <div
                key={node.id}
                ref={(element) => {
                  if (element) {
                    nodeRefs.current.set(node.id, element);
                  } else {
                    nodeRefs.current.delete(node.id);
                  }
                }}
                className="bf-node-wrap"
                data-message-picker-open={
                  messagePickerNodeId === node.id ? "true" : "false"
                }
                onPointerDown={onPointerDown(node)}
                onPointerMove={onPointerMove(node)}
                onPointerUp={onPointerUp(node)}
                style={{
                  left: cx,
                  top,
                  width: w,
                  zIndex:
                    messagePickerNodeId === node.id
                      ? 100000
                      : drag.current?.id === node.id
                        ? 1000
                        : 3,
                }}
              >
                {node.id !== "trigger" ? (
                  <button
                    type="button"
                    className="bf-node-delete"
                    data-flow-ui
                    aria-label={`Delete ${node.title ?? node.kind?.label ?? "step"}`}
                    title="Delete step"
                    onPointerDown={(event) => {
                      event.stopPropagation();
                    }}
                    onClick={(event) => {
                      event.stopPropagation();
                      deleteStep(node.id);
                    }}
                  >
                    <Trash2
                      size={14}
                      strokeWidth={1.7}
                      aria-hidden="true"
                    />
                  </button>
                ) : null}

                {node.kind ? (
                  <span
                    className="bf-kind-pill"
                    style={{
                      background: mix(
                        node.kind.hue,
                        14,
                        "var(--bf-page)",
                      ),
                      color: mix(
                        node.kind.hue,
                        80,
                        "var(--bf-fg-4)",
                      ),
                    }}
                  >
                    {node.kind.label}
                  </span>
                ) : null}

                {node.condition ? (
                  <div className="bf-condition">
                    <ConditionBody
                      value={node.conditionValue ?? "has replied"}
                      onChange={(conditionValue) => {
                        setSteps((current) =>
                          current.map((step) =>
                            step.id === node.id
                              ? { ...step, conditionValue }
                              : step,
                          ),
                        );
                      }}
                    />
                  </div>
                ) : (
                  <>
                    <div
                      className={`bf-card ${
                        active ? "bf-card-selected" : ""
                      }`}
                      role="button"
                      tabIndex={0}
                      aria-pressed={active}
                      onClick={(event) => {
                        if (
                          (event.target as Element).closest("[data-flow-ui]")
                        ) {
                          return;
                        }

                        if (wasDragged()) return;
                        setSelected(active ? null : node.id);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          setSelected(active ? null : node.id);
                        }
                      }}
                    >
                      <StepBody node={node} />

                      {node.icon === "wait" ? (
                        <div className="bf-wait-config" data-flow-ui>
                          <input
                            className="bf-wait-input"
                            type="number"
                            min={1}
                            step={1}
                            value={node.waitValue ?? 2}
                            aria-label="Wait duration"
                            onPointerDown={(event) => event.stopPropagation()}
                            onClick={(event) => event.stopPropagation()}
                            onChange={(event) => {
                              const nextValue = Math.max(
                                1,
                                Number.parseInt(event.target.value || "1", 10) || 1,
                              );

                              setSteps((current) =>
                                current.map((step) =>
                                  step.id === node.id
                                    ? {
                                        ...step,
                                        waitValue: nextValue,
                                        waitUnit: step.waitUnit ?? "days",
                                        title: formatWaitTitle(
                                          nextValue,
                                          step.waitUnit ?? "days",
                                        ),
                                      }
                                    : step,
                                ),
                              );
                            }}
                          />

                          <div className="bf-wait-unit-wrap">
                            <button
                              type="button"
                              className="bf-wait-unit-button"
                              aria-label="Wait unit"
                              aria-expanded={openWaitUnitNodeId === node.id}
                              onPointerDown={(event) => event.stopPropagation()}
                              onClick={(event) => {
                                event.stopPropagation();
                                setOpenWaitUnitNodeId((current) =>
                                  current === node.id ? null : node.id,
                                );
                              }}
                            >
                              <span>
                                {(node.waitUnit ?? "days") === "minutes"
                                  ? "Minutes"
                                  : (node.waitUnit ?? "days") === "hours"
                                    ? "Hours"
                                    : "Days"}
                              </span>
                              <Chevron />
                            </button>

                            {openWaitUnitNodeId === node.id ? (
                              <div className="bf-wait-unit-menu" data-flow-ui>
                                {(
                                  [
                                    ["minutes", "Minutes"],
                                    ["hours", "Hours"],
                                    ["days", "Days"],
                                  ] as const
                                ).map(([value, label]) => (
                                  <button
                                    key={value}
                                    type="button"
                                    className="bf-wait-unit-option"
                                    onPointerDown={(event) => event.stopPropagation()}
                                    onClick={(event) => {
                                      event.stopPropagation();

                                      setSteps((current) =>
                                        current.map((step) =>
                                          step.id === node.id
                                            ? {
                                                ...step,
                                                waitValue: step.waitValue ?? 2,
                                                waitUnit: value,
                                                title: formatWaitTitle(
                                                  step.waitValue ?? 2,
                                                  value,
                                                ),
                                              }
                                            : step,
                                        ),
                                      );

                                      setOpenWaitUnitNodeId(null);
                                    }}
                                  >
                                    <span>{label}</span>
                                    {(node.waitUnit ?? "days") === value ? (
                                      <CheckIcon />
                                    ) : null}
                                  </button>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      ) : null}

                      {node.icon === "message" ? (
                        <div
                          className="bf-message-select-area"
                          data-flow-ui
                        >
                          <button
                            type="button"
                            className="bf-message-select-button"
                            aria-expanded={messagePickerNodeId === node.id}
                            onClick={(event) => {
                              event.stopPropagation();
                              toggleMessagePicker(node.id);
                            }}
                          >
                            <span className="bf-message-select-left">
                              <MessageSquare
                                size={14}
                                strokeWidth={1.6}
                                aria-hidden="true"
                              />
                              <span className="bf-message-select-label">
                                {selectedMessageForNode(node.id)?.name ??
                                  "Select message"}
                              </span>
                            </span>

                            <ChevronDown
                              size={14}
                              strokeWidth={1.6}
                              aria-hidden="true"
                            />
                          </button>
                        </div>
                      ) : null}
                    </div>

                    {node.icon === "message" &&
                    messagePickerNodeId === node.id ? (
                      <MessagePicker
                        messages={savedMessages}
                        selectedId={messageSelections[node.id]}
                        query={messageSearch}
                        placement={
                          node.id === "follow-up" ? "up" : "down"
                        }
                        onQueryChange={setMessageSearch}
                        onPick={(message) =>
                          pickMessageForNode(node.id, message)
                        }
                      />
                    ) : null}
                  </>
                )}
              </div>
            );
          })}
          </div>
        </div>
      </div>
    </>
  );
}