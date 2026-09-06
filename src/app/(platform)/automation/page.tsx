"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  deleteDoc,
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
import { EllipsisVertical, GitBranch, Plus, Search } from "lucide-react";
import CreateFlowModal from "./CreateFlowModal";
import DeleteFlowModal from "./DeleteFlowModal";

const PURPLE = "#918df6";
const GREEN = "#33c758";
const AMBER = "#ffa600";
const GRAY = "#999";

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
    // Browser storage should never block the Flows page.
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
      getWorkspaceRef(stored),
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
  --background:#fff;
  --bg-2:#f5f5f5;
  --fg-1:#b3b3b3;
  --fg-2:#999;
  --fg-3:#666;
  --fg-4:#181925;
  --bg-a1:#00000008;
  --green-4:#33c758;
  --purple-2:#dad9fc;
  --purple-4:#918df6;
  --default-font-family:"OpenRunde","Open Runde","Inter",sans-serif;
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
}

button,
input {
  font:inherit;
}

button {
  border:0;
}

svg {
  display:block;
}

.flows-page {
  min-height:100dvh;
  width:100%;
  background:var(--background);
  color:var(--fg-3);
  font-family:var(--default-font-family,ui-sans-serif,system-ui,sans-serif);
  letter-spacing:-.02em;
}

.flows-root {
  position:relative;
  display:flex;
  min-height:100dvh;
  flex-direction:column;
}

/* Exact same centered heading rhythm as your Leads page */
.flows-heading {
  width:100%;
  display:flex;
  justify-content:center;
  align-items:center;
  flex-direction:column;
  padding-top:54px;
  gap:4px;
}

.flows-heading h1 {
  margin:0;
  color:var(--fg-4);
  font-size:24px;
  line-height:32px;
  font-weight:500;
  letter-spacing:-.025em;
}

.flows-heading p {
  margin:0;
  color:var(--fg-3);
  font-size:14px;
  line-height:20px;
}

.flows-body {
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
  max-width:48rem;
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

.new-flow-button {
  height:32px;
  padding:0 10px;
  border-radius:999px;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  gap:7px;
  background:var(--background);
  color:var(--fg-4);
  box-shadow:0px 1px 1px rgba(0,0,0,.08),0px 0px 0px 1px rgba(0,0,0,.05);
  font-size:14px;
  font-weight:500;
  cursor:pointer;
  transition:all .15s;
}

.new-flow-button:hover {
  box-shadow:0px 1px 1px rgba(0,0,0,.12),0px 0px 0px 1px rgba(0,0,0,.10);
}

/* Exact same list proportions as your Leads UI */
.list-root {
  display:flex;
  flex-direction:column;
  gap:32px;
  overflow-x:clip;
}

.list-section {
  display:flex;
  flex-direction:column;
}

.section-header {
  display:flex;
  flex-direction:column;
  align-items:center;
  margin-bottom:-1px;
}

.section-header-inner {
  width:100%;
  max-width:48rem;
  margin-inline:auto;
  padding:8px 20px;
  border-bottom:1px solid var(--bg-a1);
  color:var(--fg-2);
  font-size:14px;
  font-weight:500;
}

.flow-row {
  position:relative;
  width:100%;
  height:40px;
  padding:0;
  display:flex;
  align-items:center;
  justify-content:center;
  background:transparent;
  cursor:pointer;
  outline:none;
  text-align:left;
  transition:background-color .12s ease;
}

.flow-row:hover,
.flow-row:focus-visible,
.flow-row:focus-within {
  background:transparent;
  outline:none;
}

.flow-row:hover .flow-row-inner,
.flow-row:focus-visible .flow-row-inner,
.flow-row:focus-within .flow-row-inner {
  background:#f5f5f5;
}

.flow-row-inner {
  position:relative;
  z-index:10;
  width:100%;
  height:100%;
  max-width:48rem;
  margin-inline:auto;
  padding:0 52px 0 20px;
  display:flex;
  align-items:center;
  justify-content:center;
  gap:16px;
  overflow:visible;
  border-radius:6px;
  transition:background-color .12s ease;
}

.flow-primary {
  display:flex;
  flex:1;
  min-width:0;
  align-items:center;
  gap:8px;
  overflow:hidden;
}

.flow-icon-wrap {
  width:16px;
  height:16px;
  display:flex;
  align-items:center;
  justify-content:center;
  flex-shrink:0;
  color:var(--fg-2);
}

.flow-name-wrap {
  flex:1;
  min-width:0;
  display:flex;
  align-items:center;
  overflow:hidden;
}

.flow-name {
  margin:0;
  color:var(--fg-4);
  font-size:14px;
  font-weight:500;
  white-space:nowrap;
  overflow:hidden;
  text-overflow:ellipsis;
}

.flow-row:hover .flow-name,
.flow-row:focus-visible .flow-name,
.flow-row:focus-within .flow-name {
  text-decoration:underline;
  text-underline-offset:2px;
}

.steps-column {
  display:flex;
  flex:1;
  align-items:center;
}

.steps-pill {
  height:24px;
  display:inline-flex;
  align-items:center;
  padding:0 9px;
  border-radius:999px;
  background:var(--background);
  border:1px solid rgba(24,25,37,.10);
  color:var(--fg-4);
  font-size:12px;
  white-space:nowrap;
}

.status-column {
  width:80px;
  flex-shrink:0;
  color:var(--fg-2);
  font-size:13px;
  font-weight:500;
  white-space:nowrap;
  overflow:hidden;
  text-overflow:ellipsis;
}

.status-column.active {
  color:var(--green-4);
}

.time-column {
  width:62px;
  flex-shrink:0;
  text-align:right;
  color:var(--fg-2);
  font-size:13px;
  white-space:nowrap;
}


.flow-actions {
  position:absolute;
  right:12px;
  top:50%;
  z-index:30;
  width:28px;
  height:28px;
  display:flex;
  align-items:center;
  justify-content:center;
  transform:translateY(-50%);
}

.flow-more-button {
  width:28px;
  height:28px;
  padding:0;
  border:0;
  border-radius:7px;
  background:transparent;
  color:#999;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  cursor:pointer;
  opacity:1;
  visibility:visible;
  transition:background .12s ease,color .12s ease;
}

.flow-more-button:hover {
  background:var(--bg-a1);
  color:var(--fg-4);
}

.empty-state {
  width:100%;
  max-width:48rem;
  margin-inline:auto;
  padding:48px 20px;
  color:var(--fg-2);
  font-size:14px;
  text-align:center;
}

@media (max-width:767px) {
  .controls-shell {
    padding-inline:16px;
  }

  .controls-row {
    gap:10px;
  }

  .search-wrap {
    max-width:none;
    flex:1;
  }

  .steps-column {
    display:none;
  }

  .status-column {
    width:68px;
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

function readFlows(): AutomationFlowRecord[] {
  if (typeof window === "undefined") return [];

  try {
    const raw = window.localStorage.getItem(FLOW_LIBRARY_STORAGE_KEY);
    if (!raw) return [];

    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    return parsed
      .map(normalizeFlowRecord)
      .filter((flow): flow is AutomationFlowRecord => flow !== null);
  } catch {
    return [];
  }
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

export default function AutomationPage() {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [flows, setFlows] = useState<AutomationFlowRecord[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [createFlowOpen, setCreateFlowOpen] = useState(false);
  const [workspaceContext, setWorkspaceContext] =
    useState<BanticoWorkspaceContext | null>(null);
  const [flowToDelete, setFlowToDelete] = useState<AutomationFlowRecord | null>(null);
  const [deleteFlowLoading, setDeleteFlowLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let unsubscribeFlows:
      | (() => void)
      | null = null;

    const unsubscribeAuth = onAuthStateChanged(
      auth,
      (user) => {
        if (!user) {
          setWorkspaceContext(null);
          setFlows([]);
          setHydrated(true);
          return;
        }

        setHydrated(false);

        void resolveWorkspaceContext(user)
          .then((context) => {
            if (cancelled) return;

            setWorkspaceContext(context);

            const flowsRef =
              getAutomationFlowsRef(context);

            console.debug(
              "[Bantico Flows] Reading canonical collection:",
              `/Organisation/${context.organisationId}/WorkSpace/${context.workspaceId}/AutomationFlows`,
            );

            let firstSnapshot = true;

            unsubscribeFlows = onSnapshot(
              flowsRef,
              (snapshot) => {
                /*
                 * One-time migration from the old browser-only flow library.
                 * Once migrated, remove that local cache so deleted Firebase
                 * flows cannot accidentally come back on a later reload.
                 */
                if (firstSnapshot) {
                  firstSnapshot = false;

                  if (snapshot.empty) {
                    const legacyFlows = readFlows();

                    if (legacyFlows.length > 0) {
                      void Promise.all(
                        legacyFlows.map((flow) =>
                          setDoc(
                            doc(flowsRef, flow.id),
                            {
                              id: flow.id,
                              name: flow.name,
                              status: flow.status,
                              active: flow.status === "active",
                              steps: cloneSteps(flow.steps),
                              edges: cloneEdges(flow.edges),
                              messageSelections: {
                                ...flow.messageSelections,
                              },
                              updatedAtMs: flow.updatedAt,
                              updatedAt: serverTimestamp(),
                              migratedFromLocalStorage: true,
                            },
                            { merge: true },
                          ),
                        ),
                      )
                        .then(() => {
                          try {
                            window.localStorage.removeItem(
                              FLOW_LIBRARY_STORAGE_KEY,
                            );
                          } catch {
                            // Migration cleanup should never block the page.
                          }
                        })
                        .catch((error) => {
                          console.error(
                            "[Bantico Flows] Could not migrate flows to Firebase:",
                            error,
                          );
                          setHydrated(true);
                        });

                      return;
                    }
                  }
                }

                const nextFlows = snapshot.docs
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
                      second.updatedAt - first.updatedAt,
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
          })
          .catch((error) => {
            if (cancelled) return;

            console.error(
              "[Bantico Flows] Could not resolve workspace:",
              error,
            );
            setWorkspaceContext(null);
            setFlows([]);
            setHydrated(true);
          });
      },
    );

    return () => {
      cancelled = true;
      unsubscribeAuth();

      if (unsubscribeFlows) {
        unsubscribeFlows();
      }
    };
  }, []);

  const filteredFlows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return flows;

    return flows.filter((flow) =>
      flow.name.toLowerCase().includes(q),
    );
  }, [flows, query]);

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

      <div className="flows-page">
        <div className="flows-root">
          <div className="flows-heading">
            <h1>Flows</h1>
            <p>
              {hydrated ? flows.length : 0}{" "}
              {(hydrated ? flows.length : 0) === 1
                ? "automation"
                : "automations"}
            </p>
          </div>

          <main className="flows-body">
            <div className="controls-shell">
              <div className="controls-row">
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
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder=""
                    aria-label="Search flows"
                  />
                </div>

                <div className="controls-right">
                  <button
                    type="button"
                    className="new-flow-button"
                    onClick={() => setCreateFlowOpen(true)}
                  >
                    <Plus size={14} strokeWidth={1.5} />
                    New flow
                  </button>
                </div>
              </div>
            </div>

            <div className="list-root">
              <section className="list-section">
                <div className="section-header">
                  <div className="section-header-inner">
                    Automations
                  </div>
                </div>

                {filteredFlows.map((flow) => (
                  <div
                    key={flow.id}
                    role="button"
                    tabIndex={0}
                    className="flow-row"
                    onClick={() => openFlow(flow)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        openFlow(flow);
                      }
                    }}
                  >
                    <div className="flow-row-inner">
                      <div className="flow-primary">
                        <span
                          className="flow-icon-wrap"
                          aria-hidden="true"
                        >
                          <GitBranch size={15} strokeWidth={1.6} />
                        </span>

                        <div className="flow-name-wrap">
                          <span className="flow-name">
                            {flow.name}
                          </span>
                        </div>
                      </div>

                      <div className="steps-column">
                        <span className="steps-pill">
                          {flow.steps.length} steps
                        </span>
                      </div>

                      <span
                        className={`status-column ${
                          flow.status === "active" ? "active" : ""
                        }`}
                      >
                        {flow.status === "active" ? "Active" : "Draft"}
                      </span>

                      <span className="time-column">
                        {formatFlowUpdatedAt(flow.updatedAt)}
                      </span>

                      <div
                        className="flow-actions"
                        onClick={(event) => event.stopPropagation()}
                        onPointerDown={(event) => event.stopPropagation()}
                      >
                        <button
                          type="button"
                          className="flow-more-button"
                          aria-label={`Delete ${flow.name}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            setFlowToDelete(flow);
                          }}
                        >
                          <EllipsisVertical size={17} strokeWidth={1.8} />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </section>

              {hydrated && filteredFlows.length === 0 ? (
                <div className="empty-state">No flows found</div>
              ) : null}
            </div>
          </main>
        </div>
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
