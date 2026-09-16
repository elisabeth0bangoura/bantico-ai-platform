"use client";

import { useEffect, useState } from "react";
import { Check, ChevronDown, X } from "lucide-react";
import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from "firebase/firestore";
import { onAuthStateChanged, type User } from "firebase/auth";
import { getFunctions, httpsCallable } from "firebase/functions";
import { auth, db } from "@/lib/firebaseClient";
import {
  identifyMixpanelUser,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";

type TaskCreationMode = "Suggested" | "Auto";

type TaskAutomationSettings = {
  taskCreationMode: TaskCreationMode;
  autoUpdateTasks: boolean;
  prompt: string;
};

type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};


type SyncRedditChatsResponse = {
  success?: boolean;
  conversationsFound?: number;
  conversationsSynced?: number;
  messagesSynced?: number;
};

type RunTaskAutoSettingsResponse = {
  success?: boolean;
  skipped?: boolean;
  reason?: string;
  chatId?: string;
  taskCreationMode?: TaskCreationMode;
  creationResult?: {
    created?: boolean;
    taskId?: string;
    suggestionId?: string;
    reason?: string;
  };
};

function taskSettingsTimestampMillis(value: unknown) {
  if (!value) return 0;

  if (value instanceof Date) return value.getTime();

  if (typeof value === "number") {
    return value < 10_000_000_000 ? value * 1000 : value;
  }

  if (typeof value === "string") {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) {
      return numeric < 10_000_000_000 ? numeric * 1000 : numeric;
    }

    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  if (typeof value === "object") {
    const timestamp = value as {
      seconds?: number;
      _seconds?: number;
      toMillis?: () => number;
      toDate?: () => Date;
    };

    if (typeof timestamp.toMillis === "function") {
      try {
        return timestamp.toMillis();
      } catch {
        // Continue through fallbacks.
      }
    }

    if (typeof timestamp.toDate === "function") {
      try {
        return timestamp.toDate().getTime();
      } catch {
        // Continue through fallbacks.
      }
    }

    const seconds = timestamp.seconds ?? timestamp._seconds;
    if (typeof seconds === "number") return seconds * 1000;
  }

  return 0;
}

async function refreshTaskAutomationFromReddit(
  context: BanticoWorkspaceContext,
) {
  const currentUser = auth.currentUser;

  if (!currentUser) {
    throw new Error(
      "You must be signed in to refresh Reddit task automation.",
    );
  }

  const functions = getFunctions(auth.app, "europe-west1");

  const syncRedditChatsFromZernio = httpsCallable<
    {
      organisationId: string;
      workspaceId: string;
    },
    SyncRedditChatsResponse
  >(
    functions,
    "syncRedditChatsFromZernio",
    { timeout: 900_000 },
  );

  // 1. Pull the newest Reddit/Zernio conversation state into the active
  // Organisation / WorkSpace. Those writes also trigger TaskAutoSettings
  // automatically for chats whose message state changed.
  await syncRedditChatsFromZernio({
    organisationId: context.organisationId,
    workspaceId: context.workspaceId,
  });

  const chatsRef = collection(
    db,
    "Organisation",
    context.organisationId,
    "WorkSpace",
    context.workspaceId,
    "redditChats",
  );

  let chatDocuments;

  try {
    // lastMessageAt is already written by the Reddit sync/webhook.
    const snapshot = await getDocs(
      query(
        chatsRef,
        orderBy("lastMessageAt", "desc"),
        limit(12),
      ),
    );
    chatDocuments = snapshot.docs;
  } catch {
    // Compatibility fallback for older chats that do not have lastMessageAt.
    const snapshot = await getDocs(
      query(chatsRef, limit(25)),
    );

    chatDocuments = [...snapshot.docs]
      .sort((first, second) => {
        const firstData = first.data() as Record<string, unknown>;
        const secondData = second.data() as Record<string, unknown>;

        const firstTime =
          taskSettingsTimestampMillis(firstData.lastMessageAt) ||
          taskSettingsTimestampMillis(firstData.updatedAt) ||
          taskSettingsTimestampMillis(firstData.syncedAt);

        const secondTime =
          taskSettingsTimestampMillis(secondData.lastMessageAt) ||
          taskSettingsTimestampMillis(secondData.updatedAt) ||
          taskSettingsTimestampMillis(secondData.syncedAt);

        return secondTime - firstTime;
      })
      .slice(0, 12);
  }

  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;

  const recentChats = chatDocuments
    .filter((chatDocument) => {
      const data = chatDocument.data() as Record<string, unknown>;
      const messageTime =
        taskSettingsTimestampMillis(data.lastMessageAt) ||
        taskSettingsTimestampMillis(data.updatedAt) ||
        taskSettingsTimestampMillis(data.syncedAt);

      // Keep old compatible documents with no usable timestamp, but never
      // intentionally backfill clearly stale conversations.
      return messageTime === 0 || messageTime >= cutoff;
    })
    .slice(0, 12);

  if (recentChats.length === 0) {
    return {
      synced: true,
      analyzed: 0,
    };
  }

  const runTaskAutoSettings = httpsCallable<
    {
      organisationId: string;
      workspaceId: string;
      chatId: string;
      force: boolean;
    },
    RunTaskAutoSettingsResponse
  >(
    functions,
    "runTaskAutoSettings",
    { timeout: 180_000 },
  );

  let analyzed = 0;

  // Keep callable concurrency intentionally small. A workspace can have many
  // chats and every analysis can invoke the AI model.
  for (let index = 0; index < recentChats.length; index += 3) {
    const group = recentChats.slice(index, index + 3);

    const results = await Promise.allSettled(
      group.map((chatDocument) =>
        runTaskAutoSettings({
          organisationId: context.organisationId,
          workspaceId: context.workspaceId,
          chatId: chatDocument.id,
          // A user explicitly changed Task settings. Re-evaluate recent
          // conversations even if the chat signature itself did not change.
          force: true,
        }),
      ),
    );

    analyzed += results.filter(
      (result) => result.status === "fulfilled",
    ).length;
  }

  return {
    synced: true,
    analyzed,
  };
}

const DEFAULT_TASK_PROMPT =
  "Suggest useful follow-up tasks based on conversations, relationship context, and recent activity.";

const DEFAULT_TASK_SETTINGS: TaskAutomationSettings = {
  taskCreationMode: "Suggested",
  autoUpdateTasks: false,
  prompt: DEFAULT_TASK_PROMPT,
};

const ORGANISATION_ID_KEY = "bantico.signup.organisationId";
const WORKSPACE_ID_KEY = "bantico.signup.workspaceId";
const SIGNUP_STORAGE_KEY = "bantico_signup_draft";

function cleanWorkspaceValue(value: unknown) {
  return String(value ?? "").trim();
}

function persistWorkspaceContext(context: BanticoWorkspaceContext) {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.setItem(
      ORGANISATION_ID_KEY,
      context.organisationId,
    );
    window.sessionStorage.setItem(
      WORKSPACE_ID_KEY,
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
    // Browser storage must never block Settings.
  }
}

function readStoredWorkspaceContext(): BanticoWorkspaceContext {
  if (typeof window === "undefined") {
    return { organisationId: "", workspaceId: "" };
  }

  let organisationId = "";
  let workspaceId = "";

  try {
    organisationId =
      window.sessionStorage.getItem(ORGANISATION_ID_KEY)?.trim() ||
      window.localStorage.getItem("banticoOrganisationId")?.trim() ||
      window.localStorage.getItem("organisationId")?.trim() ||
      "";

    workspaceId =
      window.sessionStorage.getItem(WORKSPACE_ID_KEY)?.trim() ||
      window.localStorage.getItem("bantico:selectedWorkspaceId")?.trim() ||
      window.localStorage.getItem("workspaceId")?.trim() ||
      "";

    if (!organisationId || !workspaceId) {
      const rawDraft = window.sessionStorage.getItem(SIGNUP_STORAGE_KEY);

      if (rawDraft) {
        const draft = JSON.parse(rawDraft) as {
          organisationId?: unknown;
          workspaceId?: unknown;
        };

        organisationId =
          organisationId || cleanWorkspaceValue(draft.organisationId);
        workspaceId =
          workspaceId || cleanWorkspaceValue(draft.workspaceId);
      }
    }
  } catch {
    // Ignore malformed browser storage.
  }

  return { organisationId, workspaceId };
}

async function resolveWorkspaceContext(
  user: User,
): Promise<BanticoWorkspaceContext> {
  const params =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search)
      : null;

  const urlOrganisationId =
    params?.get("organisationId")?.trim() ||
    params?.get("organizationId")?.trim() ||
    "";
  const urlWorkspaceId =
    params?.get("workspaceId")?.trim() ||
    params?.get("workspaceIdForReads")?.trim() ||
    params?.get("workSpaceId")?.trim() ||
    "";

  if (urlOrganisationId && urlWorkspaceId) {
    const workspaceSnapshot = await getDoc(
      doc(
        db,
        "Organisation",
        urlOrganisationId,
        "WorkSpace",
        urlWorkspaceId,
      ),
    );

    if (workspaceSnapshot.exists()) {
      const context = {
        organisationId: urlOrganisationId,
        workspaceId: urlWorkspaceId,
      };
      persistWorkspaceContext(context);
      return context;
    }
  }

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

  const ownedOrganisations = await getDocs(
    query(
      collection(db, "Organisation"),
      where("ownerUid", "==", user.uid),
      limit(10),
    ),
  );

  for (const organisationDocument of ownedOrganisations.docs) {
    const organisationId = organisationDocument.id;
    const organisationData =
      organisationDocument.data() as Record<string, unknown>;

    const currentWorkspaceId = cleanWorkspaceValue(
      organisationData.currentWorkspaceId,
    );

    if (currentWorkspaceId) {
      const workspaceSnapshot = await getDoc(
        doc(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
          currentWorkspaceId,
        ),
      );

      if (workspaceSnapshot.exists()) {
        const context = {
          organisationId,
          workspaceId: currentWorkspaceId,
        };
        persistWorkspaceContext(context);
        return context;
      }
    }

    const workspaces = await getDocs(
      query(
        collection(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
        ),
        limit(10),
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

  const memberMatches = await getDocs(
    query(
      collectionGroup(db, "People"),
      where("uid", "==", user.uid),
      limit(20),
    ),
  );

  for (const memberDocument of memberMatches.docs) {
    const data =
      memberDocument.data() as Record<string, unknown>;
    const status =
      cleanWorkspaceValue(data.status).toLowerCase();

    if (
      status === "inactive" ||
      status === "disabled" ||
      status === "removed"
    ) {
      continue;
    }

    const organisationId =
      cleanWorkspaceValue(data.organisationId) ||
      cleanWorkspaceValue(data.organizationId);
    const workspaceId =
      cleanWorkspaceValue(data.workspaceId) ||
      cleanWorkspaceValue(data.workSpaceId);

    if (!organisationId || !workspaceId) continue;

    const context = { organisationId, workspaceId };
    persistWorkspaceContext(context);
    return context;
  }

  throw new Error(
    "Your Bantico Organisation / WorkSpace could not be resolved.",
  );
}

function getTaskSettingsRef(context: BanticoWorkspaceContext) {
  return doc(
    db,
    "Organisation",
    context.organisationId,
    "WorkSpace",
    context.workspaceId,
    "settings",
    "tasks",
  );
}

function normalizeTaskCreationMode(value: unknown): TaskCreationMode {
  return value === "Auto" ? "Auto" : "Suggested";
}

function normalizeTaskSettings(value: unknown): TaskAutomationSettings {
  const data =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};

  return {
    taskCreationMode: normalizeTaskCreationMode(data.taskCreationMode),
    autoUpdateTasks: data.autoUpdateTasks === true,
    prompt:
      cleanWorkspaceValue(data.prompt) ||
      DEFAULT_TASK_PROMPT,
  };
}

function getErrorDetails(error: unknown) {
  if (error instanceof Error) {
    return {
      errorName: error.name || "Error",
      errorMessage: error.message || "Unknown error",
      errorStack: error.stack || "",
    };
  }

  return {
    errorName: "Error",
    errorMessage:
      typeof error === "string" ? error : "Unknown client error",
    errorStack: "",
  };
}

function reportClientError(
  error: unknown,
  context: string,
  properties: Record<string, unknown> = {},
) {
  const userId = cleanWorkspaceValue(properties.userId);
  if (userId) identifyMixpanelUser(userId);

  trackMixpanel("Client Error", {
    source: "settings_tasks",
    page: "settings_tasks",
    context,
    pathname:
      typeof window !== "undefined"
        ? window.location.pathname
        : "",
    ...getErrorDetails(error),
    ...properties,
  });
}

export default function TasksSettingsPage() {
  const [workspaceContext, setWorkspaceContext] =
    useState<BanticoWorkspaceContext | null>(null);
  const [userId, setUserId] = useState("");
  const [settings, setSettings] =
    useState<TaskAutomationSettings>(DEFAULT_TASK_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [backendRefreshing, setBackendRefreshing] = useState(false);
  const [error, setError] = useState("");

  const [modeOpen, setModeOpen] = useState(false);
  const [promptOpen, setPromptOpen] = useState(false);
  const [promptDraft, setPromptDraft] = useState(DEFAULT_TASK_PROMPT);

  useEffect(() => {
    let cancelled = false;

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (cancelled) return;

      setUserId(user?.uid || "");
      setWorkspaceContext(null);
      setLoading(true);
      setError("");

      if (!user) {
        setSettings(DEFAULT_TASK_SETTINGS);
        setPromptDraft(DEFAULT_TASK_PROMPT);
        setLoading(false);
        return;
      }

      identifyMixpanelUser(user.uid);

      try {
        const context = await resolveWorkspaceContext(user);
        if (cancelled) return;

        setWorkspaceContext(context);
      } catch (workspaceError) {
        if (cancelled) return;

        console.error(
          "Tasks Settings Organisation / WorkSpace could not be resolved:",
          workspaceError,
        );
        setError(
          workspaceError instanceof Error
            ? workspaceError.message
            : "Your Bantico workspace could not be loaded.",
        );
        setLoading(false);

        reportClientError(
          workspaceError,
          "task_settings_workspace_resolve",
          { userId: user.uid },
        );
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!workspaceContext || !userId) return;

    setLoading(true);

    const settingsRef = getTaskSettingsRef(workspaceContext);

    const unsubscribe = onSnapshot(
      settingsRef,
      (snapshot) => {
        if (!snapshot.exists()) {
          const defaults = DEFAULT_TASK_SETTINGS;

          setSettings(defaults);
          setPromptDraft(defaults.prompt);
          setLoading(false);

          void setDoc(
            settingsRef,
            {
              type: "task_automation_settings",
              backend: "TaskAutoSettings",
              platform: "reddit",
              sourceCollection: "redditChats",
              organisationId: workspaceContext.organisationId,
              workspaceId: workspaceContext.workspaceId,
              ...defaults,
              schemaVersion: 1,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
              updatedByUid: userId,
            },
            { merge: true },
          ).catch((seedError) => {
            reportClientError(
              seedError,
              "task_settings_seed",
              {
                userId,
                organisationId: workspaceContext.organisationId,
                workspaceId: workspaceContext.workspaceId,
              },
            );
          });

          return;
        }

        const nextSettings = normalizeTaskSettings(snapshot.data());

        setSettings(nextSettings);
        if (!promptOpen) {
          setPromptDraft(nextSettings.prompt);
        }
        setLoading(false);
        setError("");

        trackMixpanel("Task Settings Loaded", {
          userId,
          source: "settings_tasks",
          organisationId: workspaceContext.organisationId,
          workspaceId: workspaceContext.workspaceId,
          taskCreationMode: nextSettings.taskCreationMode,
          autoUpdateTasks: nextSettings.autoUpdateTasks,
          firestorePath: snapshot.ref.path,
        });
      },
      (settingsError) => {
        console.error("Could not load task settings:", settingsError);
        setLoading(false);
        setError("Task settings could not be loaded.");

        reportClientError(
          settingsError,
          "task_settings_load",
          {
            userId,
            organisationId: workspaceContext.organisationId,
            workspaceId: workspaceContext.workspaceId,
          },
        );
      },
    );

    return unsubscribe;
  }, [workspaceContext, userId, promptOpen]);

  async function persistSettings(
    nextSettings: TaskAutomationSettings,
    eventName: string,
  ) {
    if (!workspaceContext || !userId || saving) return false;

    const previousSettings = settings;
    setSettings(nextSettings);
    setSaving(true);
    setError("");

    try {
      await setDoc(
        getTaskSettingsRef(workspaceContext),
        {
          type: "task_automation_settings",
          backend: "TaskAutoSettings",
          platform: "reddit",
          sourceCollection: "redditChats",
          organisationId: workspaceContext.organisationId,
          workspaceId: workspaceContext.workspaceId,
          ...nextSettings,
          schemaVersion: 1,
          updatedAt: serverTimestamp(),
          updatedByUid: userId,
        },
        { merge: true },
      );

      trackMixpanel(eventName, {
        userId,
        source: "settings_tasks",
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        taskCreationMode: nextSettings.taskCreationMode,
        autoUpdateTasks: nextSettings.autoUpdateTasks,
      });

      // Persist first, then connect the setting to the actual backend:
      // Zernio sync -> workspace redditChats -> TaskAutoSettings AI.
      setBackendRefreshing(true);

      void refreshTaskAutomationFromReddit(workspaceContext)
        .then((result) => {
          trackMixpanel("Task Automation Backend Refreshed", {
            userId,
            source: "settings_tasks",
            organisationId: workspaceContext.organisationId,
            workspaceId: workspaceContext.workspaceId,
            taskCreationMode: nextSettings.taskCreationMode,
            autoUpdateTasks: nextSettings.autoUpdateTasks,
            analyzedChats: result.analyzed,
          });
        })
        .catch((backendError) => {
          console.error(
            "Task automation backend refresh failed:",
            backendError,
          );

          reportClientError(
            backendError,
            "task_settings_backend_refresh",
            {
              userId,
              organisationId: workspaceContext.organisationId,
              workspaceId: workspaceContext.workspaceId,
              taskCreationMode: nextSettings.taskCreationMode,
              autoUpdateTasks: nextSettings.autoUpdateTasks,
            },
          );
        })
        .finally(() => {
          setBackendRefreshing(false);
        });

      return true;
    } catch (saveError) {
      console.error("Could not save task settings:", saveError);
      setSettings(previousSettings);
      setError("Could not save this setting. Try again.");

      reportClientError(
        saveError,
        "task_settings_save",
        {
          userId,
          organisationId: workspaceContext.organisationId,
          workspaceId: workspaceContext.workspaceId,
          taskCreationMode: nextSettings.taskCreationMode,
          autoUpdateTasks: nextSettings.autoUpdateTasks,
        },
      );

      return false;
    } finally {
      setSaving(false);
    }
  }

  async function changeTaskCreationMode(mode: TaskCreationMode) {
    setModeOpen(false);

    if (mode === settings.taskCreationMode) return;

    await persistSettings(
      {
        ...settings,
        taskCreationMode: mode,
      },
      "Task Creation Mode Changed",
    );
  }

  async function toggleAutoUpdateTasks() {
    await persistSettings(
      {
        ...settings,
        autoUpdateTasks: !settings.autoUpdateTasks,
      },
      "Task Auto Update Changed",
    );
  }

  function openPromptEditor() {
    setPromptDraft(settings.prompt);
    setPromptOpen(true);
  }

  function cancelPromptEditor() {
    setPromptDraft(settings.prompt);
    setPromptOpen(false);
  }

  async function savePrompt() {
    const nextPrompt =
      promptDraft.trim() || DEFAULT_TASK_PROMPT;

    const didSave = await persistSettings(
      {
        ...settings,
        prompt: nextPrompt,
      },
      "Task Creation Prompt Updated",
    );

    if (didSave) {
      setPromptDraft(nextPrompt);
      setPromptOpen(false);
    }
  }

  return (
    <main className="relative flex min-h-screen w-full flex-1 flex-col overflow-hidden bg-[#FAFAFA]">
      <div className="h-full overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[850px] flex-col px-6 pb-[120px] pt-[72px]">
          <div className="flex h-full max-w-[800px] flex-col">
            <header className="mb-9 flex flex-col gap-1 px-1.5">
              <div className="flex flex-row items-center gap-2">
                <h1 className="m-0 text-[24px] font-medium leading-[31px] tracking-[-0.0125em] text-[#252525]">
                  Tasks
                </h1>
              </div>

              <p className="m-0 text-[13px] font-[425] leading-[18px] text-[#7E7E7E]">
                Manage how Bantico turns Reddit chats into follow-up tasks for this workspace.
              </p>
              {backendRefreshing ? (
                <p className="m-0 mt-1 text-[11px] font-medium leading-[16px] text-[#777777]">
                  Syncing Reddit chats and analyzing tasks…
                </p>
              ) : null}
            </header>

            <div>
              <div className="mb-3 flex items-center justify-between gap-4 px-1.5">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <div className="text-[13px] font-medium leading-[18px] text-[#252525]">
                    Automation
                  </div>
                </div>
              </div>

              <div>
                <div className="flex flex-col gap-3 rounded-lg rounded-b-none border border-b-0 border-[#E2E2E2] bg-[#FDFDFD] px-4 py-3 text-left md:flex-row md:items-center md:justify-between">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <div className="flex min-w-0 flex-1 flex-col space-y-[2px]">
                      <div className="text-[13px] font-medium leading-[18px] text-[#252525]">
                        Task creation mode
                      </div>

                      <div className="text-[12px] font-[425] leading-4 text-[#7E7E7E]">
                        Suggested asks for approval. Auto creates tasks directly from Reddit chats.
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-end">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={openPromptEditor}
                        disabled={loading || saving || !workspaceContext}
                        className="inline-flex h-6 min-w-0 items-center justify-center gap-1 rounded-md border border-transparent bg-transparent px-[7px] py-0.5 text-[12px] font-medium leading-5 text-[#252525] transition-colors hover:bg-black/[0.04] active:bg-black/[0.06] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <span className="min-w-0 truncate leading-5">
                          Edit prompt
                        </span>
                      </button>

                      <div className="relative">
                        <button
                          type="button"
                          aria-haspopup="menu"
                          aria-expanded={modeOpen}
                          disabled={loading || saving || !workspaceContext}
                          onClick={() => setModeOpen((value) => !value)}
                          className="inline-flex h-7 w-[103px] min-w-0 cursor-pointer items-center justify-between rounded-md border-[0.5px] border-[#CFCFCF] bg-transparent py-[4.5px] pl-2 pr-1.5 text-[13px] font-[425] leading-[18px] text-[#252525] outline-none transition-all hover:border-[#B8B8B8] hover:bg-black/[0.02] focus:border-[#9DB7D7] disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <span>
                            {loading ? "Loading…" : settings.taskCreationMode}
                          </span>
                          <ChevronDown
                            aria-hidden="true"
                            className="h-3 w-3 shrink-0 text-[#8A8A8A]"
                            strokeWidth={1.8}
                          />
                        </button>

                        {modeOpen ? (
                          <>
                            <button
                              type="button"
                              aria-label="Close task creation mode menu"
                              className="fixed inset-0 z-[90] cursor-default"
                              onClick={() => setModeOpen(false)}
                            />

                            <div
                              role="menu"
                              className="absolute left-0 top-[30px] z-[100] w-[114px] overflow-hidden rounded-[8px] border-[0.5px] border-[#DCDCDC] bg-white p-[3px] shadow-[0_4px_12px_rgba(0,0,0,0.12)]"
                            >
                              {(["Suggested", "Auto"] as TaskCreationMode[]).map(
                                (mode) => {
                                  const selected =
                                    settings.taskCreationMode === mode;

                                  return (
                                    <button
                                      key={mode}
                                      type="button"
                                      role="menuitemradio"
                                      aria-checked={selected}
                                      onClick={() =>
                                        void changeTaskCreationMode(mode)
                                      }
                                      className={[
                                        "flex h-[27px] w-full items-center justify-between rounded-[5px] px-2 text-left text-[12px] font-[425] leading-4 transition-colors",
                                        selected
                                          ? "bg-[#F1F1F1] text-[#303030]"
                                          : "text-[#3F3F3F] hover:bg-[#F5F5F5]",
                                      ].join(" ")}
                                    >
                                      <span>{mode}</span>

                                      {selected ? (
                                        <Check
                                          className="h-[13px] w-[13px] text-[#777777]"
                                          strokeWidth={1.8}
                                        />
                                      ) : null}
                                    </button>
                                  );
                                },
                              )}
                            </div>
                          </>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-3 rounded-lg rounded-t-none border border-[#E2E2E2] bg-[#FDFDFD] px-4 py-3 text-left md:flex-row md:items-center md:justify-between">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <div className="flex min-w-0 flex-1 flex-col space-y-[2px]">
                      <div className="text-[13px] font-medium leading-[18px] text-[#252525]">
                        Automatically update tasks
                      </div>

                      <div className="text-[12px] font-[425] leading-4 text-[#7E7E7E]">
                        Automatically mark tasks complete or update details when new Reddit chat activity clearly changes them.
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-end">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.autoUpdateTasks}
                      aria-label="Automatically update tasks"
                      disabled={loading || saving || !workspaceContext}
                      onClick={() => void toggleAutoUpdateTasks()}
                      className={[
                        "inline-flex h-[16px] w-[26px] shrink-0 cursor-pointer items-center rounded-[4px] p-[2px] outline-none transition-all disabled:cursor-not-allowed disabled:opacity-50",
                        settings.autoUpdateTasks
                          ? "justify-end bg-[#5A92D6]"
                          : "justify-start bg-[#BDBDBD]",
                      ].join(" ")}
                    >
                      <span className="pointer-events-none h-[12px] w-[12px] shrink-0 rounded-[3px] bg-white shadow-[0_1px_1px_rgba(0,0,0,0.08)] transition-transform" />
                    </button>
                  </div>
                </div>
              </div>

              {error ? (
                <p className="mt-3 rounded-lg border border-[#F0D6D2] bg-[#FFF8F7] px-3 py-2 text-[12px] font-medium text-[#9A4F46]">
                  {error}
                </p>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {promptOpen ? (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/20 px-4"
          onMouseDown={(event) => {
            if (event.currentTarget === event.target) {
              cancelPromptEditor();
            }
          }}
        >
          <div className="w-full max-w-[520px] rounded-xl border border-[#E2E2E2] bg-[#FDFDFD] shadow-[0_18px_60px_rgba(0,0,0,0.16)]">
            <div className="flex items-center justify-between border-b border-[#ECECEC] px-4 py-3">
              <div>
                <div className="text-[14px] font-medium text-[#252525]">
                  Task creation prompt
                </div>
                <div className="mt-0.5 text-[12px] text-[#858585]">
                  Tell Bantico what should count as a useful follow-up task in Reddit chats.
                </div>
              </div>

              <button
                type="button"
                onClick={cancelPromptEditor}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[#6F6F6F] hover:bg-black/[0.04]"
                aria-label="Close"
              >
                <X className="h-4 w-4" strokeWidth={1.7} />
              </button>
            </div>

            <div className="p-4">
              <textarea
                value={promptDraft}
                onChange={(event) => setPromptDraft(event.target.value)}
                rows={6}
                className="w-full resize-none rounded-lg border border-[#DADADA] px-3 py-2 text-[13px] leading-5 text-[#303030] outline-none placeholder:text-[#A2A2A2] focus:border-[#9DB7D7]"
              />

              <div className="mt-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={cancelPromptEditor}
                  disabled={saving}
                  className="inline-flex h-8 items-center justify-center rounded-md border border-[#DADADA] bg-white px-3 text-[12px] font-medium text-[#404040] hover:bg-[#F7F7F7] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Cancel
                </button>

                <button
                  type="button"
                  onClick={() => void savePrompt()}
                  disabled={saving}
                  className="inline-flex h-8 items-center justify-center rounded-md bg-[#252525] px-3 text-[12px] font-medium text-white hover:bg-[#333333] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {saving ? "Saving…" : "Save"}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
