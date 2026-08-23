"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import BoringAvatarProfile from "boring-avatars";
import {
  ArrowDownUp,
  ArrowUpRight,
  Calendar,
  CalendarDays,
  Check,
  CornerDownLeft,
  ChevronLeft,
  ChevronRight,
  ListTodo,
  Plus,
  Search,
  Settings2,
  Store,
  UserRound,
  X,
} from "lucide-react";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { onAuthStateChanged, getAuth, type User } from "firebase/auth";
import { getFunctions, httpsCallable } from "firebase/functions";
import { useSearchParams } from "next/navigation";
import { db } from "@/lib/firebaseClient";
import {
  identifyMixpanelUser,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";

type RecordItem = {
  id: string;
  name: string;
  domain: string;
  logoUrl?: string;
  source?: "relationship" | "watchlist" | "workspace" | "external";
  recordId?: string;
};

type BoringAvatarVariant =
  | "marble"
  | "beam"
  | "pixel"
  | "sunset"
  | "ring"
  | "bauhaus";

type BoringAvatarData = {
  id?: string;
  seed?: string;
  name?: string;
  variant?: BoringAvatarVariant;
  colors?: string[];
};

type AssigneeItem = {
  id: string;
  name: string;
  seed?: string;
  email?: string;
  role?: string;
  profileType?: string;
  profileImageUrl?: string;
  boringAvatar?: BoringAvatarData;
};

type CompanySuggestion = {
  id: string;
  name: string;
  domain: string;
  logoUrl?: string;
  icon?: string;
  claimed?: boolean;
  source?: "brandfetch" | string;
};

type TaskItem = {
  id: string;
  title: string;
  dueDate: string;
  recordName: string;
  recordDomain: string;
  recordId?: string;
  recordSource?: "relationship" | "watchlist" | "workspace" | "external";
  assignedTo: string;
  assignedToId?: string;
  assignedToEmail?: string;
  done: boolean;
  createdAt: unknown;
  updatedAt?: unknown;
  firestorePath?: string;
};

type DueGroup =
  | "Overdue"
  | "Today"
  | "This week"
  | "Upcoming"
  | "No date"
  | "Completed";
type TasksGroupBy = "dueDate" | "assignee" | "record" | "creationDate";
type TasksSortBy = "dueDate" | "title" | "record" | "assignee" | "creationDate";
type TaskFilter = "open" | "all" | "completed";
type ViewSettingsPanel = "main" | "group";


type TasksPageSyncRedditResponse = {
  success?: boolean;
  conversationsFound?: number;
  conversationsSynced?: number;
  messagesSynced?: number;
};

type TasksPageRunTaskAutoSettingsResponse = {
  success?: boolean;
  skipped?: boolean;
  reason?: string;
  chatId?: string;
  taskCreationMode?: "Suggested" | "Auto";
  creationResult?: {
    created?: boolean;
    taskId?: string;
    suggestionId?: string;
    reason?: string;
  };
};

async function syncRedditChatsForTaskAutomation(
  context: BanticoWorkspaceContext,
) {
  const auth = getAuth();
  const currentUser = auth.currentUser;

  if (!currentUser) return null;

  const functions = getFunctions(auth.app, "europe-west1");

  const syncRedditChatsFromZernio = httpsCallable<
    {
      organisationId: string;
      workspaceId: string;
    },
    TasksPageSyncRedditResponse
  >(
    functions,
    "syncRedditChatsFromZernio",
    { timeout: 900_000 },
  );

  // Step 1: pull the newest Reddit/Zernio chats into this workspace.
  const syncResult = await syncRedditChatsFromZernio({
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

  let recentChatDocs;

  try {
    const snapshot = await getDocs(
      query(
        chatsRef,
        orderBy("lastMessageAt", "desc"),
        limit(6),
      ),
    );
    recentChatDocs = snapshot.docs;
  } catch {
    // Compatibility fallback for older chat documents.
    const snapshot = await getDocs(
      query(chatsRef, limit(20)),
    );

    recentChatDocs = [...snapshot.docs]
      .sort((first, second) => {
        const firstData = first.data() as Record<string, unknown>;
        const secondData = second.data() as Record<string, unknown>;

        const firstTime =
          toTimestampMillis(firstData.lastMessageAt) ||
          toTimestampMillis(firstData.updatedAt) ||
          toTimestampMillis(firstData.syncedAt);

        const secondTime =
          toTimestampMillis(secondData.lastMessageAt) ||
          toTimestampMillis(secondData.updatedAt) ||
          toTimestampMillis(secondData.syncedAt);

        return secondTime - firstTime;
      })
      .slice(0, 6);
  }

  if (recentChatDocs.length === 0) {
    return {
      sync: syncResult.data,
      analyzedChats: 0,
    };
  }

  const runTaskAutoSettings = httpsCallable<
    {
      organisationId: string;
      workspaceId: string;
      chatId: string;
      force: boolean;
    },
    TasksPageRunTaskAutoSettingsResponse
  >(
    functions,
    "runTaskAutoSettings",
    { timeout: 180_000 },
  );

  // Step 2: explicitly analyze the newest chats.
  //
  // This is intentionally force:true because an older Reddit conversation may
  // already have been synced before TaskAutoSettings was deployed. In that
  // situation the Firestore document.written trigger has nothing new to react
  // to even though the conversation contains a valid follow-up task.
  let analyzedChats = 0;

  for (const chatDocument of recentChatDocs) {
    try {
      await runTaskAutoSettings({
        organisationId: context.organisationId,
        workspaceId: context.workspaceId,
        chatId: chatDocument.id,
        force: true,
      });

      analyzedChats += 1;
    } catch (error) {
      // One malformed/old chat must not stop the remaining conversations.
      console.error(
        `TaskAutoSettings failed for Reddit chat ${chatDocument.id}:`,
        error,
      );
    }
  }

  return {
    sync: syncResult.data,
    analyzedChats,
  };
}

type TaskCreationMode = "Suggested" | "Auto";

type TaskAutomationSettings = {
  taskCreationMode: TaskCreationMode;
  autoUpdateTasks: boolean;
  prompt: string;
};

type TaskSuggestion = {
  id: string;
  title: string;
  dueDate: string;
  reason: string;
  confidence: number;
  redditUsername: string;
  relationshipId: string;
  recordName: string;
  recordDomain: string;
  recordId: string;
  recordSource: "relationship" | "workspace";
  firestorePath: string;
  createdAt: unknown;
};

const DEFAULT_TASK_AUTOMATION_SETTINGS: TaskAutomationSettings = {
  taskCreationMode: "Suggested",
  autoUpdateTasks: false,
  prompt:
    "Suggest useful follow-up tasks based on conversations, relationship context, and recent activity.",
};

const MENU_EASE = [0.22, 1, 0.36, 1] as const;

const DEFAULT_BORING_AVATAR_COLORS = [
  "#c4ddd6",
  "#a970ff",
  "#ecc9a7",
  "#d8bee4",
  "#ececdd",
];

const CURRENT_USER_NAME = "Elisabeth Bangoura";
const CURRENT_USER_SEED = "elisabeth97bangoura@gmail.com";

const AVATAR_VARIANTS = [
  {
    bg: "#845EC2",
    p1: "#F9C80E",
    p2: "#F86624",
    t1: "translate(-4 4) rotate(-108 40 40) scale(1.4)",
    t2: "translate(-6 -6) rotate(-342 40 40) scale(1.4)",
  },
  {
    bg: "#43BCCD",
    p1: "#2D3047",
    p2: "#FF6B6B",
    t1: "translate(0 0) rotate(176 40 40) scale(1.2)",
    t2: "translate(-4 -4) rotate(-84 40 40) scale(1.2)",
  },
  {
    bg: "#4D96FF",
    p1: "#845EC2",
    p2: "#F9C80E",
    t1: "translate(-2 2) rotate(-226 40 40) scale(1.5)",
    t2: "translate(7 7) rotate(159 40 40) scale(1.5)",
  },
  {
    bg: "#F86624",
    p1: "#EA3546",
    p2: "#43BCCD",
    t1: "translate(0 0) rotate(32 40 40) scale(1.2)",
    t2: "translate(0 0) rotate(-48 40 40) scale(1.2)",
  },
  {
    bg: "#EA3546",
    p1: "#43BCCD",
    p2: "#2D3047",
    t1: "translate(2 2) rotate(274 40 40) scale(1.5)",
    t2: "translate(3 3) rotate(51 40 40) scale(1.5)",
  },
  {
    bg: "#FFD93D",
    p1: "#6BCB77",
    p2: "#4D96FF",
    t1: "translate(-6 -6) rotate(-102 40 40) scale(1.3)",
    t2: "translate(5 5) rotate(333 40 40) scale(1.3)",
  },
  {
    bg: "#2D3047",
    p1: "#FF6B6B",
    p2: "#FFD93D",
    t1: "translate(2 2) rotate(18 40 40) scale(1.5)",
    t2: "translate(-3 3) rotate(-27 40 40) scale(1.5)",
  },
];

// Related records are loaded live from the active Organisation / WorkSpace.



type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

const ORGANISATION_ID_KEY = "bantico.signup.organisationId";
const WORKSPACE_ID_KEY = "bantico.signup.workspaceId";
const SIGNUP_STORAGE_KEY = "bantico_signup_draft";

function cleanWorkspaceId(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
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
    // Storage must not block the Tasks page.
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
      const rawDraft =
        window.sessionStorage.getItem(SIGNUP_STORAGE_KEY);

      if (rawDraft) {
        const draft = JSON.parse(rawDraft) as {
          organisationId?: unknown;
          workspaceId?: unknown;
        };

        organisationId =
          organisationId ||
          cleanWorkspaceId(draft.organisationId);
        workspaceId =
          workspaceId ||
          cleanWorkspaceId(draft.workspaceId);
      }
    }
  } catch {
    // Ignore malformed storage.
  }

  return { organisationId, workspaceId };
}

async function resolveWorkspaceContext(
  user: User,
): Promise<BanticoWorkspaceContext> {
  if (typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);

    const organisationId =
      params.get("organisationId")?.trim() ||
      params.get("organizationId")?.trim() ||
      "";

    const workspaceId =
      params.get("workspaceId")?.trim() ||
      params.get("workSpaceId")?.trim() ||
      "";

    if (organisationId && workspaceId) {
      const context = { organisationId, workspaceId };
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

  const organisations = await getDocs(
    query(
      collection(db, "Organisation"),
      where("ownerUid", "==", user.uid),
      limit(5),
    ),
  );

  for (const organisationDocument of organisations.docs) {
    const organisationId = organisationDocument.id;
    const organisationData =
      organisationDocument.data() as Record<string, unknown>;

    const selectedWorkspaceId =
      typeof window !== "undefined"
        ? (
            window.localStorage.getItem(
              "bantico:selectedWorkspaceId",
            ) ||
            window.localStorage.getItem("workspaceId") ||
            ""
          ).trim()
        : "";

    const currentWorkspaceId = cleanWorkspaceId(
      organisationData.currentWorkspaceId,
    );

    for (const workspaceId of Array.from(
      new Set(
        [selectedWorkspaceId, currentWorkspaceId].filter(Boolean),
      ),
    )) {
      const workspaceSnapshot = await getDoc(
        doc(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
          workspaceId,
        ),
      );

      if (workspaceSnapshot.exists()) {
        const context = { organisationId, workspaceId };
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

  // Team members may not own the Organisation. Resolve membership through
  // Organisation/{organisationId}/WorkSpace/{workspaceId}/People/{uid}.
  const allOrganisations = await getDocs(
    query(collection(db, "Organisation"), limit(25)),
  );

  for (const organisationDocument of allOrganisations.docs) {
    const organisationId = organisationDocument.id;
    const workspaces = await getDocs(
      query(
        collection(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
        ),
        limit(25),
      ),
    );

    for (const workspaceDocument of workspaces.docs) {
      const personSnapshot = await getDoc(
        doc(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
          workspaceDocument.id,
          "People",
          user.uid,
        ),
      );

      if (!personSnapshot.exists()) continue;

      const personData =
        personSnapshot.data() as Record<string, unknown>;
      const status = cleanText(personData.status).toLowerCase();

      if (
        status === "inactive" ||
        status === "disabled" ||
        status === "removed"
      ) {
        continue;
      }

      const context = {
        organisationId,
        workspaceId: workspaceDocument.id,
      };
      persistWorkspaceContext(context);
      return context;
    }
  }

  throw new Error(
    "Your Bantico Organisation / WorkSpace could not be found.",
  );
}

function getWorkspaceRef(context: BanticoWorkspaceContext) {
  return doc(
    db,
    "Organisation",
    context.organisationId,
    "WorkSpace",
    context.workspaceId,
  );
}


function getTaskAutomationSettingsRef(
  context: BanticoWorkspaceContext,
) {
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

function normalizeTaskAutomationSettings(
  value: unknown,
): TaskAutomationSettings {
  const data =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};

  return {
    taskCreationMode:
      data.taskCreationMode === "Auto" ? "Auto" : "Suggested",
    autoUpdateTasks: data.autoUpdateTasks === true,
    prompt:
      cleanText(data.prompt) ||
      DEFAULT_TASK_AUTOMATION_SETTINGS.prompt,
  };
}

function toTimestampMillis(value: unknown) {
  if (!value) return 0;

  if (value instanceof Date) return value.getTime();

  if (typeof value === "number") {
    return value < 10_000_000_000 ? value * 1000 : value;
  }

  if (typeof value === "object") {
    const timestamp = value as {
      seconds?: number;
      _seconds?: number;
      toMillis?: () => number;
    };

    if (typeof timestamp.toMillis === "function") {
      return timestamp.toMillis();
    }

    const seconds = timestamp.seconds ?? timestamp._seconds;
    if (typeof seconds === "number") return seconds * 1000;
  }

  return 0;
}


function normalizeTaskSuggestionDoc(
  id: string,
  data: Record<string, unknown>,
  firestorePath: string,
): TaskSuggestion {
  const relationshipId = cleanText(data.relationshipId);
  const rawRecordSource = cleanText(data.recordSource).toLowerCase();

  return {
    id,
    title: cleanText(data.title) || "Untitled suggested task",
    dueDate: cleanText(data.dueDate),
    reason: cleanText(data.reason),
    confidence: Math.max(0, Math.min(100, Number(data.confidence) || 0)),
    redditUsername: cleanText(data.redditUsername).replace(/^u\//i, ""),
    relationshipId,
    recordName:
      cleanText(data.recordName) ||
      (cleanText(data.redditUsername)
        ? `u/${cleanText(data.redditUsername).replace(/^u\//i, "")}`
        : "Reddit conversation"),
    recordDomain: cleanText(data.recordDomain),
    recordId: cleanText(data.recordId) || relationshipId,
    recordSource:
      rawRecordSource === "relationship" || relationshipId
        ? "relationship"
        : "workspace",
    firestorePath,
    createdAt: data.createdAt,
  };
}

function useTasksSidebarOverlap() {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const [leftInset, setLeftInset] = useState(0);

  useEffect(() => {
    let resizeObserver: ResizeObserver | null = null;
    let mutationObserver: MutationObserver | null = null;
    let observedSidebar: HTMLElement | null = null;
    let observedParent: HTMLElement | null = null;
    let frame = 0;

    const update = () => {
      window.cancelAnimationFrame(frame);

      frame = window.requestAnimationFrame(() => {
        const shell = shellRef.current;
        const parent = shell?.parentElement;

        if (!shell || !parent || window.innerWidth < 768) {
          setLeftInset(0);
          return;
        }

        const sidebar =
          Array.from(document.querySelectorAll<HTMLElement>("aside"))
            .map((element) => ({
              element,
              rect: element.getBoundingClientRect(),
              style: window.getComputedStyle(element),
            }))
            .filter(
              ({ rect, style }) =>
                style.position === "fixed" &&
                rect.left <= 1 &&
                rect.width >= 40 &&
                rect.width <= 360 &&
                rect.height >= window.innerHeight * 0.45,
            )
            .sort((a, b) => b.rect.width - a.rect.width)[0]?.element || null;

        if (!sidebar) {
          setLeftInset(0);
          return;
        }

        const sidebarRect = sidebar.getBoundingClientRect();
        const parentRect = parent.getBoundingClientRect();

        const overlap =
          parentRect.left >= sidebarRect.right - 1
            ? 0
            : Math.max(
                0,
                Math.min(sidebarRect.right, parentRect.right) - parentRect.left,
              );

        const nextInset = Math.round(overlap);
        setLeftInset((current) => (current === nextInset ? current : nextInset));

        if (sidebar !== observedSidebar || parent !== observedParent) {
          resizeObserver?.disconnect();
          resizeObserver = new ResizeObserver(update);
          resizeObserver.observe(sidebar);
          resizeObserver.observe(parent);
          observedSidebar = sidebar;
          observedParent = parent;
        }
      });
    };

    update();

    mutationObserver = new MutationObserver(update);
    mutationObserver.observe(document.body, {
      childList: true,
      subtree: true,
    });

    window.addEventListener("resize", update, { passive: true });

    return () => {
      window.cancelAnimationFrame(frame);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  return { shellRef, leftInset };
}

const GROUP_ORDER: DueGroup[] = [
  "Overdue",
  "Today",
  "This week",
  "Upcoming",
  "No date",
  "Completed",
];

function todayISO() {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
}

function parseISODate(value: string) {
  if (!value) return null;
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return null;
  return new Date(year, month - 1, day);
}

function normalizeDomain(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0];
}

function faviconUrl(domain: string) {
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(
    normalizeDomain(domain),
  )}&sz=64`;
}

function brandfetchUrl(domain: string) {
  return `https://cdn.brandfetch.io/domain/${normalizeDomain(
    domain,
  )}/w/400/h/400/icon?c=1idHhyM4UatCQKFblcg`;
}

function cleanText(value: unknown) {
  return String(value ?? "").trim();
}

function normalizeBoringAvatarVariant(
  value: unknown,
): BoringAvatarVariant {
  const variant = cleanText(value).toLowerCase();

  if (
    variant === "marble" ||
    variant === "beam" ||
    variant === "pixel" ||
    variant === "sunset" ||
    variant === "ring" ||
    variant === "bauhaus"
  ) {
    return variant;
  }

  return "sunset";
}

function isLikelyDomain(value: string) {
  const domain = normalizeDomain(value);

  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(domain);
}

function niceNameFromDomain(domain: string) {
  const firstPart = normalizeDomain(domain).split(".")[0] || domain;

  return firstPart
    .split("-")
    .filter(Boolean)
    .map((part) => part.slice(0, 1).toUpperCase() + part.slice(1))
    .join(" ");
}

function companySuggestionToRecord(
  suggestion: CompanySuggestion,
  index: number,
): RecordItem | null {
  const domain = normalizeDomain(suggestion.domain || "");
  const name = cleanText(suggestion.name) || niceNameFromDomain(domain);

  if (!name && !domain) return null;

  return {
    id: `brandfetch_${domain || name.toLowerCase()}_${index}`,
    name,
    domain,
    logoUrl: suggestion.logoUrl || suggestion.icon || "",
  };
}

function typedCompanyToRecord(query: string): RecordItem | null {
  const trimmed = query.trim();

  if (!trimmed || !isLikelyDomain(trimmed)) return null;

  const domain = normalizeDomain(trimmed);

  return {
    id: `typed_${domain}`,
    name: niceNameFromDomain(domain),
    domain,
    logoUrl: faviconUrl(domain),
  };
}

function hashString(value: string) {
  let hash = 0;
  const input = String(value || "avatar");

  for (let i = 0; i < input.length; i += 1) {
    hash = (hash << 5) - hash + input.charCodeAt(i);
    hash |= 0;
  }

  return Math.abs(hash);
}

function BoringAvatar({
  name,
  seed,
  size = 28,
  variantIndex,
}: {
  name: string;
  seed?: string;
  size?: number;
  variantIndex?: number;
}) {
  const reactId = useId();
  const avatarSeed = `${name || "avatar"}-${seed || ""}`;
  const hash = hashString(avatarSeed);

  const variant =
    AVATAR_VARIANTS[
      typeof variantIndex === "number"
        ? Math.abs(variantIndex) % AVATAR_VARIANTS.length
        : hash % AVATAR_VARIANTS.length
    ];

  const safeId = `${reactId.replace(/[^a-zA-Z0-9_-]/g, "")}-${hash}`;
  const maskId = `task-avatar-mask-${safeId}`;
  const filterId = `task-avatar-filter-${safeId}`;

  return (
    <svg
      viewBox="0 0 80 80"
      fill="none"
      role="img"
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      className="block"
    >
      <mask
        id={maskId}
        maskUnits="userSpaceOnUse"
        x="0"
        y="0"
        width="80"
        height="80"
      >
        <rect width="80" height="80" rx="160" fill="#FFFFFF" />
      </mask>

      <g mask={`url(#${maskId})`}>
        <rect width="80" height="80" fill={variant.bg} />

        <path
          filter={`url(#${filterId})`}
          d="M32.414 59.35L50.376 70.5H72.5v-71H33.728L26.5 13.381l19.057 27.08L32.414 59.35z"
          fill={variant.p1}
          transform={variant.t1}
        />

        <path
          filter={`url(#${filterId})`}
          d="M22.216 24L0 46.75l14.108 38.129L78 86l-3.081-59.276-22.378 4.005 12.972 20.186-23.35 27.395L22.215 24z"
          fill={variant.p2}
          transform={variant.t2}
          style={{ mixBlendMode: "overlay" }}
        />
      </g>

      <defs>
        <filter
          id={filterId}
          filterUnits="userSpaceOnUse"
          colorInterpolationFilters="sRGB"
        >
          <feFlood floodOpacity="0" result="BackgroundImageFix" />
          <feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape" />
          <feGaussianBlur stdDeviation="7" result="effect1_foregroundBlur" />
        </filter>
      </defs>
    </svg>
  );
}

function Avatar({
  name,
  seed,
  size = 18,
  variantIndex,
}: {
  name: string;
  seed?: string;
  size?: number;
  variantIndex?: number;
}) {
  return (
    <span
      className="relative grid shrink-0 place-items-center overflow-hidden rounded-full bg-white"
      style={{ width: size, height: size }}
      title={name}
    >
      <BoringAvatar
        name={name || "avatar"}
        seed={seed}
        size={size}
        variantIndex={variantIndex}
      />
    </span>
  );
}

function LogoMark({
  domain,
  label,
  logoUrl,
  size = 18,
}: {
  domain: string;
  label: string;
  logoUrl?: string;
  size?: number;
}) {
  const [attempt, setAttempt] = useState(0);
  const cleanDomain = normalizeDomain(domain || "");

  const sources = [
    logoUrl || "",
    cleanDomain ? brandfetchUrl(cleanDomain) : "",
    cleanDomain ? faviconUrl(cleanDomain) : "",
  ].filter(Boolean);

  const src = sources[attempt];

  if (!src || !cleanDomain) {
    return (
      <span
        className="grid shrink-0 place-items-center rounded-[6px] bg-[#F1F1F1] text-[10px] font-semibold text-black/45 ring-1 ring-black/[0.06]"
        style={{ width: size, height: size }}
      >
        {label.slice(0, 1).toUpperCase()}
      </span>
    );
  }

  return (
    <span
      className="grid shrink-0 place-items-center overflow-hidden rounded-[6px] bg-white ring-1 ring-black/[0.08]"
      style={{ width: size, height: size }}
    >
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        className="block h-full w-full object-cover"
        loading="lazy"
        decoding="async"
        onError={() => setAttempt((current) => current + 1)}
      />
    </span>
  );
}

function getDueInfo(
  dueDate: string,
  done: boolean,
): { label: string; color: string; group: DueGroup } {
  if (done) return { label: "", color: "text-black/35", group: "Completed" };

  if (!dueDate) {
    return { label: "No date", color: "text-black/35", group: "No date" };
  }

  const due = parseISODate(dueDate);
  if (!due)
    return { label: "No date", color: "text-black/35", group: "No date" };

  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dueStart = new Date(due.getFullYear(), due.getMonth(), due.getDate());
  const diff = Math.round(
    (dueStart.getTime() - todayStart.getTime()) / 86400000,
  );

  const weekEnd = new Date(todayStart);
  weekEnd.setDate(todayStart.getDate() + 6);

  if (diff < -1) {
    return {
      label: `Due ${Math.abs(diff)} days ago`,
      color: "text-[#D66A5D]",
      group: "Overdue",
    };
  }

  if (diff === -1) {
    return {
      label: "Due yesterday",
      color: "text-[#D66A5D]",
      group: "Overdue",
    };
  }

  if (diff === 0) {
    return {
      label: "Due today",
      color: "text-[#7A74FF]",
      group: "Today",
    };
  }

  if (diff === 1) {
    return {
      label: "Due tomorrow",
      color: "text-[#7A74FF]",
      group: "This week",
    };
  }

  if (dueStart <= weekEnd) {
    return {
      label: `Due in ${diff} days`,
      color: "text-[#7A74FF]",
      group: "This week",
    };
  }

  return {
    label: `Due ${due.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: due.getFullYear() !== now.getFullYear() ? "numeric" : undefined,
    })}`,
    color: "text-black/55",
    group: "Upcoming",
  };
}

function dueButtonLabel(value: string) {
  if (!value) return "No date";

  const today = todayISO();
  if (value === today) return "Today";

  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowISO = `${tomorrow.getFullYear()}-${String(
    tomorrow.getMonth() + 1,
  ).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}`;

  if (value === tomorrowISO) return "Tomorrow";

  const date = parseISODate(value);
  if (!date) return "No date";

  return date.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year:
      date.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined,
  });
}

function getTaskRecord(task: TaskItem): RecordItem | null {
  const name = task.recordName || "";
  const domain = task.recordDomain || "";

  if (!name && !domain) return null;

  return {
    id:
      task.recordId && task.recordSource
        ? `${task.recordSource}:${task.recordId}`
        : domain || name,
    recordId: task.recordId,
    source: task.recordSource,
    name: name || domain,
    domain,
  };
}

function getTaskGroupKey(task: TaskItem, groupBy: TasksGroupBy) {
  if (groupBy === "assignee")
    return `assignee:${task.assignedTo || CURRENT_USER_NAME}`;
  if (groupBy === "record")
    return `record:${task.recordDomain || task.recordName || "none"}`;
  if (groupBy === "creationDate") return "created:today";
  return getDueInfo(task.dueDate, task.done).group;
}

function getTaskGroupLabel(task: TaskItem, groupBy: TasksGroupBy) {
  if (groupBy === "assignee") return task.assignedTo || CURRENT_USER_NAME;
  if (groupBy === "record") return task.recordName || "No record";
  if (groupBy === "creationDate") return "Created today";
  return getDueInfo(task.dueDate, task.done).group;
}

function buildTaskGroups(tasks: TaskItem[], groupBy: TasksGroupBy) {
  if (groupBy === "dueDate") {
    const dueMap = new Map<DueGroup, TaskItem[]>();
    GROUP_ORDER.forEach((group) => dueMap.set(group, []));

    tasks.forEach((task) => {
      const group = getDueInfo(task.dueDate, task.done).group;
      dueMap.get(group)?.push(task);
    });

    return GROUP_ORDER.filter(
      (group) => (dueMap.get(group)?.length || 0) > 0,
    ).map((group) => ({
      key: group,
      label: group,
      tasks: dueMap.get(group) || [],
    }));
  }

  const map = new Map<
    string,
    { key: string; label: string; tasks: TaskItem[] }
  >();

  tasks.forEach((task) => {
    const key = getTaskGroupKey(task, groupBy);
    const label = getTaskGroupLabel(task, groupBy);
    const existing = map.get(key);

    if (existing) {
      existing.tasks.push(task);
      return;
    }

    map.set(key, { key, label, tasks: [task] });
  });

  return Array.from(map.values());
}

function groupByLabel(groupBy: TasksGroupBy) {
  if (groupBy === "assignee") return "Assignee";
  if (groupBy === "record") return "Related to";
  if (groupBy === "creationDate") return "Creation date";
  return "Due date";
}

function sortByLabel(sortBy: TasksSortBy) {
  if (sortBy === "title") return "Task title";
  if (sortBy === "record") return "Related to";
  if (sortBy === "assignee") return "Assignee";
  if (sortBy === "creationDate") return "Creation date";
  return "Due date";
}

function filterLabel(filter: TaskFilter) {
  if (filter === "all") return "All tasks";
  if (filter === "completed") return "Completed tasks";
  return "Open tasks";
}

function sortTasks(tasks: TaskItem[], sortBy: TasksSortBy) {
  const sorted = [...tasks];

  if (sortBy === "title") {
    return sorted.sort((a, b) => (a.title || "").localeCompare(b.title || ""));
  }

  if (sortBy === "record") {
    return sorted.sort((a, b) =>
      (a.recordName || "").localeCompare(b.recordName || ""),
    );
  }

  if (sortBy === "assignee") {
    return sorted.sort((a, b) =>
      (a.assignedTo || "").localeCompare(b.assignedTo || ""),
    );
  }

  if (sortBy === "creationDate") {
    return sorted;
  }

  return sorted.sort((a, b) => {
    if (!a.dueDate && !b.dueDate) return 0;
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate.localeCompare(b.dueDate);
  });
}


function getRelationshipRecord(
  id: string,
  data: Record<string, unknown>,
  source: "relationship" | "watchlist",
): RecordItem {
  const redditUsername = cleanText(
    data.redditUsername ||
      data.username ||
      data.authorUsername,
  ).replace(/^u\//i, "");

  const name =
    cleanText(
      data.displayName ||
        data.personName ||
        data.name ||
        data.company ||
        data.companyName,
    ) ||
    (redditUsername ? `u/${redditUsername}` : "Relationship");

  const website = cleanText(
    data.websiteUrl ||
      data.website ||
      data.companyWebsite ||
      data.domain,
  );

  const domain = isLikelyDomain(website)
    ? normalizeDomain(website)
    : "";

  const avatarUrl = cleanText(
    data.avatarUrl ||
      data.authorAvatarUrl ||
      data.profileImage,
  );

  return {
    id: `${source}:${id}`,
    recordId: id,
    source,
    name,
    domain,
    logoUrl: avatarUrl || undefined,
  };
}

function mergeRecords(records: RecordItem[]) {
  const seen = new Set<string>();
  const output: RecordItem[] = [];

  records.forEach((record) => {
    const key =
      normalizeDomain(record.domain || "") ||
      record.name.trim().toLowerCase() ||
      record.id;

    if (!key || seen.has(key)) return;

    seen.add(key);
    output.push(record);
  });

  return output;
}

function TopTab({
  icon,
  label,
  count,
}: {
  icon: ReactNode;
  label: string;
  count: number;
}) {
  return (
    <button
      type="button"
      className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-black/[0.09] bg-white px-2.5 text-[13px] font-medium tracking-[-0.01em] text-[#202020] shadow-[0_1px_1px_rgba(0,0,0,0.025)] transition hover:bg-[#FAFAFA]"
    >
      <span className="text-black/55">{icon}</span>
      <span>{label}</span>
      <span className="ml-0.5 text-[11px] font-semibold text-black/30">
        {count}
      </span>
    </button>
  );
}

function ToolbarButton({
  children,
  active,
  onClick,
}: {
  children: ReactNode;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2.5 text-[12px] font-medium tracking-[-0.005em] shadow-[0_1px_1px_rgba(0,0,0,0.025)] transition",
        active
          ? "border-black/[0.13] bg-[#F7F7F7] text-[#202020]"
          : "border-black/[0.09] bg-white text-[#333333] hover:border-black/[0.13] hover:bg-[#FAFAFA]",
      ].join(" ")}
    >
      {children}
    </button>
  );
}

function IconToolbarButton({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={[
        "grid h-7 w-7 place-items-center rounded-[6px] border shadow-[0_1px_1px_rgba(0,0,0,0.025)] transition",
        active
          ? "border-black/[0.13] bg-[#F7F7F7] text-[#202020]"
          : "border-black/[0.09] bg-white text-black/55 hover:border-black/[0.13] hover:bg-[#FAFAFA] hover:text-[#202020]",
      ].join(" ")}
    >
      {children}
    </button>
  );
}

function ToggleSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onChange();
      }}
      className={[
        "relative h-[18px] w-[32px] rounded-full border transition-colors duration-200",
        checked
          ? "border-[#8677FF] bg-[#8677FF]"
          : "border-[#D8D8D8] bg-[#E9E9E9] hover:bg-[#E3E3E3]",
      ].join(" ")}
      aria-pressed={checked}
    >
      <span
        className={[
          "absolute top-1/2 h-[14px] w-[14px] -translate-y-1/2 rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.18)] transition-all duration-200",
          checked ? "left-[15px]" : "left-[2px]",
        ].join(" ")}
      />
    </button>
  );
}

function AnimatedMenu({
  open,
  align = "left",
  width = 232,
  children,
}: {
  open: boolean;
  align?: "left" | "right";
  width?: number;
  children: ReactNode;
}) {
  return (
    <AnimatePresence initial={false}>
      {open ? (
        <motion.div
          role="presentation"
          className={[
            "absolute top-[calc(100%+8px)] z-[100]",
            align === "right" ? "right-0" : "left-0",
          ].join(" ")}
          initial={{ opacity: 0, y: -6, scale: 0.965, filter: "blur(4px)" }}
          animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
          exit={{ opacity: 0, y: -5, scale: 0.97, filter: "blur(4px)" }}
          transition={{ duration: 0.24, ease: MENU_EASE }}
          style={{
            transformOrigin: align === "right" ? "top right" : "top left",
          }}
        >
          <motion.div
            role="menu"
            aria-orientation="vertical"
            layout
            transition={{ duration: 0.28, ease: MENU_EASE }}
            className="min-w-[8rem] overflow-hidden rounded-lg border border-black/[0.04] bg-white text-[#999999] shadow-[0px_1px_2px_rgba(0,0,0,0.03),0px_8px_24px_rgba(0,0,0,0.04)]"
            style={{ width }}
          >
            {children}
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

function SortMenu({
  open,
  sortBy,
  onChange,
}: {
  open: boolean;
  sortBy: TasksSortBy;
  onChange: (sortBy: TasksSortBy) => void;
}) {
  const options: Array<{ value: TasksSortBy; label: string; icon: ReactNode }> =
    [
      {
        value: "dueDate",
        label: "Due date",
        icon: <CalendarDays size={14} strokeWidth={2} />,
      },
      {
        value: "title",
        label: "Task title",
        icon: <ListTodo size={14} strokeWidth={2} />,
      },
      {
        value: "record",
        label: "Related to",
        icon: <Store size={14} strokeWidth={2} />,
      },
      {
        value: "assignee",
        label: "Assignee",
        icon: <UserRound size={14} strokeWidth={2} />,
      },
      {
        value: "creationDate",
        label: "Creation date",
        icon: <Calendar size={14} strokeWidth={2} />,
      },
    ];

  return (
    <AnimatedMenu open={open} width={220}>
      <motion.div
        initial={{ opacity: 0, x: -8, filter: "blur(3px)" }}
        animate={{ opacity: 1, x: 0, filter: "blur(0px)" }}
        exit={{ opacity: 0, x: -8, filter: "blur(3px)" }}
        transition={{ duration: 0.2, ease: MENU_EASE }}
        className="p-[5px]"
      >
        <div className="px-2 pb-1 pt-1.5 text-sm font-medium text-[#999999]">
          Sort tasks by
        </div>

        {options.map((option) => {
          const selected = sortBy === option.value;

          return (
            <button
              key={option.value}
              type="button"
              onClick={() => onChange(option.value)}
              className={[
                "relative flex h-8 w-full cursor-default select-none items-center gap-2 rounded-sm px-2 text-left text-sm font-medium outline-none transition-colors duration-100 ease-out",
                selected
                  ? "bg-[#F5F5F5] text-[#181925]"
                  : "text-[#181925] hover:bg-[#F5F5F5] hover:text-[#181925]",
              ].join(" ")}
            >
              <span className="flex h-4 w-4 shrink-0 items-center justify-center text-[#999999]">
                {option.icon}
              </span>
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {selected ? (
                <Check size={14} strokeWidth={2.2} className="text-[#4F3BF4]" />
              ) : null}
            </button>
          );
        })}
      </motion.div>
    </AnimatedMenu>
  );
}

function FilterMenu({
  open,
  filter,
  onChange,
}: {
  open: boolean;
  filter: TaskFilter;
  onChange: (filter: TaskFilter) => void;
}) {
  const options: Array<{ value: TaskFilter; label: string; icon: ReactNode }> =
    [
      {
        value: "open",
        label: "Open tasks",
        icon: <ListTodo size={14} strokeWidth={2} />,
      },
      {
        value: "completed",
        label: "Completed tasks",
        icon: <Check size={14} strokeWidth={2} />,
      },
      {
        value: "all",
        label: "All tasks",
        icon: <Settings2 size={14} strokeWidth={2} />,
      },
    ];

  return (
    <AnimatedMenu open={open} width={220}>
      <motion.div
        initial={{ opacity: 0, x: -8, filter: "blur(3px)" }}
        animate={{ opacity: 1, x: 0, filter: "blur(0px)" }}
        exit={{ opacity: 0, x: -8, filter: "blur(3px)" }}
        transition={{ duration: 0.2, ease: MENU_EASE }}
        className="p-[5px]"
      >
        <div className="px-2 pb-1 pt-1.5 text-sm font-medium text-[#999999]">
          Filter tasks
        </div>

        {options.map((option) => {
          const selected = filter === option.value;

          return (
            <button
              key={option.value}
              type="button"
              onClick={() => onChange(option.value)}
              className={[
                "relative flex h-8 w-full cursor-default select-none items-center gap-2 rounded-sm px-2 text-left text-sm font-medium outline-none transition-colors duration-100 ease-out",
                selected
                  ? "bg-[#F5F5F5] text-[#181925]"
                  : "text-[#181925] hover:bg-[#F5F5F5] hover:text-[#181925]",
              ].join(" ")}
            >
              <span className="flex h-4 w-4 shrink-0 items-center justify-center text-[#999999]">
                {option.icon}
              </span>
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {selected ? (
                <Check size={14} strokeWidth={2.2} className="text-[#4F3BF4]" />
              ) : null}
            </button>
          );
        })}
      </motion.div>
    </AnimatedMenu>
  );
}

function ViewSettingsMenu({
  open,
  panel,
  groupBy,
  showCompleted,
  onPanelChange,
  onGroupByChange,
  onShowCompletedChange,
}: {
  open: boolean;
  panel: ViewSettingsPanel;
  groupBy: TasksGroupBy;
  showCompleted: boolean;
  onPanelChange: (panel: ViewSettingsPanel) => void;
  onGroupByChange: (groupBy: TasksGroupBy) => void;
  onShowCompletedChange: (value: boolean) => void;
}) {
  const groupOptions: Array<{
    value: TasksGroupBy;
    label: string;
    icon: ReactNode;
  }> = [
    {
      value: "dueDate",
      label: "Due date",
      icon: <CalendarDays size={14} strokeWidth={2} />,
    },
    {
      value: "assignee",
      label: "Assignee",
      icon: <UserRound size={14} strokeWidth={2} />,
    },
    {
      value: "record",
      label: "Related to",
      icon: <Store size={14} strokeWidth={2} />,
    },
    {
      value: "creationDate",
      label: "Creation date",
      icon: <Calendar size={14} strokeWidth={2} />,
    },
  ];

  return (
    <AnimatePresence
      initial={false}
      onExitComplete={() => {
        if (!open) onPanelChange("main");
      }}
    >
      {open ? (
        <motion.div
          className="absolute right-0 top-[calc(100%+8px)] z-[100]"
          initial={{ opacity: 0, y: -6, scale: 0.965, filter: "blur(4px)" }}
          animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
          exit={{ opacity: 0, y: -5, scale: 0.97, filter: "blur(4px)" }}
          transition={{ duration: 0.24, ease: MENU_EASE }}
          style={{ transformOrigin: "top right" }}
        >
          <motion.div
            layout
            transition={{ duration: 0.28, ease: MENU_EASE }}
            className="w-[256px] min-w-[8rem] overflow-hidden rounded-lg border border-black/[0.04] bg-white text-[#999999] shadow-[0px_1px_2px_rgba(0,0,0,0.03),0px_8px_24px_rgba(0,0,0,0.04)]"
          >
            <AnimatePresence initial={false} mode="wait">
              {panel === "group" ? (
                <motion.div
                  key="group-panel"
                  initial={{ opacity: 0, x: 8, filter: "blur(3px)" }}
                  animate={{ opacity: 1, x: 0, filter: "blur(0px)" }}
                  exit={{ opacity: 0, x: 8, filter: "blur(3px)" }}
                  transition={{ duration: 0.2, ease: MENU_EASE }}
                  className="p-[5px]"
                >
                  <button
                    type="button"
                    onClick={() => onPanelChange("main")}
                    className="flex h-8 w-full cursor-pointer items-center gap-1 rounded-sm px-2 text-left text-sm font-medium text-[#999999] transition-colors duration-150 hover:bg-[#F5F5F5] hover:text-[#181925]"
                  >
                    <ChevronLeft size={16} strokeWidth={1.5} />
                    Group by
                  </button>

                  {groupOptions.map((option) => {
                    const selected = groupBy === option.value;

                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => {
                          onGroupByChange(option.value);
                          onPanelChange("main");
                        }}
                        className={[
                          "relative flex h-8 w-full cursor-default select-none items-center gap-2 rounded-sm px-2 text-left text-sm font-medium outline-none transition-colors duration-100 ease-out",
                          selected
                            ? "bg-[#F5F5F5] text-[#181925]"
                            : "text-[#181925] hover:bg-[#F5F5F5] hover:text-[#181925]",
                        ].join(" ")}
                      >
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center text-[#999999]">
                          {option.icon}
                        </span>
                        <span className="min-w-0 flex-1 truncate">
                          {option.label}
                        </span>
                        {selected ? (
                          <Check
                            size={14}
                            strokeWidth={2.2}
                            className="text-[#4F3BF4]"
                          />
                        ) : null}
                      </button>
                    );
                  })}
                </motion.div>
              ) : (
                <motion.div
                  key="main-panel"
                  initial={{ opacity: 0, x: -8, filter: "blur(3px)" }}
                  animate={{ opacity: 1, x: 0, filter: "blur(0px)" }}
                  exit={{ opacity: 0, x: -8, filter: "blur(3px)" }}
                  transition={{ duration: 0.2, ease: MENU_EASE }}
                  className="p-[5px]"
                >
                  <button
                    type="button"
                    onClick={() => onPanelChange("group")}
                    className="relative flex h-8 w-full cursor-default select-none items-center gap-2 rounded-sm px-2 text-left text-sm font-medium text-[#181925] outline-none transition-colors duration-100 ease-out hover:bg-[#F5F5F5] hover:text-[#181925]"
                  >
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center text-[#999999]">
                      <Settings2 size={14} strokeWidth={2} />
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      Grouped by{" "}
                      <span className="font-medium text-[#666666]">
                        {groupByLabel(groupBy)}
                      </span>
                    </span>
                    <ChevronRight
                      size={16}
                      strokeWidth={1.5}
                      className="text-[#999999]"
                    />
                  </button>

                  <button
                    type="button"
                    onClick={() => onShowCompletedChange(!showCompleted)}
                    className="relative mt-1 flex h-8 w-full cursor-default select-none items-center gap-2 rounded-sm px-2 text-left text-sm font-medium text-[#181925] outline-none transition-colors duration-100 ease-out hover:bg-[#F5F5F5] hover:text-[#181925]"
                  >
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center text-[#999999]">
                      <Check size={14} strokeWidth={2} />
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      Show completed tasks
                    </span>
                    <ToggleSwitch
                      checked={showCompleted}
                      onChange={() => onShowCompletedChange(!showCompleted)}
                    />
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

function CalendarPicker({
  value,
  onChange,
  onClose,
}: {
  value: string;
  onChange: (value: string) => void;
  onClose: () => void;
}) {
  const today = new Date();
  const currentValue = parseISODate(value);
  const [year, setYear] = useState(
    currentValue ? currentValue.getFullYear() : today.getFullYear(),
  );
  const [month, setMonth] = useState(
    currentValue ? currentValue.getMonth() : today.getMonth(),
  );
  const pickerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function close(event: MouseEvent) {
      const target = event.target as Node;
      if (pickerRef.current?.contains(target)) return;
      onClose();
    }

    document.addEventListener("mousedown", close);

    return () => {
      document.removeEventListener("mousedown", close);
    };
  }, [onClose]);

  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const startOffset = (firstDay + 6) % 7;
  const cells: Array<number | null> = [];

  for (let i = 0; i < startOffset; i += 1) cells.push(null);
  for (let day = 1; day <= daysInMonth; day += 1) cells.push(day);

  function selectDay(day: number) {
    const next = `${year}-${String(month + 1).padStart(2, "0")}-${String(
      day,
    ).padStart(2, "0")}`;
    onChange(next);
    onClose();
  }

  function quick(offset: number | null) {
    if (offset === null) {
      onChange("");
      onClose();
      return;
    }

    const date = new Date(today);
    date.setDate(today.getDate() + offset);
    const next = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(
      2,
      "0",
    )}-${String(date.getDate()).padStart(2, "0")}`;

    onChange(next);
    onClose();
  }

  const selectedISO = value;
  const todayValue = todayISO();
  const monthName = new Date(year, month).toLocaleDateString("en-US", {
    month: "long",
  });

  return (
    <motion.div
      ref={pickerRef}
      initial={{ opacity: 0, y: -6, scale: 0.965, filter: "blur(4px)" }}
      animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
      exit={{ opacity: 0, y: -5, scale: 0.97, filter: "blur(4px)" }}
      transition={{ duration: 0.18, ease: MENU_EASE }}
      className="absolute left-0 top-[calc(100%+8px)] z-[120] w-[240px] overflow-hidden rounded-[12px] border border-black/[0.06] bg-white shadow-[0_12px_36px_rgba(24,25,37,0.12),0_1px_2px_rgba(24,25,37,0.06)]"
      style={{ transformOrigin: "top left" }}
    >
      <div className="flex items-center justify-between px-3 pb-1 pt-3">
        <button
          type="button"
          onClick={() => {
            if (month === 0) {
              setMonth(11);
              setYear((current) => current - 1);
              return;
            }
            setMonth((current) => current - 1);
          }}
          className="grid h-6 w-6 place-items-center rounded-[6px] text-black/45 hover:bg-black/[0.04] hover:text-black/70"
        >
          <ChevronLeft size={15} />
        </button>

        <div className="text-[13px] font-semibold tracking-[-0.01em] text-[#181925]">
          {monthName} {year}
        </div>

        <button
          type="button"
          onClick={() => {
            if (month === 11) {
              setMonth(0);
              setYear((current) => current + 1);
              return;
            }
            setMonth((current) => current + 1);
          }}
          className="grid h-6 w-6 place-items-center rounded-[6px] text-black/45 hover:bg-black/[0.04] hover:text-black/70"
        >
          <ChevronRight size={15} />
        </button>
      </div>

      <div className="grid grid-cols-7 px-2 pb-0.5">
        {["M", "T", "W", "T", "F", "S", "S"].map((day, index) => (
          <div
            key={`${day}-${index}`}
            className="flex h-7 items-center justify-center text-[11px] font-medium text-black/30"
          >
            {day}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7 px-2 pb-2">
        {cells.map((day, index) => {
          if (!day) return <div key={index} />;

          const iso = `${year}-${String(month + 1).padStart(2, "0")}-${String(
            day,
          ).padStart(2, "0")}`;
          const selected = iso === selectedISO;
          const isToday = iso === todayValue;

          return (
            <button
              key={index}
              type="button"
              onClick={() => selectDay(day)}
              className={[
                "grid h-7 place-items-center rounded-full text-[12px] font-medium transition",
                selected
                  ? "bg-[#8677FF] text-white"
                  : isToday
                    ? "text-[#8677FF] hover:bg-black/[0.035]"
                    : "text-[#343434] hover:bg-black/[0.035]",
              ].join(" ")}
            >
              {day}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap gap-1 border-t border-black/[0.06] px-3 py-2.5">
        {[
          ["Today", 0],
          ["Tomorrow", 1],
          ["Next week", 7],
          ["No date", null],
        ].map(([label, offset]) => (
          <button
            key={String(label)}
            type="button"
            onClick={() => quick(offset as number | null)}
            className="inline-flex h-7 items-center gap-1 rounded-[6px] px-2 text-[12px] font-medium text-black/55 hover:bg-black/[0.035] hover:text-[#181925]"
          >
            <Calendar size={13} className="text-black/35" />
            {label}
          </button>
        ))}
      </div>
    </motion.div>
  );
}

function RecordPicker({
  records,
  onSelect,
  onClose,
}: {
  records: RecordItem[];
  onSelect: (record: RecordItem) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [companySuggestions, setCompanySuggestions] = useState<
    CompanySuggestion[]
  >([]);
  const [isSearchingCompanies, setIsSearchingCompanies] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    function close(event: MouseEvent) {
      const target = event.target as Node;
      if (pickerRef.current?.contains(target)) return;
      onClose();
    }

    document.addEventListener("mousedown", close);

    return () => {
      document.removeEventListener("mousedown", close);
    };
  }, [onClose]);

  useEffect(() => {
    const cleanQuery = query.trim();

    if (cleanQuery.length < 2) {
      setCompanySuggestions([]);
      setIsSearchingCompanies(false);
      return;
    }

    let cancelled = false;
    setIsSearchingCompanies(true);

    const timeout = window.setTimeout(async () => {
      try {
        const response = await fetch(
          `/api/company-search?q=${encodeURIComponent(cleanQuery)}`,
        );

        const json = (await response.json()) as {
          results?: CompanySuggestion[];
        };

        if (cancelled) return;

        setCompanySuggestions(Array.isArray(json.results) ? json.results : []);
      } catch (error) {
        if (!cancelled) {
          console.error("Company search failed:", error);
          setCompanySuggestions([]);
        }
      } finally {
        if (!cancelled) setIsSearchingCompanies(false);
      }
    }, 240);

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [query]);

  const filteredRecords = useMemo(() => {
    const cleanQuery = query.trim().toLowerCase();

    if (!cleanQuery) return records;

    const localMatches = records.filter((record) =>
      [record.name, record.domain].join(" ").toLowerCase().includes(cleanQuery),
    );

    const brandfetchMatches = companySuggestions
      .map(companySuggestionToRecord)
      .filter((record): record is RecordItem => Boolean(record));

    const typedDomainRecord = typedCompanyToRecord(query);

    return mergeRecords([
      ...brandfetchMatches,
      ...localMatches,
      ...(typedDomainRecord ? [typedDomainRecord] : []),
    ]);
  }, [companySuggestions, query, records]);

  return (
    <motion.div
      ref={pickerRef}
      initial={{ opacity: 0, y: -6, scale: 0.965, filter: "blur(4px)" }}
      animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
      exit={{ opacity: 0, y: -5, scale: 0.97, filter: "blur(4px)" }}
      transition={{ duration: 0.18, ease: MENU_EASE }}
      className="absolute left-0 top-[calc(100%+8px)] z-[120] w-[292px] overflow-hidden rounded-[12px] border border-black/[0.06] bg-white shadow-[0_12px_36px_rgba(24,25,37,0.12),0_1px_2px_rgba(24,25,37,0.06)]"
      style={{ transformOrigin: "top left" }}
    >
      <div className="border-b border-black/[0.06] px-3 py-2">
        <div className="relative">
          <Search
            size={14}
            className="pointer-events-none absolute left-0 top-1/2 -translate-y-1/2 text-black/25"
          />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find a company, lead, or project..."
            className="h-8 w-full border-0 bg-transparent pl-5 pr-2 text-[14px] font-medium tracking-[-0.01em] text-[#202020] outline-none placeholder:text-black/30"
          />
        </div>
      </div>

      <div className="max-h-[268px] overflow-auto p-1.5">
        <div className="flex items-center justify-between px-2 pb-1 pt-1">
          <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-black/35">
            Related items
          </span>

          {isSearchingCompanies ? (
            <span className="text-[11px] font-medium text-black/28">
              Searching...
            </span>
          ) : null}
        </div>

        {filteredRecords.length === 0 ? (
          <div className="flex h-20 items-center justify-center text-[13px] font-medium text-black/35">
            No related items found
          </div>
        ) : null}

        {filteredRecords.map((record) => (
          <button
            key={`${record.id}-${record.name}-${record.domain}`}
            type="button"
            onClick={() => {
              onSelect(record);
              onClose();
            }}
            className="flex w-full items-center gap-2.5 rounded-[8px] px-2 py-2 text-left transition hover:bg-black/[0.035]"
          >
            <LogoMark
              domain={record.domain}
              label={record.name}
              logoUrl={record.logoUrl}
              size={20}
            />

            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-medium tracking-[-0.01em] text-[#202020]">
                {record.name}
              </span>
              {record.domain ? (
                <span className="mt-0.5 block truncate text-[12px] font-medium text-black/38">
                  {record.domain}
                </span>
              ) : null}
            </span>
          </button>
        ))}
      </div>
    </motion.div>
  );
}

function RecordPill({ record }: { record: RecordItem }) {
  return (
    <span className="inline-flex h-[24px] max-w-[180px] items-center gap-1.5 rounded-full border border-black/[0.08] bg-white px-2 pr-2.5 text-[13px] font-medium text-[#202020] shadow-[0_1px_1px_rgba(0,0,0,0.025)]">
      <LogoMark
        domain={record.domain}
        label={record.name}
        logoUrl={record.logoUrl}
        size={16}
      />
      <span className="truncate">{record.name}</span>
    </span>
  );
}

function SidebarProfileAvatar({
  name,
  assignee,
  size = 18,
}: {
  name: string;
  assignee?: AssigneeItem;
  size?: number;
}) {
  const cleanName = cleanText(name) || cleanText(assignee?.name) || "User";
  const initial = cleanName.slice(0, 1).toUpperCase();
  const profileType = cleanText(assignee?.profileType).toLowerCase();
  const profileImageUrl = cleanText(assignee?.profileImageUrl);
  const boringAvatar = assignee?.boringAvatar;
  const avatarSeed =
    cleanText(boringAvatar?.seed) ||
    cleanText(boringAvatar?.name) ||
    cleanText(assignee?.seed) ||
    cleanName;
  const avatarColors =
    boringAvatar?.colors
      ?.map((color) => cleanText(color))
      .filter(Boolean) || [];

  if (profileType === "uploaded_image" && profileImageUrl) {
    return (
      <span
        className="block shrink-0 overflow-hidden rounded-full bg-[#F1F1F1]"
        style={{ width: size, height: size }}
        title={cleanName}
      >
        <img
          src={profileImageUrl}
          alt=""
          width={size}
          height={size}
          className="block h-full w-full object-cover"
          loading="lazy"
          decoding="async"
        />
      </span>
    );
  }

  if (boringAvatar && avatarSeed) {
    return (
      <span
        className="block shrink-0 overflow-hidden rounded-full bg-[#F1F1F1]"
        style={{ width: size, height: size }}
        title={cleanName}
      >
        <BoringAvatarProfile
          size={size}
          name={avatarSeed}
          colors={
            avatarColors.length > 0
              ? avatarColors
              : DEFAULT_BORING_AVATAR_COLORS
          }
          variant={normalizeBoringAvatarVariant(boringAvatar.variant)}
        />
      </span>
    );
  }

  if (profileImageUrl) {
    return (
      <span
        className="block shrink-0 overflow-hidden rounded-full bg-[#F1F1F1]"
        style={{ width: size, height: size }}
        title={cleanName}
      >
        <img
          src={profileImageUrl}
          alt=""
          width={size}
          height={size}
          className="block h-full w-full object-cover"
          loading="lazy"
          decoding="async"
        />
      </span>
    );
  }

  return (
    <span
      className="grid shrink-0 place-items-center rounded-full bg-[#7A74FF] font-semibold text-white"
      style={{
        width: size,
        height: size,
        fontSize: Math.max(9, Math.round(size * 0.5)),
      }}
      aria-hidden="true"
      title={cleanName}
    >
      {initial}
    </span>
  );
}

function AssigneePill({
  name = CURRENT_USER_NAME,
  assignee,
}: {
  name?: string;
  assignee?: AssigneeItem;
}) {
  const displayName = cleanText(name) || CURRENT_USER_NAME;

  return (
    <span className="inline-flex h-[24px] max-w-[180px] items-center gap-1.5 rounded-full bg-black/[0.025] px-1.5 pr-2.5 text-[13px] font-medium text-[#555555]">
      <SidebarProfileAvatar
        name={displayName}
        assignee={assignee}
        size={18}
      />
      <span className="truncate">{displayName}</span>
    </span>
  );
}

function AssigneePicker({
  assignees,
  onSelect,
  onClose,
}: {
  assignees: AssigneeItem[];
  onSelect: (assignee: AssigneeItem) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    function close(event: MouseEvent) {
      const target = event.target as Node;
      if (pickerRef.current?.contains(target)) return;
      onClose();
    }

    document.addEventListener("mousedown", close);

    return () => {
      document.removeEventListener("mousedown", close);
    };
  }, [onClose]);

  const filteredAssignees = useMemo(() => {
    const cleanQuery = query.trim().toLowerCase();

    if (!cleanQuery) return assignees;

    return assignees.filter((assignee) =>
      [assignee.name, assignee.email, assignee.role]
        .join(" ")
        .toLowerCase()
        .includes(cleanQuery),
    );
  }, [assignees, query]);

  return (
    <motion.div
      ref={pickerRef}
      initial={{ opacity: 0, y: -6, scale: 0.965, filter: "blur(4px)" }}
      animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
      exit={{ opacity: 0, y: -5, scale: 0.97, filter: "blur(4px)" }}
      transition={{ duration: 0.18, ease: MENU_EASE }}
      className="absolute left-0 top-[calc(100%+8px)] z-[120] w-[252px] overflow-hidden rounded-[12px] border border-black/[0.06] bg-white shadow-[0_12px_36px_rgba(24,25,37,0.12),0_1px_2px_rgba(24,25,37,0.06)]"
      style={{ transformOrigin: "top left" }}
    >
      <div className="border-b border-black/[0.06] px-3 py-2">
        <div className="relative">
          <Search
            size={14}
            className="pointer-events-none absolute left-0 top-1/2 -translate-y-1/2 text-black/25"
          />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find a teammate..."
            className="h-8 w-full border-0 bg-transparent pl-5 pr-2 text-[14px] font-medium tracking-[-0.01em] text-[#202020] outline-none placeholder:text-black/30"
          />
        </div>
      </div>

      <div className="max-h-[236px] overflow-auto p-1.5">
        <div className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/35">
          Teammates
        </div>

        {filteredAssignees.length === 0 ? (
          <div className="flex h-16 items-center justify-center text-[13px] font-medium text-black/35">
            No teammates found
          </div>
        ) : null}

        {filteredAssignees.map((assignee) => {
          return (
            <button
              key={assignee.id}
              type="button"
              onClick={() => {
                onSelect(assignee);
                onClose();
              }}
              className="flex w-full items-center gap-2.5 rounded-[8px] px-2 py-2 text-left transition hover:bg-black/[0.035]"
            >
              <SidebarProfileAvatar
                name={assignee.name}
                assignee={assignee}
                size={20}
              />

              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-medium tracking-[-0.01em] text-[#202020]">
                  {assignee.name}
                </span>
                <span className="mt-0.5 block truncate text-[12px] font-medium text-black/38">
                  {assignee.email || assignee.role || "Team member"}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </motion.div>
  );
}

function CreateTaskModal({
  records,
  assignees,
  onSave,
  onClose,
}: {
  records: RecordItem[];
  assignees: AssigneeItem[];
  onSave: (
    data: Omit<TaskItem, "id" | "createdAt" | "updatedAt">,
    createMore: boolean,
  ) => Promise<void>;
  onClose: () => void;
}) {
  const [title, setTitle] = useState("");
  const [dueDate, setDueDate] = useState(todayISO());
  const [selectedRecord, setSelectedRecord] = useState<RecordItem | null>(null);
  const [selectedAssignee, setSelectedAssignee] = useState<AssigneeItem>(
    assignees[0] || {
      id: "current-user",
      name: CURRENT_USER_NAME,
      email: CURRENT_USER_SEED,
      seed: CURRENT_USER_SEED,
    },
  );
  const [createMore, setCreateMore] = useState(false);
  const [showCalendar, setShowCalendar] = useState(false);
  const [showRecords, setShowRecords] = useState(false);
  const [showAssignees, setShowAssignees] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (assignees.some((assignee) => assignee.id === selectedAssignee.id))
      return;

    setSelectedAssignee(
      assignees[0] || {
        id: "current-user",
        name: CURRENT_USER_NAME,
        email: CURRENT_USER_SEED,
        seed: CURRENT_USER_SEED,
      },
    );
  }, [assignees, selectedAssignee.id]);

  async function handleSave() {
    const cleanTitle = title.trim();
    if (!cleanTitle || isSaving) return;

    setIsSaving(true);
    setSaveError("");

    try {
      await onSave(
        {
          title: cleanTitle,
          dueDate,
          recordName: selectedRecord?.name || "",
          recordDomain: selectedRecord?.domain || "",
          recordId: selectedRecord?.recordId || "",
          recordSource: selectedRecord?.source || "workspace",
          assignedTo: selectedAssignee.name,
          assignedToId: selectedAssignee.id,
          assignedToEmail: selectedAssignee.email || "",
          done: false,
        },
        createMore,
      );

      if (createMore) {
        setTitle("");
        setSelectedRecord(null);
        inputRef.current?.focus();
      }
    } catch (error) {
      console.error("Failed to create task:", error);
      setSaveError(
        error instanceof Error ? error.message : "The task could not be saved.",
      );
    } finally {
      setIsSaving(false);
    }
  }

  if (typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[300] flex items-start justify-center bg-black/[0.03] pt-[118px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <motion.div
        initial={{ opacity: 0, y: -8, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -8, scale: 0.985 }}
        transition={{ duration: 0.18, ease: MENU_EASE }}
        className="w-[760px] max-w-[calc(100vw-56px)] overflow-visible rounded-[12px] border border-black/[0.08] bg-white shadow-[0px_1px_1px_rgba(0,0,0,0.04),0px_10px_36px_rgba(0,0,0,0.12)]"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex h-10 items-center justify-between border-b border-black/[0.06] px-4">
          <div className="flex items-center gap-1.5">
            <ListTodo size={15} className="text-black/45" strokeWidth={2} />
            <span className="text-[13px] font-medium text-[#343434]">
              Create Task
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="grid h-7 w-7 place-items-center rounded-md text-black/35 transition hover:bg-black/[0.04] hover:text-black/60"
            aria-label="Close"
          >
            <X size={14} />
          </button>
        </div>

        <div className="px-5 pb-5 pt-3">
          <input
            ref={inputRef}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void handleSave();
              if (event.key === "Escape") onClose();
            }}
            placeholder="Schedule a demo with @Contact"
            className="h-[34px] w-full border-0 bg-transparent text-[16px] font-medium tracking-[-0.02em] text-[#181925] outline-none placeholder:text-black/25"
          />
        </div>

        {saveError ? (
          <div className="border-t border-[#F1D3CF] bg-[#FFF8F7] px-5 py-2 text-[12px] font-medium text-[#B64F43]">
            {saveError}
          </div>
        ) : null}

        <div className="flex h-[46px] items-center border-t border-black/[0.06] px-4">
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowCalendar((current) => !current);
                setShowRecords(false);
                setShowAssignees(false);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] px-2 text-[13px] font-medium text-black/55 transition hover:bg-black/[0.035] hover:text-[#181925]"
            >
              <Calendar size={14} className="text-black/35" />
              {dueButtonLabel(dueDate)}
            </button>

            <AnimatePresence>
              {showCalendar ? (
                <CalendarPicker
                  value={dueDate}
                  onChange={setDueDate}
                  onClose={() => setShowCalendar(false)}
                />
              ) : null}
            </AnimatePresence>
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowAssignees((current) => !current);
                setShowCalendar(false);
                setShowRecords(false);
              }}
              className="inline-flex h-8 max-w-[190px] min-w-0 items-center gap-1.5 rounded-[7px] px-2 text-[13px] font-medium text-black/55 transition hover:bg-black/[0.035] hover:text-[#181925]"
              title={`Assigned to ${selectedAssignee.name}${selectedAssignee.email ? ` (${selectedAssignee.email})` : ""}`}
            >
              <SidebarProfileAvatar
                name={selectedAssignee.name}
                assignee={selectedAssignee}
                size={18}
              />
              <span className="shrink-0">Assigned to</span>
              <span className="min-w-0 truncate text-[#181925]">
                {selectedAssignee.name}
              </span>
            </button>

            <AnimatePresence>
              {showAssignees ? (
                <AssigneePicker
                  assignees={assignees}
                  onSelect={setSelectedAssignee}
                  onClose={() => setShowAssignees(false)}
                />
              ) : null}
            </AnimatePresence>
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowRecords((current) => !current);
                setShowCalendar(false);
                setShowAssignees(false);
              }}
              className={[
                "inline-flex h-8 items-center gap-1.5 rounded-[7px] px-2 text-[13px] font-medium transition",
                selectedRecord
                  ? "bg-black/[0.035] text-[#181925]"
                  : "text-black/55 hover:bg-black/[0.035] hover:text-[#181925]",
              ].join(" ")}
            >
              <ArrowUpRight size={14} className="text-black/35" />
              {selectedRecord ? selectedRecord.name : "Add related item"}
            </button>

            <AnimatePresence>
              {showRecords ? (
                <RecordPicker
                  records={records}
                  onSelect={setSelectedRecord}
                  onClose={() => setShowRecords(false)}
                />
              ) : null}
            </AnimatePresence>
          </div>

          <div className="ml-auto flex items-center gap-2">
            <span className="text-[13px] font-medium text-black/45">
              Create more
            </span>
            <ToggleSwitch
              checked={createMore}
              onChange={() => setCreateMore(!createMore)}
            />

            <button
              type="button"
              onClick={onClose}
              className="ml-2 inline-flex h-8 items-center rounded-[7px] px-3 text-[13px] font-medium text-black/55 transition hover:bg-black/[0.035] hover:text-[#181925]"
            >
              Cancel
            </button>

            <span className="text-[12px] font-medium text-black/30">ESC</span>

           <button
  type="button"
  onClick={() => void handleSave()}
  disabled={!title.trim() || isSaving}
  className="inline-flex h-8 items-center rounded-[7px] border border-black/[0.1] bg-white px-2.5 text-[13px] font-medium text-[#181925] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:bg-[#F7F7F7] disabled:cursor-not-allowed disabled:bg-[#F7F7F7] disabled:text-black/30 disabled:shadow-none"
>
  <span>{isSaving ? "Saving..." : "Save"}</span>


</button>
          </div>
        </div>
      </motion.div>
    </div>,
    document.body,
  );
}

function findAssigneeForTask(
  task: TaskItem,
  assignees: AssigneeItem[],
) {
  const assignedToId = cleanText(task.assignedToId).toLowerCase();
  const assignedToEmail = cleanText(task.assignedToEmail).toLowerCase();
  const assignedToName = cleanText(task.assignedTo).toLowerCase();

  return assignees.find((assignee) => {
    const memberId = cleanText(assignee.id).toLowerCase();
    const memberEmail = cleanText(assignee.email).toLowerCase();
    const memberName = cleanText(assignee.name).toLowerCase();

    return (
      (assignedToId && memberId === assignedToId) ||
      (assignedToEmail && memberEmail === assignedToEmail) ||
      (assignedToName && memberName === assignedToName)
    );
  });
}

function TaskRow({
  task,
  assignees,
  onToggle,
  onDelete,
}: {
  task: TaskItem;
  assignees: AssigneeItem[];
  onToggle: () => void;
  onDelete: () => void;
}) {
  const dueInfo = getDueInfo(task.dueDate, task.done);
  const displayDueInfo = task.done ? getDueInfo(task.dueDate, false) : dueInfo;
  const record = getTaskRecord(task);
  const assignedMember = findAssigneeForTask(task, assignees);

  return (
    <div
      className={[
        "group relative grid h-[58px] w-full grid-cols-[minmax(240px,1fr)_minmax(120px,160px)_minmax(140px,190px)_minmax(160px,200px)_42px] items-center border-b border-black/[0.045] px-4 text-left transition hover:bg-black/[0.018]",
        task.done ? "opacity-55" : "",
      ].join(" ")}
    >
      <div className="flex min-w-0 items-center gap-3 pr-5">
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onToggle();
          }}
          className={[
            "grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full border transition",
            task.done
              ? "border-[#8677FF] bg-[#8677FF]"
              : "border-black/[0.13] bg-white hover:border-[#8677FF]",
          ].join(" ")}
          aria-label={task.done ? "Mark task as open" : "Mark task as done"}
        >
          {task.done ? (
            <Check size={11} strokeWidth={3} className="text-white" />
          ) : null}
        </button>

        <span
          className={[
            "truncate text-[15px] font-medium tracking-[-0.02em]",
            task.done ? "text-black/35 line-through" : "text-[#202020]",
          ].join(" ")}
        >
          {task.title || "Untitled task"}
        </span>
      </div>

      <div
        className={[
          "truncate pr-4 text-[14px] font-medium tracking-[-0.01em]",
          task.done ? "text-black/30 line-through" : displayDueInfo.color,
        ].join(" ")}
      >
        {displayDueInfo.label}
      </div>

      <div className="min-w-0 pr-4">
        {record ? (
          <RecordPill record={record} />
        ) : (
          <span className="text-[13px] font-medium text-black/24">—</span>
        )}
      </div>

      <div className="min-w-0 pr-3">
        <AssigneePill
          name={task.assignedTo || CURRENT_USER_NAME}
          assignee={assignedMember}
        />
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          aria-label={`Delete ${task.title || "task"}`}
          title="Delete task"
          onClick={(event) => {
            event.stopPropagation();

            const confirmed = window.confirm(
              `Delete "${task.title || "Untitled task"}"?`,
            );

            if (confirmed) onDelete();
          }}
          className="grid h-7 w-7 place-items-center rounded-[6px] text-black/30 opacity-0 transition hover:bg-black/[0.04] hover:text-black/65 group-hover:opacity-100"
        >
          <X size={13} strokeWidth={1.8} />
        </button>
      </div>
    </div>
  );
}
function GroupLabel({
  label,
  count,
  groupBy,
  task,
  assignees,
}: {
  label: string;
  count: number;
  groupBy: TasksGroupBy;
  task?: TaskItem;
  assignees: AssigneeItem[];
}) {
  const record = task ? getTaskRecord(task) : null;
  const assignedMember = task
    ? findAssigneeForTask(task, assignees)
    : undefined;
  const isOverdue = label === "Overdue";
  const isCompleted = label === "Completed";

  return (
    <div className="flex items-center gap-2">
      {groupBy === "record" && record ? (
        <LogoMark domain={record.domain} label={record.name} size={15} />
      ) : null}

      {groupBy === "assignee" ? (
        <SidebarProfileAvatar
          name={label}
          assignee={assignedMember}
          size={16}
        />
      ) : null}

      <span
        className={[
          "text-[13px] font-medium tracking-[-0.01em]",
          isOverdue
            ? "text-[#D66A5D]"
            : isCompleted
              ? "text-black/38"
              : "text-black/55",
        ].join(" ")}
      >
        {label}
      </span>

      <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] bg-white px-1.5 text-[11px] font-semibold text-black/35 shadow-[0_0_0_1px_rgba(0,0,0,0.04)]">
        {count}
      </span>
    </div>
  );
}

function TaskTable({
  tasks,
  assignees,
  groupBy,
  onToggle,
  onDelete,
}: {
  tasks: TaskItem[];
  assignees: AssigneeItem[];
  groupBy: TasksGroupBy;
  onToggle: (task: TaskItem) => void;
  onDelete: (task: TaskItem) => void;
}) {
  const groups = buildTaskGroups(tasks, groupBy);

  return (
    <section className="w-full min-w-0 max-w-full overflow-hidden pb-10">
      <div className="grid h-9 grid-cols-[minmax(240px,1fr)_minmax(120px,160px)_minmax(140px,190px)_minmax(160px,200px)_42px] items-center border-b border-black/[0.06] px-4 text-[12px] font-medium tracking-[-0.01em] text-black/50">
        <div>Task</div>
        <div className="flex items-center gap-1.5">
          <Calendar size={13} />
          Due date
        </div>
        <div className="flex items-center gap-1.5">
          <Store size={13} />
          Related to
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-[13px]">@</span>
          Assigned to
        </div>
        <div />
      </div>

      {groups.map((group) => (
        <div key={group.key}>
          <div className="grid h-8 grid-cols-[minmax(240px,1fr)_minmax(120px,160px)_minmax(140px,190px)_minmax(160px,200px)_42px] items-center border-b border-black/[0.045] bg-[#F7F7F7] px-4">
            <GroupLabel
              label={group.label}
              count={group.tasks.length}
              groupBy={groupBy}
              task={group.tasks[0]}
              assignees={assignees}
            />
            <div />
            <div />
            <div />
            <div />
          </div>

          {group.tasks.map((task) => (
            <TaskRow
              key={task.id}
              task={task}
              assignees={assignees}
              onToggle={() => onToggle(task)}
              onDelete={() => onDelete(task)}
            />
          ))}
        </div>
      ))}
    </section>
  );
}

function EmptyState({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="flex min-h-[480px] flex-col items-center justify-center">
      <div className="relative mb-6 opacity-25">
        <div className="flex h-14 w-14 items-center justify-center rounded-full border-2 border-dashed border-[#999]">
          <Check className="h-6 w-6 text-[#999]" strokeWidth={2} />
        </div>

        <div className="absolute left-[68px] top-2 flex flex-col gap-2">
          <div className="h-2 w-20 rounded-full bg-[#E0E0E0]" />
          <div className="h-2 w-14 rounded-full bg-[#E0E0E0]" />
        </div>
      </div>

      <h2 className="text-[20px] font-semibold tracking-[-0.03em] text-[#202020]">
        No tasks found
      </h2>

      <p className="mt-2 text-[15px] font-medium text-black/45">
        Create your first task
      </p>

      <button
        type="button"
        onClick={onCreate}
        className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-[7px] bg-white px-2.5 text-[13px] font-medium tracking-[-0.01em] text-[#202020] shadow-[0_0_0_1px_rgba(0,0,0,0.08),0_1px_1px_rgba(0,0,0,0.04)] transition hover:bg-black/[0.025]"
      >
        <Plus size={14} strokeWidth={1.8} />
        Create task
      </button>
    </div>
  );
}

function normalizeTaskDoc(
  id: string,
  data: any,
  options?: {
    firestorePath?: string;
    recordName?: string;
    recordDomain?: string;
    recordId?: string;
    recordSource?: TaskItem["recordSource"];
  },
): TaskItem {
  return {
    id,
    title: String(data.title || ""),
    dueDate: String(data.dueDate || ""),
    recordName: String(
      data.recordName ||
        data.leadName ||
        options?.recordName ||
        "",
    ),
    recordDomain: String(
      data.recordDomain ||
        data.leadDomain ||
        options?.recordDomain ||
        "",
    ),
    recordId: String(data.recordId || options?.recordId || ""),
    recordSource:
      data.recordSource ||
      options?.recordSource ||
      "workspace",
    assignedTo: String(
      data.assignedTo ||
        data.assigneeName ||
        CURRENT_USER_NAME,
    ),
    assignedToId: String(
      data.assignedToId ||
        data.assigneeId ||
        "",
    ),
    assignedToEmail: String(
      data.assignedToEmail ||
        data.assigneeEmail ||
        "",
    ),
    done: data.done === true || data.completed === true,
    createdAt: data.createdAt || null,
    updatedAt: data.updatedAt || null,
    firestorePath: options?.firestorePath,
  };
}

function normalizeTeamMemberDoc(id: string, data: any): AssigneeItem {
  const email = String(
    data.email || data.userEmail || data.memberEmail || data.invitedEmail || "",
  ).trim();

  const rawName = String(
    data.fullName ||
      [data.firstName, data.lastName].filter(Boolean).join(" ") ||
      data.displayName ||
      data.name ||
      data.memberName ||
      email ||
      "Team member",
  ).trim();

  const name = rawName.includes("@")
    ? email.toLowerCase() === CURRENT_USER_SEED.toLowerCase()
      ? CURRENT_USER_NAME
      : rawName.split("@")[0] || "Team member"
    : rawName;

  const uid = String(
    data.uid || data.userId || data.memberUid || data.memberId || id,
  ).trim();

  const role = String(data.role || data.memberRole || "Team member").trim();
  const profileType = cleanText(data.profileType).toLowerCase();
  const profileImageUrl = cleanText(
    data.profileImageUrl || data.avatarUrl || data.photoURL,
  );
  const rawBoringAvatar =
    data.boringAvatar && typeof data.boringAvatar === "object"
      ? data.boringAvatar
      : null;

  const boringAvatar: BoringAvatarData | undefined = rawBoringAvatar
    ? {
        id: cleanText(rawBoringAvatar.id) || undefined,
        seed:
          cleanText(rawBoringAvatar.seed) ||
          cleanText(rawBoringAvatar.name) ||
          undefined,
        name:
          cleanText(rawBoringAvatar.name) ||
          cleanText(rawBoringAvatar.seed) ||
          undefined,
        variant: normalizeBoringAvatarVariant(rawBoringAvatar.variant),
        colors: Array.isArray(rawBoringAvatar.colors)
          ? rawBoringAvatar.colors
              .map((color: unknown) => cleanText(color))
              .filter(Boolean)
          : undefined,
      }
    : undefined;

  return {
    id: uid || id,
    name,
    email,
    role,
    seed: boringAvatar?.seed || email || uid || name,
    profileType,
    profileImageUrl,
    boringAvatar,
  };
}

function TasksPageContent() {
  const searchParams = useSearchParams();

  const [authenticatedUid, setAuthenticatedUid] = useState("");
  const [workspaceContext, setWorkspaceContext] =
    useState<BanticoWorkspaceContext | null>(null);
  const [workspaceError, setWorkspaceError] = useState("");
  const [taskAutomationSettings, setTaskAutomationSettings] =
    useState<TaskAutomationSettings>(
      DEFAULT_TASK_AUTOMATION_SETTINGS,
    );

  const [currentUserProfile, setCurrentUserProfile] =
    useState<AssigneeItem>({
      id: "current-user",
      name: CURRENT_USER_NAME,
      email: CURRENT_USER_SEED,
      role: "Owner",
      seed: CURRENT_USER_SEED,
    });

  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [taskSuggestions, setTaskSuggestions] = useState<TaskSuggestion[]>([]);
  const [suggestionActionId, setSuggestionActionId] = useState("");
  const { shellRef: tasksShellRef, leftInset: tasksSidebarInset } =
    useTasksSidebarOverlap();
  const [teamMembers, setTeamMembers] = useState<AssigneeItem[]>([]);
  const [relationshipRecords, setRelationshipRecords] =
    useState<RecordItem[]>([]);
  const [watchlistRecords, setWatchlistRecords] =
    useState<RecordItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [sortBy, setSortBy] = useState<TasksSortBy>("dueDate");
  const [filter, setFilter] = useState<TaskFilter>("all");
  const [groupBy, setGroupBy] = useState<TasksGroupBy>("dueDate");
  const [showCompleted, setShowCompleted] = useState(true);
  const [showSortMenu, setShowSortMenu] = useState(false);
  const [showFilterMenu, setShowFilterMenu] = useState(false);
  const [showViewSettings, setShowViewSettings] = useState(false);
  const [viewSettingsPanel, setViewSettingsPanel] =
    useState<ViewSettingsPanel>("main");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const taskBackendSyncKeyRef = useRef("");
  const tasksViewedRef = useRef(false);
  const sortRef = useRef<HTMLDivElement | null>(null);
  const filterRef = useRef<HTMLDivElement | null>(null);
  const viewSettingsRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return onAuthStateChanged(getAuth(), (user) => {
      setAuthenticatedUid(user?.uid || "");

      if (!user) {
        setWorkspaceContext(null);
        setWorkspaceError("");
        setTasks([]);
        setTaskSuggestions([]);
        setSuggestionActionId("");
        setTeamMembers([]);
        setRelationshipRecords([]);
        setWatchlistRecords([]);
        setLoading(false);
        return;
      }

      const email = cleanText(user.email);
      const emailName = email
        .split("@")[0]
        .split(/[._-]+/)
        .filter(Boolean)
        .map(
          (part) =>
            part.slice(0, 1).toUpperCase() + part.slice(1),
        )
        .join(" ");
      const name =
        cleanText(user.displayName) ||
        emailName ||
        "User";

      setCurrentUserProfile({
        id: user.uid,
        name,
        email,
        role: "Owner",
        seed: email || user.uid || name,
      });

      setLoading(true);

      void resolveWorkspaceContext(user)
        .then((context) => {
          setWorkspaceContext(context);
          setWorkspaceError("");
        })
        .catch((error) => {
          console.error(
            "Tasks Organisation / WorkSpace could not be resolved:",
            error,
          );
          setWorkspaceContext(null);
          setWorkspaceError(
            error instanceof Error
              ? error.message
              : "Your Bantico Organisation / WorkSpace could not be found.",
          );
          setLoading(false);
        });
    });
  }, []);

  useEffect(() => {
    if (!searchOpen) return;

    const frame = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });

    return () => window.cancelAnimationFrame(frame);
  }, [searchOpen]);

  useEffect(() => {
    if (!workspaceContext) {
      setTaskAutomationSettings(
        DEFAULT_TASK_AUTOMATION_SETTINGS,
      );
      return;
    }

    const unsubscribe = onSnapshot(
      getTaskAutomationSettingsRef(workspaceContext),
      (snapshot) => {
        setTaskAutomationSettings(
          snapshot.exists()
            ? normalizeTaskAutomationSettings(snapshot.data())
            : DEFAULT_TASK_AUTOMATION_SETTINGS,
        );
      },
      (error) => {
        console.error(
          "Task automation settings could not be loaded:",
          error,
        );
        setTaskAutomationSettings(
          DEFAULT_TASK_AUTOMATION_SETTINGS,
        );
      },
    );

    return unsubscribe;
  }, [workspaceContext]);

  useEffect(() => {
    if (!workspaceContext || !authenticatedUid) return;

    const syncKey =
      `${workspaceContext.organisationId}:${workspaceContext.workspaceId}`;

    if (taskBackendSyncKeyRef.current === syncKey) return;
    taskBackendSyncKeyRef.current = syncKey;

    // Opening Tasks should always pull the newest Zernio conversations once.
    // Changed redditChats documents automatically fire TaskAutoSettings.
    void syncRedditChatsForTaskAutomation(workspaceContext).catch((error) => {
      console.error(
        "Could not refresh Reddit chats for task automation:",
        error,
      );

      // Allow a retry if this page stays mounted and workspace state changes.
      taskBackendSyncKeyRef.current = "";
    });
  }, [
    authenticatedUid,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!workspaceContext) {
      if (!authenticatedUid) {
        setTasks([]);
        setTeamMembers([]);
        setRelationshipRecords([]);
        setWatchlistRecords([]);
        setLoading(false);
      }
      return;
    }

    const workspaceRef = getWorkspaceRef(workspaceContext);

    const taskBuckets = new Map<string, TaskItem[]>();
    const relationshipTaskListeners = new Map<string, () => void>();
    const watchlistTaskListeners = new Map<string, () => void>();

    const publishTasks = () => {
      const next = Array.from(taskBuckets.values())
        .flat()
        .sort(
          (first, second) =>
            toTimestampMillis(second.createdAt) -
            toTimestampMillis(first.createdAt),
        );

      setTasks(next);
    };

    const clearNestedListeners = (
      listeners: Map<string, () => void>,
      bucketPrefix: string,
    ) => {
      listeners.forEach((unsubscribe) => unsubscribe());
      listeners.clear();

      Array.from(taskBuckets.keys()).forEach((key) => {
        if (key.startsWith(bucketPrefix)) {
          taskBuckets.delete(key);
        }
      });
    };

    const unsubscribeWorkspaceTasks = onSnapshot(
      query(
        collection(workspaceRef, "tasks"),
        orderBy("createdAt", "desc"),
      ),
      (snapshot) => {
        taskBuckets.set(
          "workspace",
          snapshot.docs.map((taskDocument) =>
            normalizeTaskDoc(
              `workspace:${taskDocument.id}`,
              taskDocument.data(),
              {
                firestorePath: taskDocument.ref.path,
                recordSource: "workspace",
              },
            ),
          ),
        );

        publishTasks();
        setWorkspaceError("");
        setLoading(false);
      },
      (error) => {
        console.error(
          "Failed to load Organisation workspace tasks:",
          error,
        );
        taskBuckets.set("workspace", []);
        publishTasks();
        setWorkspaceError(
          error instanceof Error
            ? error.message
            : "Tasks could not be loaded.",
        );
        setLoading(false);
      },
    );

    const unsubscribeRelationships = onSnapshot(
      collection(workspaceRef, "relationships"),
      (snapshot) => {
        clearNestedListeners(
          relationshipTaskListeners,
          "relationship:",
        );

        const records = snapshot.docs.map((relationshipDocument) =>
          getRelationshipRecord(
            relationshipDocument.id,
            relationshipDocument.data() as Record<string, unknown>,
            "relationship",
          ),
        );

        setRelationshipRecords(records);

        snapshot.docs.forEach((relationshipDocument) => {
          const relationshipData =
            relationshipDocument.data() as Record<string, unknown>;

          const record = getRelationshipRecord(
            relationshipDocument.id,
            relationshipData,
            "relationship",
          );

          const bucketKey =
            `relationship:${relationshipDocument.id}`;

          const unsubscribe = onSnapshot(
            query(
              collection(
                workspaceRef,
                "relationships",
                relationshipDocument.id,
                "tasks",
              ),
              orderBy("createdAt", "desc"),
            ),
            (taskSnapshot) => {
              taskBuckets.set(
                bucketKey,
                taskSnapshot.docs.map((taskDocument) =>
                  normalizeTaskDoc(
                    `${bucketKey}:${taskDocument.id}`,
                    taskDocument.data(),
                    {
                      firestorePath: taskDocument.ref.path,
                      recordName: record.name,
                      recordDomain: record.domain,
                      recordId: relationshipDocument.id,
                      recordSource: "relationship",
                    },
                  ),
                ),
              );
              publishTasks();
            },
            (error) => {
              console.error(
                `Relationship tasks could not be loaded for ${relationshipDocument.id}:`,
                error,
              );
              taskBuckets.set(bucketKey, []);
              publishTasks();
            },
          );

          relationshipTaskListeners.set(
            relationshipDocument.id,
            unsubscribe,
          );
        });

        publishTasks();
      },
      (error) => {
        console.error(
          "Organisation relationships could not be loaded:",
          error,
        );
        setRelationshipRecords([]);
      },
    );

    const unsubscribeWatchlists = onSnapshot(
      collection(workspaceRef, "relationshipWatchlist"),
      (snapshot) => {
        clearNestedListeners(
          watchlistTaskListeners,
          "watchlist:",
        );

        const activeDocuments = snapshot.docs.filter((document) => {
          const data =
            document.data() as Record<string, unknown>;
          const status = cleanText(data.status).toLowerCase();

          return (
            data.active !== false &&
            status !== "paused" &&
            status !== "removed" &&
            status !== "deleted"
          );
        });

        const records = activeDocuments.map((watchlistDocument) =>
          getRelationshipRecord(
            watchlistDocument.id,
            watchlistDocument.data() as Record<string, unknown>,
            "watchlist",
          ),
        );

        setWatchlistRecords(records);

        activeDocuments.forEach((watchlistDocument) => {
          const record = getRelationshipRecord(
            watchlistDocument.id,
            watchlistDocument.data() as Record<string, unknown>,
            "watchlist",
          );

          const bucketKey = `watchlist:${watchlistDocument.id}`;

          const unsubscribe = onSnapshot(
            query(
              collection(
                workspaceRef,
                "relationshipWatchlist",
                watchlistDocument.id,
                "tasks",
              ),
              orderBy("createdAt", "desc"),
            ),
            (taskSnapshot) => {
              taskBuckets.set(
                bucketKey,
                taskSnapshot.docs.map((taskDocument) =>
                  normalizeTaskDoc(
                    `${bucketKey}:${taskDocument.id}`,
                    taskDocument.data(),
                    {
                      firestorePath: taskDocument.ref.path,
                      recordName: record.name,
                      recordDomain: record.domain,
                      recordId: watchlistDocument.id,
                      recordSource: "watchlist",
                    },
                  ),
                ),
              );
              publishTasks();
            },
            (error) => {
              console.error(
                `Watchlist tasks could not be loaded for ${watchlistDocument.id}:`,
                error,
              );
              taskBuckets.set(bucketKey, []);
              publishTasks();
            },
          );

          watchlistTaskListeners.set(
            watchlistDocument.id,
            unsubscribe,
          );
        });

        publishTasks();
      },
      (error) => {
        console.error(
          "Organisation Watchlist records could not be loaded:",
          error,
        );
        setWatchlistRecords([]);
      },
    );

    const unsubscribeTaskSuggestions = onSnapshot(
      query(
        collection(workspaceRef, "taskSuggestions"),
        where("status", "==", "pending"),
      ),
      (snapshot) => {
        setTaskSuggestions(
          snapshot.docs
            .map((suggestionDocument) =>
              normalizeTaskSuggestionDoc(
                suggestionDocument.id,
                suggestionDocument.data() as Record<string, unknown>,
                suggestionDocument.ref.path,
              ),
            )
            .sort(
              (first, second) =>
                toTimestampMillis(second.createdAt) -
                toTimestampMillis(first.createdAt),
            ),
        );
      },
      (error) => {
        console.error("Task AI suggestions could not be loaded:", error);
        setTaskSuggestions([]);
      },
    );

    const unsubscribePeople = onSnapshot(
      collection(workspaceRef, "People"),
      (snapshot) => {
        const members = snapshot.docs
          .map((memberDocument) =>
            normalizeTeamMemberDoc(
              memberDocument.id,
              memberDocument.data(),
            ),
          )
          .filter((member) => member.id || member.email);

        setTeamMembers(members);

        const currentMember = members.find(
          (member) =>
            member.id === authenticatedUid ||
            (
              member.email &&
              currentUserProfile.email &&
              member.email.toLowerCase() ===
                currentUserProfile.email.toLowerCase()
            ),
        );

        if (currentMember) {
          setCurrentUserProfile(currentMember);
        }
      },
      (error) => {
        console.error(
          "Organisation People could not be loaded:",
          error,
        );
        setTeamMembers([]);
      },
    );

    return () => {
      unsubscribeWorkspaceTasks();
      unsubscribeRelationships();
      unsubscribeWatchlists();
      unsubscribePeople();
      unsubscribeTaskSuggestions();

      relationshipTaskListeners.forEach(
        (unsubscribe) => unsubscribe(),
      );
      watchlistTaskListeners.forEach(
        (unsubscribe) => unsubscribe(),
      );
    };
  }, [
    authenticatedUid,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    function closeFloatingMenus(event: MouseEvent) {
      const target = event.target as Node;

      if (sortRef.current?.contains(target)) return;
      if (filterRef.current?.contains(target)) return;
      if (viewSettingsRef.current?.contains(target)) return;

      setShowSortMenu(false);
      setShowFilterMenu(false);
      setShowViewSettings(false);
      setViewSettingsPanel("main");
    }

    function closeFloatingMenusOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;

      setShowSortMenu(false);
      setShowFilterMenu(false);
      setShowViewSettings(false);
      setViewSettingsPanel("main");
      setSearchOpen(false);
      setSearchQuery("");
      setShowCreate(false);
    }

    document.addEventListener("mousedown", closeFloatingMenus);
    document.addEventListener("keydown", closeFloatingMenusOnEscape);

    return () => {
      document.removeEventListener("mousedown", closeFloatingMenus);
      document.removeEventListener("keydown", closeFloatingMenusOnEscape);
    };
  }, []);

  useEffect(() => {
    if (
      tasksViewedRef.current ||
      loading ||
      !authenticatedUid ||
      !workspaceContext
    ) {
      return;
    }

    tasksViewedRef.current =
      true;

    identifyMixpanelUser(
      authenticatedUid,
    );

    trackMixpanel(
      "Tasks Viewed",
      {
        source:
          "tasks",
        taskCreationMode:
          taskAutomationSettings.taskCreationMode,
        autoUpdateTasks:
          taskAutomationSettings.autoUpdateTasks,
      },
    );
  }, [
    authenticatedUid,
    loading,
    taskAutomationSettings.autoUpdateTasks,
    taskAutomationSettings.taskCreationMode,
    workspaceContext,
  ]);

  const recordsForPicker = useMemo(() => {
    const taskRecords = tasks
      .map(getTaskRecord)
      .filter((record): record is RecordItem => Boolean(record));

    return mergeRecords([
      ...relationshipRecords,
      ...watchlistRecords,
      ...taskRecords,
    ]);
  }, [
    relationshipRecords,
    tasks,
    watchlistRecords,
  ]);

  const assigneesForPicker = useMemo(() => {
    const seen = new Set<string>();
    const output: AssigneeItem[] = [];

    const addAssignee = (assignee: AssigneeItem) => {
      const cleanName = assignee.name.trim();
      const cleanEmail = (assignee.email || "").trim();
      if (!cleanName && !cleanEmail) return;

      const keys = [assignee.id, cleanEmail, cleanName]
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean);

      if (keys.some((key) => seen.has(key))) return;
      keys.forEach((key) => seen.add(key));

      const primaryKey = keys[0] || "current-user";

      output.push({
        ...assignee,
        id: assignee.id || primaryKey.replace(/[^a-z0-9_-]/g, "_"),
        name: cleanName || cleanEmail,
        email: cleanEmail,
        seed: assignee.seed || cleanEmail || cleanName,
      });
    };

    // Organisation / WorkSpace / People is the source of truth.
    const currentWorkspaceMember = teamMembers.find(
      (member) =>
        member.id === authenticatedUid ||
        (
          member.email &&
          currentUserProfile.email &&
          member.email.toLowerCase() ===
            currentUserProfile.email.toLowerCase()
        ),
    );

    addAssignee(currentWorkspaceMember || currentUserProfile);
    teamMembers.forEach(addAssignee);

    tasks.forEach((task) =>
      addAssignee({
        id: task.assignedToId || task.assignedToEmail || task.assignedTo,
        name: task.assignedTo || currentUserProfile.name,
        email: task.assignedToEmail || "",
        role: "Team member",
        seed: task.assignedToEmail || task.assignedTo,
      }),
    );

    return output;
  }, [
    authenticatedUid,
    currentUserProfile,
    tasks,
    teamMembers,
  ]);

  function openTaskCreate() {
    // Open the UI FIRST. Analytics must never be able to block task creation.
    setShowCreate(true);

    setShowSortMenu(false);
    setShowFilterMenu(false);
    setShowViewSettings(false);
    setViewSettingsPanel("main");
    setSearchOpen(false);

    if (!authenticatedUid) return;

    try {
      identifyMixpanelUser(
        authenticatedUid,
      );

      trackMixpanel(
        "Task Create Opened",
        {
          source:
            "tasks",
          taskCreationMode:
            taskAutomationSettings.taskCreationMode,
        },
      );
    } catch (analyticsError) {
      console.warn(
        "Task Create Opened analytics failed:",
        analyticsError,
      );
    }
  }

  const visibleTasks = useMemo(() => {
    let output = [...tasks];

    if (filter === "open") {
      output = output.filter((task) => !task.done);
    }

    if (filter === "completed") {
      output = output.filter((task) => task.done);
    }

    if (!showCompleted && filter !== "completed") {
      output = output.filter((task) => !task.done);
    }

    const cleanSearch = searchQuery.trim().toLowerCase();

    if (cleanSearch) {
      output = output.filter((task) =>
        [
          task.title,
          task.recordName,
          task.recordDomain,
          task.assignedTo,
          task.assignedToEmail,
          task.dueDate,
        ]
          .join(" ")
          .toLowerCase()
          .includes(cleanSearch),
      );
    }

    return sortTasks(output, sortBy);
  }, [filter, searchQuery, showCompleted, sortBy, tasks]);

  const openCount = useMemo(
    () => tasks.filter((task) => !task.done).length,
    [tasks],
  );

  const handleCreateTask = useCallback(
    async (
      data: Omit<TaskItem, "id" | "createdAt" | "updatedAt">,
      createMore: boolean,
    ) => {
      if (!workspaceContext) {
        throw new Error(
          "Your Bantico Organisation / WorkSpace is not loaded yet.",
        );
      }

      const workspaceRef = getWorkspaceRef(workspaceContext);

      let targetCollection = collection(workspaceRef, "tasks");
      let resolvedRecordSource: TaskItem["recordSource"] =
        data.recordSource || "workspace";

      if (
        data.recordId &&
        data.recordSource === "relationship"
      ) {
        targetCollection = collection(
          workspaceRef,
          "relationships",
          data.recordId,
          "tasks",
        );
      } else if (
        data.recordId &&
        data.recordSource === "watchlist"
      ) {
        targetCollection = collection(
          workspaceRef,
          "relationshipWatchlist",
          data.recordId,
          "tasks",
        );
      } else {
        resolvedRecordSource = "workspace";
      }

      const taskRef = await addDoc(targetCollection, {
        title: data.title,
        dueDate: data.dueDate || "",
        recordName: data.recordName || "",
        recordDomain: data.recordDomain || "",
        recordId: data.recordId || "",
        recordSource: resolvedRecordSource,
        assignedTo: data.assignedTo || currentUserProfile.name,
        assignedToId:
          data.assignedToId || currentUserProfile.id,
        assignedToEmail:
          data.assignedToEmail ||
          currentUserProfile.email ||
          "",
        done: false,
        completed: false,
        status: "open",
        kind: "task",
        creationSource: "manual",
        taskCreationModeAtCreation:
          taskAutomationSettings.taskCreationMode,
        autoUpdateTasksAtCreation:
          taskAutomationSettings.autoUpdateTasks,
        taskAutomationPromptAtCreation:
          taskAutomationSettings.prompt,
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        createdByUid: authenticatedUid || null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (authenticatedUid) {
        identifyMixpanelUser(
          authenticatedUid,
        );

        trackMixpanel(
          "Task Created",
          {
            source:
              "tasks",
            creationMethod:
              "manual",
            recordSource:
              resolvedRecordSource,
            taskCreationMode:
              taskAutomationSettings.taskCreationMode,
            hasDueDate:
              Boolean(
                data.dueDate,
              ),
            hasRelatedRecord:
              Boolean(
                data.recordId,
              ),
            createMore:
              createMore,
          },
        );
      }

      // Realtime listeners above are the source of truth. Keep this fallback
      // only for a top-level workspace task if a snapshot is briefly delayed.
      if (resolvedRecordSource === "workspace") {
        const createdAt = new Date();

        setTasks((currentTasks) => {
          const fallbackId = `workspace:${taskRef.id}`;

          if (
            currentTasks.some(
              (task) => task.id === fallbackId,
            )
          ) {
            return currentTasks;
          }

          return [
            {
              ...data,
              id: fallbackId,
              recordSource: "workspace",
              createdAt,
              updatedAt: createdAt,
              firestorePath: taskRef.path,
            },
            ...currentTasks,
          ];
        });
      }

      if (!createMore) {
        setShowCreate(false);
      }
    },
    [
      authenticatedUid,
      currentUserProfile,
      taskAutomationSettings,
      workspaceContext,
    ],
  );

  const handleToggleTask = useCallback(
    async (task: TaskItem) => {
      if (!workspaceContext || !task.firestorePath) return;

      const completed = !task.done;

      await updateDoc(
        doc(db, task.firestorePath),
        {
          done: completed,
          completed,
          status: completed ? "completed" : "open",
          organisationId: workspaceContext.organisationId,
          workspaceId: workspaceContext.workspaceId,
          updatedAt: serverTimestamp(),
        },
      );

      if (authenticatedUid) {
        identifyMixpanelUser(
          authenticatedUid,
        );

        trackMixpanel(
          "Task Updated",
          {
            source:
              "tasks",
            action:
              completed
                ? "completed"
                : "reopened",
            recordSource:
              task.recordSource ||
              "workspace",
            hasDueDate:
              Boolean(
                task.dueDate,
              ),
            hasRelatedRecord:
              Boolean(
                task.recordId,
              ),
          },
        );
      }
    },
    [authenticatedUid, workspaceContext],
  );

  const handleDeleteTask = useCallback(
    async (task: TaskItem) => {
      if (!task.firestorePath) return;

      await deleteDoc(
        doc(
          db,
          task.firestorePath,
        ),
      );

      if (authenticatedUid) {
        identifyMixpanelUser(
          authenticatedUid,
        );

        trackMixpanel(
          "Task Deleted",
          {
            source:
              "tasks",
            method:
              "tasks_table",
            recordSource:
              task.recordSource ||
              "workspace",
            wasCompleted:
              task.done,
            hasDueDate:
              Boolean(
                task.dueDate,
              ),
            hasRelatedRecord:
              Boolean(
                task.recordId,
              ),
          },
        );
      }

      setTasks((currentTasks) =>
        currentTasks.filter(
          (currentTask) => currentTask.id !== task.id,
        ),
      );
    },
    [authenticatedUid],
  );

  const handleDismissTaskSuggestion = useCallback(
    async (suggestion: TaskSuggestion) => {
      if (!workspaceContext || !suggestion.firestorePath) return;

      setSuggestionActionId(suggestion.id);

      try {
        await updateDoc(doc(db, suggestion.firestorePath), {
          status: "dismissed",
          dismissedAt: serverTimestamp(),
          dismissedByUid: authenticatedUid || null,
          updatedAt: serverTimestamp(),
        });

        if (authenticatedUid) {
          identifyMixpanelUser(
            authenticatedUid,
          );

          trackMixpanel(
            "Task Suggestion Dismissed",
            {
              source:
                "tasks",
              hasDueDate:
                Boolean(
                  suggestion.dueDate,
                ),
              hasRelatedRecord:
                Boolean(
                  suggestion.relationshipId ||
                    suggestion.recordId,
                ),
              recordSource:
                suggestion.recordSource,
            },
          );
        }
      } finally {
        setSuggestionActionId("");
      }
    },
    [authenticatedUid, workspaceContext],
  );

  const handleAcceptTaskSuggestion = useCallback(
    async (suggestion: TaskSuggestion) => {
      if (!workspaceContext || !suggestion.firestorePath) return;

      setSuggestionActionId(suggestion.id);

      try {
        const workspaceRef = getWorkspaceRef(workspaceContext);
        const targetCollection = suggestion.relationshipId
          ? collection(
              workspaceRef,
              "relationships",
              suggestion.relationshipId,
              "tasks",
            )
          : collection(workspaceRef, "tasks");

        const taskRef = doc(targetCollection);
        const suggestionRef = doc(db, suggestion.firestorePath);
        const batch = writeBatch(db);

        batch.set(taskRef, {
          title: suggestion.title,
          dueDate: suggestion.dueDate || "",
          recordName: suggestion.recordName || "",
          recordDomain: suggestion.recordDomain || "",
          recordId: suggestion.relationshipId || suggestion.recordId || "",
          recordSource: suggestion.relationshipId ? "relationship" : "workspace",
          assignedTo: currentUserProfile.name,
          assignedToId: currentUserProfile.id,
          assignedToEmail: currentUserProfile.email || "",
          done: false,
          completed: false,
          status: "open",
          kind: "task",
          source: "reddit-chat-ai",
          creationSource: "task-suggestion-accepted",
          aiGenerated: true,
          aiSuggestionId: suggestion.id,
          aiReason: suggestion.reason || "",
          aiConfidence: suggestion.confidence || 0,
          redditUsername: suggestion.redditUsername || null,
          taskCreationModeAtCreation: "Suggested",
          autoUpdateTasksAtCreation: taskAutomationSettings.autoUpdateTasks,
          taskAutomationPromptAtCreation: taskAutomationSettings.prompt,
          organisationId: workspaceContext.organisationId,
          workspaceId: workspaceContext.workspaceId,
          createdByUid: authenticatedUid || null,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        batch.update(suggestionRef, {
          status: "accepted",
          acceptedTaskPath: taskRef.path,
          acceptedAt: serverTimestamp(),
          acceptedByUid: authenticatedUid || null,
          updatedAt: serverTimestamp(),
        });

        await batch.commit();

        if (authenticatedUid) {
          identifyMixpanelUser(
            authenticatedUid,
          );

          trackMixpanel(
            "Task Suggestion Accepted",
            {
              source:
                "tasks",
              hasDueDate:
                Boolean(
                  suggestion.dueDate,
                ),
              hasRelatedRecord:
                Boolean(
                  suggestion.relationshipId ||
                    suggestion.recordId,
                ),
              recordSource:
                suggestion.recordSource,
            },
          );

          trackMixpanel(
            "Task Created",
            {
              source:
                "tasks",
              creationMethod:
                "suggestion",
              recordSource:
                suggestion.recordSource,
              taskCreationMode:
                "Suggested",
              hasDueDate:
                Boolean(
                  suggestion.dueDate,
                ),
              hasRelatedRecord:
                Boolean(
                  suggestion.relationshipId ||
                    suggestion.recordId,
                ),
              createMore:
                false,
            },
          );
        }
      } finally {
        setSuggestionActionId("");
      }
    },
    [
      authenticatedUid,
      currentUserProfile,
      taskAutomationSettings,
      workspaceContext,
    ],
  );


  return (
    <div
      ref={tasksShellRef}
      data-task-sidebar-inset={tasksSidebarInset}
      data-task-creation-mode={taskAutomationSettings.taskCreationMode}
      data-auto-update-tasks={
        taskAutomationSettings.autoUpdateTasks ? "true" : "false"
      }
      className={[
        "bantico-tasks-shell relative h-full min-h-0 min-w-0 max-w-full overflow-hidden rounded-[18px] border border-[#F7F7F7] bg-white text-[var(--fg-3)] antialiased shadow-[0px_1px_4px_0px_rgba(20,20,20,0.15)]",
        "[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
      ].join(" ")}
      style={
        {
          fontFamily: '"OpenRunde","Inter",ui-sans-serif,system-ui,sans-serif',
          letterSpacing: "-0.02em",
          marginLeft: tasksSidebarInset ? `${tasksSidebarInset}px` : undefined,
          width: tasksSidebarInset
            ? `calc(100% - ${tasksSidebarInset}px)`
            : "100%",
          maxWidth: tasksSidebarInset
            ? `calc(100% - ${tasksSidebarInset}px)`
            : "100%",
          "--background": "#ffffff",
          "--background-subtle": "#fafafa",
          "--bg-1": "#ffffff",
          "--bg-2": "#f5f5f5",
          "--bg-3": "#f0f0f0",
          "--bg-4": "#e8e8e8",
          "--fg-1": "#b3b3b3",
          "--fg-2": "#999999",
          "--fg-3": "#666666",
          "--fg-4": "#181925",
          "--bg-a1": "rgba(0,0,0,0.03)",
          "--bg-a2": "rgba(0,0,0,0.05)",
          "--bg-a3": "rgba(0,0,0,0.08)",
          "--purple-2": "#dad9fc",
          "--purple-4": "#918df6",
        } as CSSProperties & Record<string, string>
      }
    >
      <style>{`
        .bantico-tasks-shell,
        .bantico-tasks-shell * {
          scrollbar-width: none;
        }

        .bantico-tasks-shell::-webkit-scrollbar,
        .bantico-tasks-shell *::-webkit-scrollbar {
          width: 0px;
          height: 0px;
          display: none;
        }
      `}</style>

      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-white">
        <header className="flex h-[48px] shrink-0 items-center gap-2 border-b border-black/[0.06] px-4">
          <TopTab
            icon={<ListTodo size={15} strokeWidth={2} />}
            label="Tasks"
            count={openCount}
          />

          <div className="ml-auto flex items-center gap-2">
            <div ref={viewSettingsRef} className="relative">
              <ToolbarButton
                active={showViewSettings}
                onClick={() => {
                  setShowViewSettings((current) => !current);
                  setViewSettingsPanel("main");
                  setShowSortMenu(false);
                  setShowFilterMenu(false);
                }}
              >
                <Settings2 size={14} strokeWidth={1.8} />
                Display
              </ToolbarButton>

              <ViewSettingsMenu
                open={showViewSettings}
                panel={viewSettingsPanel}
                groupBy={groupBy}
                showCompleted={showCompleted}
                onPanelChange={setViewSettingsPanel}
                onGroupByChange={setGroupBy}
                onShowCompletedChange={setShowCompleted}
              />
            </div>

            <button
              type="button"
              onClick={openTaskCreate}
              className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-black/[0.09] bg-white px-3 text-[12px] font-medium tracking-[-0.005em] text-[#202020] shadow-[0_1px_1px_rgba(0,0,0,0.025)] transition hover:border-black/[0.13] hover:bg-[#FAFAFA]"
            >
              <Plus size={14} strokeWidth={1.8} />
              Create task
            </button>
          </div>
        </header>

        <div className="flex h-[46px] shrink-0 items-center justify-between border-b border-black/[0.06] px-4">
          <div className="flex items-center gap-1.5">
            <div ref={filterRef} className="relative">
              <ToolbarButton
                active={showFilterMenu}
                onClick={() => {
                  setShowFilterMenu((current) => !current);
                  setShowSortMenu(false);
                  setShowViewSettings(false);
                  setViewSettingsPanel("main");
                }}
              >
                <Settings2 size={13} strokeWidth={1.8} />
                Filter
                {filter !== "all" ? (
                  <span className="text-black/45">{filterLabel(filter)}</span>
                ) : null}
              </ToolbarButton>

              <FilterMenu
                open={showFilterMenu}
                filter={filter}
                onChange={(nextFilter) => {
                  setFilter(nextFilter);
                  setShowFilterMenu(false);
                }}
              />
            </div>

            {searchOpen ? (
              <div className="flex h-7 w-[220px] items-center gap-1.5 rounded-[6px] border border-black/[0.11] bg-white px-2 shadow-[0_1px_1px_rgba(0,0,0,0.025)]">
                <Search size={13} strokeWidth={1.8} className="shrink-0 text-black/40" />
                <input
                  ref={searchInputRef}
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Search tasks"
                  className="min-w-0 flex-1 border-0 bg-transparent p-0 text-[12px] font-medium text-[#202020] outline-none placeholder:text-black/30"
                />
                <button
                  type="button"
                  aria-label="Close task search"
                  onClick={() => {
                    setSearchOpen(false);
                    setSearchQuery("");
                  }}
                  className="grid h-5 w-5 shrink-0 place-items-center rounded-[4px] text-black/35 transition hover:bg-black/[0.04] hover:text-black/65"
                >
                  <X size={12} strokeWidth={1.8} />
                </button>
              </div>
            ) : (
              <IconToolbarButton
                label="Search tasks"
                onClick={() => {
                  setSearchOpen(true);
                  setShowSortMenu(false);
                  setShowFilterMenu(false);
                  setShowViewSettings(false);
                }}
              >
                <Search size={13} strokeWidth={1.8} />
              </IconToolbarButton>
            )}

            <div ref={sortRef} className="relative">
              <ToolbarButton
                active={showSortMenu}
                onClick={() => {
                  setShowSortMenu((current) => !current);
                  setShowFilterMenu(false);
                  setShowViewSettings(false);
                  setViewSettingsPanel("main");
                }}
              >
                <ArrowDownUp size={13} strokeWidth={1.8} />
                Sort
                <span className="text-black/45">{sortByLabel(sortBy)}</span>
              </ToolbarButton>

              <SortMenu
                open={showSortMenu}
                sortBy={sortBy}
                onChange={(nextSortBy) => {
                  setSortBy(nextSortBy);
                  setShowSortMenu(false);
                }}
              />
            </div>
          </div>

          <div />
        </div>

        <main className="min-h-0 min-w-0 max-w-full flex-1 overflow-x-hidden overflow-y-auto">
          {workspaceError ? (
            <div className="mx-4 mt-4 rounded-[8px] border border-[#f0d6d2] bg-[#fff8f7] px-3 py-2 text-[12px] font-medium text-[#9a4f46]">
              {workspaceError}
            </div>
          ) : null}

          {taskAutomationSettings.taskCreationMode === "Suggested" &&
          taskSuggestions.length > 0 ? (
            <div className="border-b border-black/[0.06] bg-[#FBFBFF] px-4 py-3">
              <div className="mb-2 flex items-center gap-2">
                <ListTodo size={14} strokeWidth={1.9} className="text-[#7666F0]" />
                <span className="text-[12px] font-semibold text-[#303030]">
                  Suggested tasks
                </span>
                <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] bg-white px-1.5 text-[10px] font-semibold text-black/40 ring-1 ring-black/[0.06]">
                  {taskSuggestions.length}
                </span>
                <span className="text-[11px] font-medium text-black/35">
                  from Reddit conversations
                </span>
              </div>

              <div className="flex flex-col gap-2">
                {taskSuggestions.map((suggestion) => {
                  const busy = suggestionActionId === suggestion.id;

                  return (
                    <div
                      key={suggestion.id}
                      className="flex min-w-0 items-center gap-3 rounded-[8px] border border-black/[0.06] bg-white px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="truncate text-[13px] font-medium text-[#202020]">
                            {suggestion.title}
                          </span>
                          {suggestion.dueDate ? (
                            <span className="shrink-0 text-[11px] font-medium text-[#7666F0]">
                              {getDueInfo(suggestion.dueDate, false).label}
                            </span>
                          ) : null}
                        </div>

                        <div className="mt-0.5 flex min-w-0 items-center gap-2 text-[11px] font-medium text-black/38">
                          {suggestion.redditUsername ? (
                            <span className="shrink-0">
                              u/{suggestion.redditUsername}
                            </span>
                          ) : null}
                          {suggestion.reason ? (
                            <span className="truncate">
                              {suggestion.reason}
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDismissTaskSuggestion(suggestion)}
                        className="inline-flex h-7 shrink-0 items-center rounded-[6px] border border-black/[0.08] bg-white px-2.5 text-[11px] font-medium text-black/55 hover:bg-[#F7F7F7] disabled:opacity-45"
                      >
                        Dismiss
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleAcceptTaskSuggestion(suggestion)}
                        className="inline-flex h-7 shrink-0 items-center rounded-[6px] bg-[#252525] px-2.5 text-[11px] font-medium text-white hover:bg-[#333333] disabled:opacity-45"
                      >
                        {busy ? "Saving..." : "Accept"}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          {loading ? (
            <div className="flex min-h-[420px] items-center justify-center">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-black/[0.08] border-t-[#8677FF]" />
            </div>
          ) : visibleTasks.length === 0 ? (
            <EmptyState onCreate={openTaskCreate} />
          ) : (
            <TaskTable
              tasks={visibleTasks}
              assignees={assigneesForPicker}
              groupBy={groupBy}
              onToggle={handleToggleTask}
              onDelete={handleDeleteTask}
            />
          )}
        </main>
      </div>

      {showCreate ? (
        <CreateTaskModal
          records={recordsForPicker}
          assignees={assigneesForPicker}
          onSave={handleCreateTask}
          onClose={() => setShowCreate(false)}
        />
      ) : null}
    </div>
  );
}

export default function TasksPage() {
  return (
    <Suspense fallback={null}>
      <TasksPageContent />
    </Suspense>
  );
}