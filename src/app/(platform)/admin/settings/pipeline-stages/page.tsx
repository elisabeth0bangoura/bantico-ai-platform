"use client";

import { useEffect, useMemo, useState } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from "firebase/firestore";
import {
  BadgeCheck,
  Circle,
  CircleDashed,
  Heart,
  MessageCircle,
  Plus,
  Send,
  Trash2,
  UserCheck,
  X,
  XCircle,
  type LucideIcon,
} from "lucide-react";

import { auth, db } from "@/lib/firebaseClient";
import {
  identifyMixpanelUser,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";

type StageGroup = "progress" | "done";

type StageIconKey =
  | "new"
  | "contacted"
  | "replied"
  | "interested"
  | "qualified"
  | "customer"
  | "unqualified"
  | "circle";

type Stage = {
  id: string;
  name: string;
  description: string;
  color: string;
  icon: StageIconKey;
  group: StageGroup;
  locked?: boolean;
};

const DEFAULT_STAGES: Stage[] = [
  {
    id: "new",
    name: "New",
    description: "A new relationship or opportunity.",
    color: "#A8A8A8",
    icon: "new",
    group: "progress",
  },
  {
    id: "contacted",
    name: "Contacted",
    description: "You have reached out to this person.",
    color: "#8D8D8D",
    icon: "contacted",
    group: "progress",
  },
  {
    id: "replied",
    name: "Replied",
    description: "The person has replied to your outreach.",
    color: "#4F9BE8",
    icon: "replied",
    group: "progress",
  },
  {
    id: "interested",
    name: "Interested",
    description: "They have shown clear interest.",
    color: "#F0A23A",
    icon: "interested",
    group: "progress",
  },
  {
    id: "qualified",
    name: "Qualified",
    description: "This relationship is a strong fit.",
    color: "#43A95F",
    icon: "qualified",
    group: "progress",
  },
  {
    id: "customer",
    name: "Customer",
    description: "The relationship converted into a customer.",
    color: "#4F9BE8",
    icon: "customer",
    group: "done",
    locked: true,
  },
  {
    id: "unqualified",
    name: "Unqualified",
    description: "This relationship is not a fit right now.",
    color: "#E45745",
    icon: "unqualified",
    group: "done",
    locked: true,
  },
];

type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

const ORGANISATION_ID_KEY = "bantico.signup.organisationId";
const WORKSPACE_ID_KEY = "bantico.signup.workspaceId";
const SIGNUP_STORAGE_KEY = "bantico_signup_draft";

function cleanWorkspaceValue(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function persistWorkspaceContext(context: BanticoWorkspaceContext) {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.setItem(
      ORGANISATION_ID_KEY,
      context.organisationId,
    );
    window.sessionStorage.setItem(WORKSPACE_ID_KEY, context.workspaceId);
    window.localStorage.setItem(
      "banticoOrganisationId",
      context.organisationId,
    );
    window.localStorage.setItem("organisationId", context.organisationId);
    window.localStorage.setItem(
      "bantico:selectedWorkspaceId",
      context.workspaceId,
    );
    window.localStorage.setItem("workspaceId", context.workspaceId);
  } catch {
    // Browser storage must never block pipeline settings.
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
        workspaceId = workspaceId || cleanWorkspaceValue(draft.workspaceId);
      }
    }
  } catch {
    // Ignore malformed browser storage.
  }

  return { organisationId, workspaceId };
}

async function resolvePipelineWorkspaceContext(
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
    const data = memberDocument.data() as Record<string, unknown>;
    const status = cleanWorkspaceValue(data.status).toLowerCase();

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

function getPipelineStagesSettingsRef(context: BanticoWorkspaceContext) {
  return doc(
    db,
    "Organisation",
    context.organisationId,
    "WorkSpace",
    context.workspaceId,
    "settings",
    "pipelineStages",
  );
}

function isStageIconKey(value: unknown): value is StageIconKey {
  return (
    value === "new" ||
    value === "contacted" ||
    value === "replied" ||
    value === "interested" ||
    value === "qualified" ||
    value === "customer" ||
    value === "unqualified" ||
    value === "circle"
  );
}

function isStageGroup(value: unknown): value is StageGroup {
  return value === "progress" || value === "done";
}

function normalizeSavedStages(value: unknown): Stage[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];

    const raw = entry as Record<string, unknown>;
    const id = cleanWorkspaceValue(raw.id);
    const name = cleanWorkspaceValue(raw.name);
    const description = cleanWorkspaceValue(raw.description);
    const color = cleanWorkspaceValue(raw.color);
    const icon = raw.icon;
    const group = raw.group;

    if (
      !id ||
      !name ||
      !color ||
      !isStageIconKey(icon) ||
      !isStageGroup(group)
    ) {
      return [];
    }

    return [
      {
        id,
        name,
        description,
        color,
        icon,
        group,
        locked: raw.locked === true,
      } satisfies Stage,
    ];
  });
}

function serializeStages(stages: Stage[]) {
  return stages.map((stage) => ({
    id: stage.id,
    name: stage.name,
    description: stage.description,
    color: stage.color,
    icon: stage.icon,
    group: stage.group,
    locked: stage.locked === true,
  }));
}

const COLOR_OPTIONS = [
  "#E45745",
  "#F18B39",
  "#F4B93A",
  "#C2C94B",
  "#43A95F",
  "#4F9BE8",
  "#6577E8",
  "#8B68E8",
  "#B98B5E",
  "#A8A8A8",
];

const STAGE_ICON_OPTIONS: {
  key: StageIconKey;
  label: string;
  icon: LucideIcon;
}[] = [
  { key: "new", label: "New", icon: CircleDashed },
  { key: "contacted", label: "Contacted", icon: Send },
  { key: "replied", label: "Replied", icon: MessageCircle },
  { key: "interested", label: "Interested", icon: Heart },
  { key: "qualified", label: "Qualified", icon: BadgeCheck },
  { key: "customer", label: "Customer", icon: UserCheck },
  { key: "unqualified", label: "Unqualified", icon: XCircle },
  { key: "circle", label: "Circle", icon: Circle },
];

const STAGE_ICON_MAP: Record<StageIconKey, LucideIcon> = {
  new: CircleDashed,
  contacted: Send,
  replied: MessageCircle,
  interested: Heart,
  qualified: BadgeCheck,
  customer: UserCheck,
  unqualified: XCircle,
  circle: Circle,
};

function StageIcon({
  color,
  icon,
}: {
  color: string;
  icon: StageIconKey;
}) {
  const Icon = STAGE_ICON_MAP[icon];

  return (
    <span
      className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px]"
      style={{ color }}
    >
      <Icon className="h-[15px] w-[15px]" strokeWidth={1.8} />
    </span>
  );
}

function AddStageRow({
  group,
  onCreate,
  onCancel,
}: {
  group: StageGroup;
  onCreate: (stage: Stage) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [color, setColor] = useState(
    group === "done" ? "#4F9BE8" : "#A8A8A8",
  );
  const [icon, setIcon] = useState<StageIconKey>(
    group === "done" ? "customer" : "new",
  );
  const [pickerOpen, setPickerOpen] = useState(false);

  const canCreate = name.trim().length > 0;

  function create() {
    if (!canCreate) return;

    onCreate({
      id: `${group}-${Date.now()}`,
      name: name.trim(),
      description: description.trim(),
      color,
      icon,
      group,
    });
  }

  return (
    <div className="relative flex min-h-[34px] items-center gap-3 py-1">
      <div className="relative flex w-[22px] shrink-0 items-center justify-center">
        <button
          type="button"
          onClick={() => setPickerOpen((value) => !value)}
          className="flex h-6 w-6 items-center justify-center rounded-md text-[#7A7A7A] transition-colors hover:bg-black/[0.04]"
          aria-label="Choose stage color and icon"
        >
          <StageIcon color={color} icon={icon} />
        </button>

        {pickerOpen ? (
          <>
            <button
              type="button"
              aria-label="Close stage appearance picker"
              className="fixed inset-0 z-[90] cursor-default"
              onClick={() => setPickerOpen(false)}
            />

            <div className="absolute left-[-6px] top-[30px] z-[100] w-auto overflow-hidden rounded-lg border-[0.5px] border-[#E0E0E0] bg-white text-[#303030] shadow-[0_8px_28px_rgba(0,0,0,0.12)]">
              <div className="flex flex-col items-start justify-start gap-1 p-2.5 pb-2">
                <div className="text-[12px] font-medium leading-4 text-[#7A7A7A]">
                  Color
                </div>

                <div className="relative flex items-center justify-start gap-1">
                  {COLOR_OPTIONS.map((option) => {
                    const selected = color === option;

                    return (
                      <button
                        key={option}
                        type="button"
                        onClick={() => setColor(option)}
                        className="relative flex h-6 w-6 cursor-pointer items-center justify-center rounded-full"
                        aria-label={`Choose ${option}`}
                      >
                        <span
                          className={[
                            "absolute h-[22px] w-[22px] rounded-full border transition-opacity",
                            selected ? "opacity-100" : "opacity-0",
                          ].join(" ")}
                          style={{
                            borderColor: `${option}66`,
                          }}
                        />
                        <span
                          className="h-[18px] w-[18px] rounded-full"
                          style={{ backgroundColor: option }}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="h-px w-full bg-[#ECECEC]" />

              <div className="flex flex-col items-start justify-start gap-1 p-2.5 pt-2">
                <div className="text-[12px] font-medium leading-4 text-[#7A7A7A]">
                  Icon
                </div>

                <div className="flex flex-row items-start justify-start gap-1">
                  {STAGE_ICON_OPTIONS.map((option) => {
                    const IconOption = option.icon;
                    const selected = icon === option.key;

                    return (
                      <button
                        key={option.key}
                        type="button"
                        onClick={() => setIcon(option.key)}
                        title={option.label}
                        aria-label={`Use ${option.label} icon`}
                        className={[
                          "inline-flex h-6 w-6 items-center justify-center rounded-md border-[0.5px] border-transparent p-0 transition-colors",
                          selected
                            ? "bg-black/[0.06] text-[#707070]"
                            : "bg-transparent text-[#929292] hover:bg-black/[0.04] hover:text-[#626262]",
                        ].join(" ")}
                      >
                        <IconOption className="h-[16px] w-[16px]" strokeWidth={1.8} />
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </>
        ) : null}
      </div>

      <input
        autoFocus
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="Name"
        className="h-7 w-[112px] rounded-md border border-[#DADADA] bg-[#FDFDFD] px-2 text-[13px] text-[#303030] outline-none placeholder:text-[#A3A3A3] focus:border-[#AFC3DC]"
      />

      <input
        value={description}
        onChange={(event) => setDescription(event.target.value)}
        placeholder="Description"
        className="h-7 min-w-0 flex-1 rounded-md border border-[#DADADA] bg-[#FDFDFD] px-2 text-[13px] text-[#303030] outline-none placeholder:text-[#A3A3A3] focus:border-[#AFC3DC]"
      />

      <button
        type="button"
        onClick={onCancel}
        className="inline-flex h-7 items-center justify-center rounded-md px-2 text-[12px] font-medium text-[#404040] hover:bg-black/[0.04]"
      >
        Cancel
      </button>

      <button
        type="button"
        disabled={!canCreate}
        onClick={create}
        className="inline-flex h-7 items-center justify-center rounded-md border border-[#DADADA] bg-[#FDFDFD] px-2.5 text-[12px] font-medium text-[#303030] shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:bg-[#F7F7F7] disabled:cursor-not-allowed disabled:text-[#B5B5B5]"
      >
        Create
      </button>
    </div>
  );
}

function StageRow({
  stage,
  onDelete,
}: {
  stage: Stage;
  onDelete: (id: string) => void;
}) {
  return (
    <div className="group flex min-h-[34px] items-center gap-3 py-1">
      <div className="flex w-[16px] shrink-0 items-center justify-center">
        <StageIcon color={stage.color} icon={stage.icon} />
      </div>

      <div className="w-[112px] shrink-0 truncate text-[13px] font-medium text-[#303030]">
        {stage.name}
      </div>

      <div className="min-w-0 flex-1 truncate text-[13px] text-[#858585]">
        {stage.description}
      </div>

      {!stage.locked ? (
        <button
          type="button"
          onClick={() => onDelete(stage.id)}
          className="flex h-7 w-7 items-center justify-center rounded-md text-[#9A9A9A] opacity-0 transition-opacity hover:bg-black/[0.04] hover:text-[#555555] group-hover:opacity-100"
          aria-label={`Delete ${stage.name}`}
        >
          <Trash2 className="h-[14px] w-[14px]" strokeWidth={1.7} />
        </button>
      ) : (
        <div className="h-7 w-7" />
      )}
    </div>
  );
}

export default function PipelineStagesSettingsPage() {
  const [stages, setStages] = useState<Stage[]>(DEFAULT_STAGES);
  const [addingGroup, setAddingGroup] = useState<StageGroup | null>(null);
  const [workspaceContext, setWorkspaceContext] =
    useState<BanticoWorkspaceContext | null>(null);
  const [loadingStages, setLoadingStages] = useState(true);
  const [savingStages, setSavingStages] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const inProgressStages = useMemo(
    () => stages.filter((stage) => stage.group === "progress"),
    [stages],
  );

  const doneStages = useMemo(
    () => stages.filter((stage) => stage.group === "done"),
    [stages],
  );

  useEffect(() => {
    let cancelled = false;
    let pageViewTracked = false;

    const identifyCurrentUser = () => {
      const userId = auth.currentUser?.uid || "";

      if (userId) {
        identifyMixpanelUser(userId);
      }

      return userId;
    };

    const reportClientError = (
      error: unknown,
      errorType: string,
      extra?: Record<string, unknown>,
    ) => {
      const userId = identifyCurrentUser();
      const normalizedError = error instanceof Error ? error : null;

      trackMixpanel("Client Error", {
        userId: userId || undefined,
        source: "settings_pipeline_stages",
        page: "pipeline_stages",
        errorType,
        errorName: normalizedError?.name || "Error",
        errorMessage: (
          normalizedError?.message ||
          (typeof error === "string" ? error : "Unknown client error")
        ).slice(0, 1000),
        errorStack: normalizedError?.stack?.slice(0, 4000),
        pathname:
          typeof window !== "undefined" ? window.location.pathname : undefined,
        ...extra,
      });
    };

    const unsubscribeAuth = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        if (!cancelled) {
          setWorkspaceContext(null);
          setLoadingStages(false);
          setSaveError("Sign in to manage pipeline stages.");
        }

        if (!pageViewTracked) {
          pageViewTracked = true;
          trackMixpanel("Pipeline Stages Viewed", {
            source: "settings_pipeline_stages",
            page: "pipeline_stages",
            signedIn: false,
          });
        }
        return;
      }

      identifyMixpanelUser(user.uid);

      if (!pageViewTracked) {
        pageViewTracked = true;
        trackMixpanel("Pipeline Stages Viewed", {
          userId: user.uid,
          source: "settings_pipeline_stages",
          page: "pipeline_stages",
          signedIn: true,
        });
      }

      if (!cancelled) {
        setLoadingStages(true);
        setSaveError(null);
      }

      try {
        const context = await resolvePipelineWorkspaceContext(user);
        if (cancelled) return;

        setWorkspaceContext(context);

        const settingsSnapshot = await getDoc(
          getPipelineStagesSettingsRef(context),
        );
        if (cancelled) return;

        const savedStages = settingsSnapshot.exists()
          ? normalizeSavedStages(settingsSnapshot.data().stages)
          : [];

        const nextStages = savedStages.length > 0 ? savedStages : DEFAULT_STAGES;
        setStages(nextStages);

        trackMixpanel("Pipeline Stages Loaded", {
          userId: user.uid,
          source: "settings_pipeline_stages",
          organisationId: context.organisationId,
          workspaceId: context.workspaceId,
          stageCount: nextStages.length,
          storageSource: savedStages.length > 0 ? "firestore" : "defaults",
        });

      } catch (error) {
        if (!cancelled) {
          setWorkspaceContext(null);
          setSaveError(
            error instanceof Error
              ? error.message
              : "Bantico could not load pipeline stages.",
          );
        }

        reportClientError(error, "pipeline_stages_load_failed");
      } finally {
        if (!cancelled) {
          setLoadingStages(false);
        }
      }
    });

    const handleWindowError = (event: ErrorEvent) => {
      reportClientError(
        event.error instanceof Error ? event.error : event.message,
        "window_error",
        {
          filename: event.filename || undefined,
          lineNumber: event.lineno || undefined,
          columnNumber: event.colno || undefined,
        },
      );
    };

    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      reportClientError(event.reason, "unhandled_promise_rejection");
    };

    window.addEventListener("error", handleWindowError);
    window.addEventListener("unhandledrejection", handleUnhandledRejection);

    return () => {
      cancelled = true;
      unsubscribeAuth();
      window.removeEventListener("error", handleWindowError);
      window.removeEventListener("unhandledrejection", handleUnhandledRejection);
    };
  }, []);

  async function persistStages(nextStages: Stage[]) {
    const user = auth.currentUser;

    if (!user) {
      throw new Error("You must be signed in to save pipeline stages.");
    }

    if (!workspaceContext) {
      throw new Error("Workspace is not available yet.");
    }

    setSavingStages(true);
    setSaveError(null);

    try {
      await setDoc(
        getPipelineStagesSettingsRef(workspaceContext),
        {
          type: "pipeline_stages",
          organisationId: workspaceContext.organisationId,
          workspaceId: workspaceContext.workspaceId,
          stages: serializeStages(nextStages),
          stageCount: nextStages.length,
          updatedAt: serverTimestamp(),
          updatedByUid: user.uid,
        },
        { merge: true },
      );

      identifyMixpanelUser(user.uid);
      trackMixpanel("Pipeline Stages Saved", {
        userId: user.uid,
        source: "settings_pipeline_stages",
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        stageCount: nextStages.length,
      });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Bantico could not save pipeline stages.";

      setSaveError(message);

      identifyMixpanelUser(user.uid);
      trackMixpanel("Pipeline Stages Save Failed", {
        userId: user.uid,
        source: "settings_pipeline_stages",
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        errorMessage: message.slice(0, 1000),
      });
      trackMixpanel("Client Error", {
        userId: user.uid,
        source: "settings_pipeline_stages",
        page: "pipeline_stages",
        errorType: "pipeline_stages_save_failed",
        errorName: error instanceof Error ? error.name : "Error",
        errorMessage: message.slice(0, 1000),
        errorStack:
          error instanceof Error ? error.stack?.slice(0, 4000) : undefined,
        pathname:
          typeof window !== "undefined" ? window.location.pathname : undefined,
      });

      throw error;
    } finally {
      setSavingStages(false);
    }
  }

  async function addStage(stage: Stage) {
    if (loadingStages || savingStages || !workspaceContext) return;

    const previousStages = stages;
    const nextStages = [...previousStages, stage];

    setStages(nextStages);
    setAddingGroup(null);

    try {
      await persistStages(nextStages);

      const userId = auth.currentUser?.uid || "";
      if (userId) identifyMixpanelUser(userId);

      trackMixpanel("Pipeline Stage Created", {
        userId: userId || undefined,
        source: "settings_pipeline_stages",
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        stageId: stage.id,
        stageName: stage.name,
        stageGroup: stage.group,
      });
    } catch {
      setStages(previousStages);
    }
  }

  async function deleteStage(id: string) {
    if (loadingStages || savingStages || !workspaceContext) return;

    const stage = stages.find((item) => item.id === id);
    if (!stage || stage.locked) return;

    const previousStages = stages;
    const nextStages = previousStages.filter((item) => item.id !== id);

    setStages(nextStages);

    try {
      await persistStages(nextStages);

      const userId = auth.currentUser?.uid || "";
      if (userId) identifyMixpanelUser(userId);

      trackMixpanel("Pipeline Stage Deleted", {
        userId: userId || undefined,
        source: "settings_pipeline_stages",
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        stageId: id,
        stageName: stage.name,
        stageGroup: stage.group,
      });
    } catch {
      setStages(previousStages);
    }
  }

  const controlsDisabled = loadingStages || savingStages || !workspaceContext;

  return (
    <main className="relative flex min-h-screen w-full flex-1 flex-col overflow-hidden bg-[#FAFAFA]">
      <div className="h-full overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[850px] flex-col px-6 pb-[120px] pt-[72px]">
          <div className="flex h-full max-w-[800px] flex-col">
            <header className="mb-8 flex flex-col gap-1 px-1.5">
              <h1 className="m-0 text-[24px] font-medium leading-[31px] tracking-[-0.0125em] text-[#252525]">
                Pipeline stages
              </h1>

              <p className="m-0 max-w-[780px] text-[13px] font-[425] leading-[18px] text-[#7E7E7E]">
                Customize the stages used to organize relationships and
                opportunities across Bantico.
              </p>

              {loadingStages ? (
                <p className="m-0 mt-1 text-[12px] text-[#909090]">
                  Loading stages…
                </p>
              ) : savingStages ? (
                <p className="m-0 mt-1 text-[12px] text-[#909090]">
                  Saving…
                </p>
              ) : saveError ? (
                <p className="m-0 mt-1 text-[12px] text-[#C64B40]">
                  {saveError}
                </p>
              ) : null}
            </header>

            <section>
              <div className="mb-2 flex h-7 items-center justify-between px-0.5">
                <span className="text-[12px] font-[425] text-[#858585]">
                  In progress
                </span>

                <button
                  type="button"
                  disabled={controlsDisabled}
                  onClick={() =>
                    setAddingGroup((current) =>
                      current === "progress" ? null : "progress",
                    )
                  }
                  className="flex h-6 w-6 items-center justify-center rounded-md text-[#A0A0A0] hover:bg-black/[0.04] hover:text-[#555555] disabled:cursor-not-allowed disabled:opacity-40"
                  aria-label="Add in-progress stage"
                >
                  {addingGroup === "progress" ? (
                    <X className="h-[14px] w-[14px]" strokeWidth={1.7} />
                  ) : (
                    <Plus className="h-[14px] w-[14px]" strokeWidth={1.7} />
                  )}
                </button>
              </div>

              <div className="rounded-[8px] border border-[#E2E2E2] bg-[#FDFDFD] px-3 py-2">
                {inProgressStages.map((stage) => (
                  <StageRow
                    key={stage.id}
                    stage={stage}
                    onDelete={deleteStage}
                  />
                ))}

                {addingGroup === "progress" ? (
                  <AddStageRow
                    group="progress"
                    onCreate={addStage}
                    onCancel={() => setAddingGroup(null)}
                  />
                ) : null}
              </div>
            </section>

            <section className="mt-5">
              <div className="mb-2 flex h-7 items-center justify-between px-0.5">
                <span className="text-[12px] font-[425] text-[#858585]">
                  Done
                </span>

                <button
                  type="button"
                  disabled={controlsDisabled}
                  onClick={() =>
                    setAddingGroup((current) =>
                      current === "done" ? null : "done",
                    )
                  }
                  className="flex h-6 w-6 items-center justify-center rounded-md text-[#A0A0A0] hover:bg-black/[0.04] hover:text-[#555555] disabled:cursor-not-allowed disabled:opacity-40"
                  aria-label="Add completed stage"
                >
                  {addingGroup === "done" ? (
                    <X className="h-[14px] w-[14px]" strokeWidth={1.7} />
                  ) : (
                    <Plus className="h-[14px] w-[14px]" strokeWidth={1.7} />
                  )}
                </button>
              </div>

              <div className="rounded-[8px] border border-[#E2E2E2] bg-[#FDFDFD] px-3 py-2">
                {doneStages.map((stage) => (
                  <StageRow
                    key={stage.id}
                    stage={stage}
                    onDelete={deleteStage}
                  />
                ))}

                {addingGroup === "done" ? (
                  <AddStageRow
                    group="done"
                    onCreate={addStage}
                    onCancel={() => setAddingGroup(null)}
                  />
                ) : null}
              </div>
            </section>
          </div>
        </div>
      </div>
    </main>
  );
}