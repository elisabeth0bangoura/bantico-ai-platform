"use client";

import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowLeft,
  Check,
  ChevronsUpDown,
  GripVertical,
  Heading1,
  ImagePlus,
  ListTodo,
  Minus,
  Palette,
  Plus,
  Trash2,
} from "lucide-react";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  type DocumentData,
} from "firebase/firestore";
import {
  getDownloadURL,
  getStorage,
  ref as storageRef,
  uploadBytes,
} from "firebase/storage";

import { auth, db } from "@/lib/firebaseClient";

export type ClientWorkPanelItem = {
  id?: string;
  workId?: string;
  clientWorkId?: string;
  clientId?: string;
  projectId?: string;
  workspaceId?: string;
  ownerUid?: string;
  businessId?: string;
  activeWork?: string;
  workName?: string;
  serviceName?: string;
  projectName?: string;
  name?: string;
  clientName?: string;
  companyName?: string;
  paymentStatus?: string;
  serviceStatus?: string;
  workStatus?: string;
  status?: string;
  state?: string;
};

type ProjectStatus = "active" | "waiting" | "completed" | "paused";
type BlockType = "title" | "description" | "todo" | "divider" | "image";
type BlockColor =
  | "default"
  | "gray"
  | "purple"
  | "blue"
  | "green"
  | "yellow"
  | "red";

type ProjectBlock = {
  id: string;
  type: BlockType;
  text: string;
  done?: boolean;
  dueDate?: string;
  color: BlockColor;
  imageUrl?: string;
  imagePath?: string;
  imageName?: string;
  imageAlt?: string;
  imageWidthPct?: number;
  imageFit?: "fit" | "crop";
  imageXPct?: number;
  imageTextEnabled?: boolean;
  imageTextSide?: "left" | "right";
};

type ContextMenuState = {
  open: boolean;
  x: number;
  y: number;
  blockId: string | null;
};

type SelectionToolbarState = {
  open: boolean;
  x: number;
  y: number;
  blockId: string | null;
};

type DragState = {
  blockId: string | null;
  overBlockId: string | null;
  position: "before" | "after";
};

type StyleVars = React.CSSProperties & Record<string, string>;

const IMAGE_DEFAULT_WIDTH_PCT = 70;
const IMAGE_MIN_WIDTH_PCT = 25;
const IMAGE_MAX_WIDTH_PCT = 100;

const STYLE_VARS: StyleVars = {
  fontFamily: '"OpenRunde","Inter",ui-sans-serif,system-ui,sans-serif',
  letterSpacing: "-0.02em",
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
  "--fg-4-10": "rgba(24,25,37,0.10)",
  "--purple-2": "#dad9fc",
  "--purple-4": "#918df6",
};

const STATUS_OPTIONS: { value: ProjectStatus; label: string }[] = [
  { value: "active", label: "Active" },
  { value: "waiting", label: "Waiting payment" },
  { value: "completed", label: "Completed" },
  { value: "paused", label: "Paused" },
];

const COLOR_OPTIONS: {
  value: BlockColor;
  label: string;
  swatch: string;
  background: string;
  text: string;
  hex: string;
}[] = [
  {
    value: "default",
    label: "Default",
    swatch: "bg-white border border-black/10",
    background: "bg-transparent",
    text: "text-[var(--fg-4)]",
    hex: "#181925",
  },
  {
    value: "gray",
    label: "Gray",
    swatch: "bg-[#f3f3f1]",
    background: "bg-[#f7f7f5]",
    text: "text-[#4f4a45]",
    hex: "#4f4a45",
  },
  {
    value: "purple",
    label: "Purple",
    swatch: "bg-[#eeeafd]",
    background: "bg-[#f5f2ff]",
    text: "text-[#4f3bf4]",
    hex: "#4f3bf4",
  },
  {
    value: "blue",
    label: "Blue",
    swatch: "bg-[#e9f2ff]",
    background: "bg-[#f1f7ff]",
    text: "text-[#2563eb]",
    hex: "#2563eb",
  },
  {
    value: "green",
    label: "Green",
    swatch: "bg-[#eaf7ed]",
    background: "bg-[#f2faf4]",
    text: "text-[#2f7d42]",
    hex: "#2f7d42",
  },
  {
    value: "yellow",
    label: "Yellow",
    swatch: "bg-[#fff3cf]",
    background: "bg-[#fff8df]",
    text: "text-[#946200]",
    hex: "#946200",
  },
  {
    value: "red",
    label: "Red",
    swatch: "bg-[#ffe8e5]",
    background: "bg-[#fff2f0]",
    text: "text-[#b42318]",
    hex: "#b42318",
  },
];

const TEXT_COLOR_OPTIONS = [
  { label: "Black", hex: "#181925", swatch: "bg-[#181925]" },
  { label: "Gray", hex: "#6b7280", swatch: "bg-[#6b7280]" },
  { label: "Purple", hex: "#4f3bf4", swatch: "bg-[#4f3bf4]" },
  { label: "Blue", hex: "#2563eb", swatch: "bg-[#2563eb]" },
  { label: "Green", hex: "#2f7d42", swatch: "bg-[#2f7d42]" },
  { label: "Yellow", hex: "#946200", swatch: "bg-[#d97706]" },
  { label: "Red", hex: "#b42318", swatch: "bg-[#b42318]" },
];

function projectStatusTextClass(status: ProjectStatus) {
  return status === "active"
    ? "text-[#2563eb]"
    : status === "waiting"
      ? "text-[#b45309]"
      : status === "completed"
        ? "text-[#2563eb]"
        : "text-[#6b7280]";
}

function makeId(prefix = "block") {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }

  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function defaultTextForBlock(type: BlockType) {
  if (type === "title") return "New title";
  if (type === "description") return "";
  if (type === "todo") return "New task";
  return "";
}

function createBlock(
  type: BlockType,
  text = defaultTextForBlock(type)
): ProjectBlock {
  return {
    id: makeId(type),
    type,
    text,
    done: false,
    dueDate: "",
    color: "default",
  };
}

function createDefaultBlocks() {
  return [
    createBlock("title", "Work plan"),
    createBlock(
      "description",
      "Write the scope, client agreement, timeline, payment notes, and next steps here."
    ),
    createBlock("todo", "Confirm scope"),
  ];
}

function readRouteParamValue(value: unknown) {
  if (Array.isArray(value)) {
    return decodeURIComponent(String(value[0] || "")).trim();
  }

  return decodeURIComponent(String(value || "")).trim();
}

function isProjectStatus(value: unknown): value is ProjectStatus {
  return (
    value === "active" ||
    value === "waiting" ||
    value === "completed" ||
    value === "paused"
  );
}

function isBlockType(value: unknown): value is BlockType {
  return (
    value === "title" ||
    value === "description" ||
    value === "todo" ||
    value === "divider" ||
    value === "image"
  );
}

function isBlockColor(value: unknown): value is BlockColor {
  return (
    value === "default" ||
    value === "gray" ||
    value === "purple" ||
    value === "blue" ||
    value === "green" ||
    value === "yellow" ||
    value === "red"
  );
}

function normalizeProjectBlocks(value: unknown): ProjectBlock[] {
  if (!Array.isArray(value)) return createDefaultBlocks();

  const normalized = value
    .map((item) => {
      if (!item || typeof item !== "object") return null;

      const data = item as Record<string, unknown>;
      const type = isBlockType(data.type) ? data.type : null;

      if (!type) return null;

      return {
        id:
          typeof data.id === "string" && data.id.trim()
            ? data.id
            : makeId(type),
        type,
        text: typeof data.text === "string" ? data.text : "",
        done: data.done === true,
        dueDate: typeof data.dueDate === "string" ? data.dueDate : "",
        color: isBlockColor(data.color) ? data.color : "default",
        imageUrl: typeof data.imageUrl === "string" ? data.imageUrl : "",
        imagePath: typeof data.imagePath === "string" ? data.imagePath : "",
        imageName: typeof data.imageName === "string" ? data.imageName : "",
        imageAlt: typeof data.imageAlt === "string" ? data.imageAlt : "",
        imageWidthPct: clampImageWidth(data.imageWidthPct),
        imageFit: normalizeImageFit(data.imageFit),
        imageXPct: clampImageX(data.imageXPct),
        imageTextEnabled: data.imageTextEnabled === true,
        imageTextSide: normalizeImageTextSide(data.imageTextSide),
      } satisfies ProjectBlock;
    })
    .filter(Boolean) as ProjectBlock[];

  return normalized.length ? normalized : createDefaultBlocks();
}

function clampImageWidth(value: unknown) {
  const n = Number(value);

  if (!Number.isFinite(n)) return IMAGE_DEFAULT_WIDTH_PCT;

  return Math.min(IMAGE_MAX_WIDTH_PCT, Math.max(IMAGE_MIN_WIDTH_PCT, n));
}

function normalizeSavedImageWidth(value: unknown) {
  return clampImageWidth(value);
}

function normalizeImageFit(value: unknown): "fit" | "crop" {
  return value === "crop" ? "crop" : "fit";
}

function clampImageX(value: unknown) {
  const n = Number(value);

  if (!Number.isFinite(n)) return 50;

  return Math.min(100, Math.max(0, n));
}

function normalizeImageTextSide(value: unknown): "left" | "right" {
  return value === "left" ? "left" : "right";
}

function getImageSideTextWidthPct(imageTextEnabled: boolean) {
  return imageTextEnabled ? 26 : 0;
}

function getImageGroupWidthPct(imageWidthPct: number, imageTextEnabled: boolean) {
  const sideTextWidthPct = getImageSideTextWidthPct(imageTextEnabled);

  return Math.min(100, Math.max(imageWidthPct, imageWidthPct + sideTextWidthPct));
}

function getImageColumnPct(imageWidthPct: number, groupWidthPct: number) {
  if (groupWidthPct <= 0) return 100;

  return Math.min(100, Math.max(10, (imageWidthPct / groupWidthPct) * 100));
}

function getImageGridTemplateColumns({
  imageWidthPct,
  groupWidthPct,
  imageTextEnabled,
  imageTextSide,
}: {
  imageWidthPct: number;
  groupWidthPct: number;
  imageTextEnabled: boolean;
  imageTextSide: "left" | "right";
}) {
  if (!imageTextEnabled) return undefined;

  const imageColumnPct = getImageColumnPct(imageWidthPct, groupWidthPct);
  const textColumnPct = Math.max(0, 100 - imageColumnPct);

  if (imageTextSide === "left") {
    return `minmax(180px, ${textColumnPct}%) minmax(0, ${imageColumnPct}%)`;
  }

  return `minmax(0, ${imageColumnPct}%) minmax(180px, ${textColumnPct}%)`;
}

function getAutoImageTextSide(
  imageXPct: number,
  currentSide: "left" | "right"
): "left" | "right" {
  const x = clampImageX(imageXPct);

  if (x <= 40) return "right";
  if (x >= 60) return "left";

  return currentSide;
}

function safeStorageFileName(name: string) {
  return (name || "image")
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 120);
}

function colorMeta(color: BlockColor) {
  return COLOR_OPTIONS.find((item) => item.value === color) ?? COLOR_OPTIONS[0];
}

function plainTextFromHtml(html: string) {
  if (typeof document === "undefined") return html;

  const container = document.createElement("div");
  container.innerHTML = html;
  return container.textContent || "";
}

function taskIdForTodoBlock(workId: string, blockId: string) {
  return `work_${workId}_todo_${blockId}`;
}

function plainTextFromBlock(block: ProjectBlock) {
  return plainTextFromHtml(block.text || "").trim();
}

function formatTodoDateLabel(value?: string) {
  if (!value) return "Due date";

  const date = new Date(`${value}T00:00:00`);

  if (Number.isNaN(date.getTime())) return "Due date";

  const formatted = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(date);

  return `Due ${formatted}`;
}

function MenuItem({
  icon,
  label,
  hint,
  destructive,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  hint?: string;
  destructive?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "flex w-full items-center justify-between rounded-[8px] px-2 py-1.5 text-left text-[13px] font-medium transition-colors",
        destructive
          ? "text-[#b42318] hover:bg-[#fff2f0]"
          : "text-[var(--fg-4)] hover:bg-[var(--bg-2)]",
      ].join(" ")}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--fg-2)]">
          {icon}
        </span>
        <span className="truncate">{label}</span>
      </span>

      {hint ? (
        <span className="ml-3 shrink-0 text-[11px] font-medium text-[var(--fg-1)]">
          {hint}
        </span>
      ) : null}
    </button>
  );
}

export default function WorkDetailEditor({
  item,
  onClose,
}: {
  item: ClientWorkPanelItem;
  onClose: () => void;
}) {
  const projectName =
    item.activeWork ||
    item.workName ||
    item.serviceName ||
    item.projectName ||
    item.name ||
    "Client work";

  const menuRef = useRef<HTMLDivElement | null>(null);
  const selectionToolbarRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const pendingImageActionRef = useRef<{
    mode: "insert" | "replace";
    blockId: string | null;
  } | null>(null);
  const imageResizeRef = useRef<{
    blockId: string;
    startX: number;
    startWidthPct: number;
  } | null>(null);
  const imagePositionRef = useRef<{
    blockId: string;
    startX: number;
    startXPercent: number;
    startWidthPct: number;
    canvasWidth: number;
  } | null>(null);
  const imageMoveFrameRef = useRef<number | null>(null);
  const pendingImageMoveRef = useRef<{
    blockId: string;
    imageWidthPct?: number;
    imageXPct?: number;
  } | null>(null);
  const editorRefs = useRef<Record<string, HTMLElement | null>>({});
  const selectedRangeRef = useRef<Range | null>(null);
  const toolbarPointerDownRef = useRef(false);
  const selectionUpdateTimerRef = useRef<number | null>(null);
  const saveTimerRef = useRef<number | null>(null);
const todoDateInputRefs = useRef<Record<string, HTMLInputElement | null>>({}); 
  const [status, setStatus] = useState<ProjectStatus>("active");
  const [showStatusMenu, setShowStatusMenu] = useState(false);
  const [blocks, setBlocks] = useState<ProjectBlock[]>(() => createDefaultBlocks());
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [pageLoadedFromFirebase, setPageLoadedFromFirebase] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [activeImageDragId, setActiveImageDragId] = useState<string | null>(null);

  const [contextMenu, setContextMenu] = useState<ContextMenuState>({
    open: false,
    x: 0,
    y: 0,
    blockId: null,
  });

  const [selectionToolbar, setSelectionToolbar] =
    useState<SelectionToolbarState>({
      open: false,
      x: 0,
      y: 0,
      blockId: null,
    });

  const [dragState, setDragState] = useState<DragState>({
    blockId: null,
    overBlockId: null,
    position: "after",
  });

  const clientProjectId = readRouteParamValue(
    item.workId || item.clientWorkId || item.id || ""
  );

  const ownerUid = readRouteParamValue(
    item.ownerUid || item.businessId || item.workspaceId || authUser?.uid || ""
  );

  const workspaceProjectId = readRouteParamValue(item.projectId || "");

  const activeBlock = useMemo(() => {
    if (!contextMenu.blockId) return null;
    return blocks.find((block) => block.id === contextMenu.blockId) ?? null;
  }, [blocks, contextMenu.blockId]);

  function flushPendingImageMove() {
    const pending = pendingImageMoveRef.current;

    imageMoveFrameRef.current = null;

    if (!pending) return;

    setBlocks((prev) =>
      prev.map((block) =>
        block.id === pending.blockId
          ? {
              ...block,
              ...(typeof pending.imageWidthPct === "number"
                ? { imageWidthPct: pending.imageWidthPct }
                : {}),
              ...(typeof pending.imageXPct === "number"
                ? { imageXPct: pending.imageXPct }
                : {}),
            }
          : block
      )
    );
  }

  function scheduleImageMoveUpdate(next: {
    blockId: string;
    imageWidthPct?: number;
    imageXPct?: number;
  }) {
    pendingImageMoveRef.current = next;

    if (imageMoveFrameRef.current !== null) return;

    imageMoveFrameRef.current = window.requestAnimationFrame(
      flushPendingImageMove
    );
  }

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setAuthUser(nextUser);
      setAuthReady(true);
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!authReady) return;

    if (!ownerUid || !workspaceProjectId || !clientProjectId) {
      setPageLoadedFromFirebase(true);
      return;
    }

    let cancelled = false;

    async function loadProjectPage() {
      setPageLoadedFromFirebase(false);

      try {
        const pageRef = doc(
          db,
          "businesses",
          ownerUid,
          "Projects",
          workspaceProjectId,
          "ClientWorks",
          clientProjectId,
          "WorkPages",
          "main"
        );

        const snap = await getDoc(pageRef);

        if (cancelled) return;

        if (snap.exists()) {
          const data = snap.data() as DocumentData;

          setBlocks(normalizeProjectBlocks(data.blocks));

          if (isProjectStatus(data.status)) {
            setStatus(data.status);
          } else {
            setStatus("active");
          }
        } else {
          setBlocks(createDefaultBlocks());
          setStatus("active");
        }
      } catch (error) {
        console.error("Failed to load project page:", error);
      } finally {
        if (!cancelled) {
          setPageLoadedFromFirebase(true);
        }
      }
    }

    loadProjectPage();

    return () => {
      cancelled = true;
    };
  }, [authReady, ownerUid, workspaceProjectId, clientProjectId]);

  useEffect(() => {
    if (!pageLoadedFromFirebase) return;
    if (!ownerUid || !workspaceProjectId || !clientProjectId) return;

    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }

    setSaveState("saving");

    saveTimerRef.current = window.setTimeout(async () => {
      try {
        const pageRef = doc(
          db,
          "businesses",
          ownerUid,
          "Projects",
          workspaceProjectId,
          "ClientWorks",
          clientProjectId,
          "WorkPages",
          "main"
        );

        await setDoc(
          pageRef,
          {
            status,
            blocks,
            title: projectName,
            ownerUid,
            projectId: workspaceProjectId,
            clientProjectId,
            workId: clientProjectId,
            clientWorkId: clientProjectId,
            clientId: item.clientId || "",
            updatedAt: serverTimestamp(),
            updatedByUid: authUser?.uid || ownerUid,
          },
          { merge: true }
        );

        const todoBlocks = blocks.filter(
          (block) => block.type === "todo" && plainTextFromBlock(block)
        );

        const activeTaskIds = new Set(
          todoBlocks.map((block) => taskIdForTodoBlock(clientProjectId, block.id))
        );

        const tasksCollectionRef = collection(
          db,
          "businesses",
          ownerUid,
          "Projects",
          workspaceProjectId,
          "Tasks"
        );

        await Promise.all(
          todoBlocks.map((block) => {
            const taskId = taskIdForTodoBlock(clientProjectId, block.id);
            const taskText = plainTextFromBlock(block);

            const taskRef = doc(
              db,
              "businesses",
              ownerUid,
              "Projects",
              workspaceProjectId,
              "Tasks",
              taskId
            );

            return setDoc(
              taskRef,
              {
                id: taskId,
                taskId,

                source: "work_todo",
                sourceBlockId: block.id,

                title: taskText,
                text: taskText,

                done: block.done === true,
                completed: block.done === true,
                status: block.done === true ? "completed" : "open",

                dueDate: block.dueDate || "",
                dueDateLabel: block.dueDate
                  ? formatTodoDateLabel(block.dueDate)
                  : "",

                ownerUid,
                businessId: ownerUid,
                workspaceId: item.workspaceId || ownerUid,
                projectId: workspaceProjectId,

                workId: clientProjectId,
                clientWorkId: clientProjectId,
                workName: projectName,
                activeWork: projectName,

                clientId: item.clientId || "",
                clientName: item.clientName || "",
                companyName: item.companyName || "",

                updatedAt: serverTimestamp(),
                updatedByUid: authUser?.uid || ownerUid,
              },
              { merge: true }
            );
          })
        );

        const existingTasksSnap = await getDocs(tasksCollectionRef);

        await Promise.all(
          existingTasksSnap.docs.map((taskDoc) => {
            const data = taskDoc.data() as {
              source?: string;
              workId?: string;
              clientWorkId?: string;
            };

            const isWorkTodoTask =
              data.source === "work_todo" &&
              (data.workId === clientProjectId ||
                data.clientWorkId === clientProjectId);

            if (!isWorkTodoTask) return Promise.resolve();

            if (activeTaskIds.has(taskDoc.id)) return Promise.resolve();

            return deleteDoc(taskDoc.ref);
          })
        );

        setSaveState("saved");
      } catch (error) {
        console.error("Failed to save project page:", error);
        setSaveState("idle");
      }
    }, 650);

    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }

      if (imageMoveFrameRef.current !== null) {
        window.cancelAnimationFrame(imageMoveFrameRef.current);
      }
    };
  }, [
    authUser?.uid,
    blocks,
    clientProjectId,
    item.clientId,
    item.clientName,
    item.companyName,
    item.workspaceId,
    ownerUid,
    pageLoadedFromFirebase,
    projectName,
    status,
    workspaceProjectId,
  ]);

  useEffect(() => {
    function closeMenu(event: MouseEvent) {
      const target = event.target as Node;

      if (menuRef.current?.contains(target)) return;
      if (selectionToolbarRef.current?.contains(target)) return;

      setContextMenu((prev) => ({ ...prev, open: false }));
    }

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        imageResizeRef.current = null;
        imagePositionRef.current = null;
        setContextMenu((prev) => ({ ...prev, open: false }));
        setSelectionToolbar((prev) => ({ ...prev, open: false }));
        setShowStatusMenu(false);
      }
    }

    document.addEventListener("mousedown", closeMenu);
    document.addEventListener("keydown", closeOnEscape);

    return () => {
      document.removeEventListener("mousedown", closeMenu);
      document.removeEventListener("keydown", closeOnEscape);

      if (selectionUpdateTimerRef.current !== null) {
        window.clearTimeout(selectionUpdateTimerRef.current);
      }

      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }

      if (imageMoveFrameRef.current !== null) {
        window.cancelAnimationFrame(imageMoveFrameRef.current);
      }
    };
  }, []);

  function scheduleSelectionToolbarUpdate() {
    if (selectionUpdateTimerRef.current !== null) {
      window.clearTimeout(selectionUpdateTimerRef.current);
    }

    selectionUpdateTimerRef.current = window.setTimeout(() => {
      selectionUpdateTimerRef.current = null;
      updateSelectionToolbarFromSelection();
    }, 40);
  }

  function updateSelectionToolbarFromSelection() {
    if (toolbarPointerDownRef.current) return;

    const selection = window.getSelection();

    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      setSelectionToolbar((prev) => ({ ...prev, open: false }));
      selectedRangeRef.current = null;
      return;
    }

    const selectedText = selection.toString().trim();

    if (!selectedText) {
      setSelectionToolbar((prev) => ({ ...prev, open: false }));
      selectedRangeRef.current = null;
      return;
    }

    const range = selection.getRangeAt(0);
    const anchorNode = selection.anchorNode;
    const anchorElement =
      anchorNode instanceof HTMLElement
        ? anchorNode
        : anchorNode?.parentElement ?? null;

    const editor = anchorElement?.closest<HTMLElement>(
      "[data-project-editor-id]"
    );

    if (!editor || !editor.dataset.projectEditorId) {
      setSelectionToolbar((prev) => ({ ...prev, open: false }));
      selectedRangeRef.current = null;
      return;
    }

    const rect = range.getBoundingClientRect();
    const savedRange = range.cloneRange();

    selectedRangeRef.current = savedRange;

    setSelectionToolbar({
      open: true,
      x: Math.max(12, Math.min(rect.left, window.innerWidth - 260)),
      y: Math.max(12, rect.top - 48),
      blockId: editor.dataset.projectEditorId,
    });
  }

  function openContextMenu(
    event: React.MouseEvent,
    blockId: string | null = null
  ) {
    event.preventDefault();
    event.stopPropagation();

    const menuWidth = 240;
    const menuHeight = blockId ? 430 : 218;

    const safeX = Math.min(event.clientX, window.innerWidth - menuWidth - 12);
    const safeY = Math.min(event.clientY, window.innerHeight - menuHeight - 12);

    setContextMenu({
      open: true,
      x: Math.max(12, safeX),
      y: Math.max(12, safeY),
      blockId,
    });
  }

  function closeContextMenu() {
    setContextMenu((prev) => ({ ...prev, open: false }));
  }

  function addBlock(type: BlockType) {
    const nextBlock = createBlock(type);

    setBlocks((prev) => {
      if (!contextMenu.blockId) return [...prev, nextBlock];

      const index = prev.findIndex((block) => block.id === contextMenu.blockId);
      if (index < 0) return [...prev, nextBlock];

      const copy = [...prev];
      copy.splice(index + 1, 0, nextBlock);
      return copy;
    });

    closeContextMenu();

    window.setTimeout(() => {
      const editor = editorRefs.current[nextBlock.id];
      editor?.focus();
    }, 0);
  }

  function insertBlockAfter(
    nextBlock: ProjectBlock,
    afterBlockId: string | null
  ) {
    setBlocks((prev) => {
      if (!afterBlockId) return [...prev, nextBlock];

      const index = prev.findIndex((block) => block.id === afterBlockId);
      if (index < 0) return [...prev, nextBlock];

      const copy = [...prev];
      copy.splice(index + 1, 0, nextBlock);
      return copy;
    });
  }

  function openImagePicker(mode: "insert" | "replace", blockId: string | null) {
    pendingImageActionRef.current = { mode, blockId };
    closeContextMenu();
    imageInputRef.current?.click();
  }

  async function uploadImageFile(file: File, imageId: string) {
    if (!ownerUid || !workspaceProjectId || !clientProjectId) {
      throw new Error("Project is still loading. Please try again.");
    }

    const storage = getStorage();
    const safeName = safeStorageFileName(file.name || `${imageId}.png`);
    const imagePath = `businesses/${ownerUid}/Projects/${workspaceProjectId}/ClientWorks/${clientProjectId}/WorkPages/main/images/${imageId}-${safeName}`;
    const ref = storageRef(storage, imagePath);

    await uploadBytes(ref, file, {
      contentType: file.type || "image/png",
      customMetadata: {
        ownerUid,
        projectId: workspaceProjectId,
        clientProjectId,
        workId: clientProjectId,
        blockId: imageId,
      },
    });

    const imageUrl = await getDownloadURL(ref);

    return {
      imageUrl,
      imagePath,
      imageName: file.name || safeName,
      imageAlt: file.name || "Project image",
    };
  }

  async function handleImageFileChange(
    event: React.ChangeEvent<HTMLInputElement>
  ) {
    const files = Array.from(event.target.files || []);
    const action = pendingImageActionRef.current;

    event.target.value = "";
    pendingImageActionRef.current = null;

    if (!files.length || !action) return;

    const imageFiles = files.filter((file) => file.type.startsWith("image/"));

    if (!imageFiles.length) {
      window.alert("Please choose an image file.");
      return;
    }

    setIsUploadingImage(true);
    setSaveState("saving");

    try {
      const uploadedBlocks: ProjectBlock[] = await Promise.all(
        imageFiles.map(async (file): Promise<ProjectBlock> => {
          const imageId = makeId("image");
          const uploaded = await uploadImageFile(file, imageId);

          return {
            id: imageId,
            type: "image" as const,
            text: "",
            done: false,
            dueDate: "",
            color: "default" as const,
            imageWidthPct: IMAGE_DEFAULT_WIDTH_PCT,
            imageFit: "fit" as const,
            imageXPct: 50,
            imageTextEnabled: false,
            imageTextSide: "right" as const,
            ...uploaded,
          } satisfies ProjectBlock;
        })
      );

      if (action.mode === "replace" && action.blockId) {
        const [firstImage, ...extraImages] = uploadedBlocks;

        setBlocks((prev) => {
          let replaced = false;
          let next = prev.map((block) => {
            if (block.id !== action.blockId) return block;

            replaced = true;
            return {
              ...block,
              type: "image" as const,
              text: "",
              done: false,
              dueDate: "",
              color: "default" as const,
              imageUrl: firstImage.imageUrl,
              imagePath: firstImage.imagePath,
              imageName: firstImage.imageName,
              imageAlt: firstImage.imageAlt,
              imageWidthPct: block.imageWidthPct ?? firstImage.imageWidthPct,
              imageFit: block.imageFit ?? firstImage.imageFit,
              imageXPct: block.imageXPct ?? firstImage.imageXPct,
              imageTextEnabled:
                block.imageTextEnabled ?? firstImage.imageTextEnabled ?? false,
              imageTextSide:
                block.imageTextSide ?? firstImage.imageTextSide ?? "right",
            };
          });

          if (!replaced) {
            next = [...next, firstImage];
          }

          if (extraImages.length) {
            const replaceIndex = next.findIndex(
              (block) => block.id === action.blockId
            );
            const insertIndex = replaceIndex >= 0 ? replaceIndex + 1 : next.length;

            next.splice(insertIndex, 0, ...extraImages);
          }

          return next;
        });

        return;
      }

      setBlocks((prev) => {
        if (!action.blockId) return [...prev, ...uploadedBlocks];

        const index = prev.findIndex((block) => block.id === action.blockId);
        if (index < 0) return [...prev, ...uploadedBlocks];

        const copy = [...prev];
        copy.splice(index + 1, 0, ...uploadedBlocks);
        return copy;
      });
    } catch (error) {
      console.error("Failed to upload image:", error);
      window.alert("Could not upload this image. Please try again.");
      setSaveState("idle");
    } finally {
      setIsUploadingImage(false);
    }
  }

  function removeImageFromBlock(id: string) {
    setBlocks((prev) => prev.filter((block) => block.id !== id));
  }

  function runImagePointerDrag({
    move,
    end,
  }: {
    move: (event: PointerEvent) => void;
    end?: () => void;
  }) {
    const previousUserSelect = document.body.style.userSelect;
    const previousCursor = document.body.style.cursor;
    const previousTouchAction = document.body.style.touchAction;

    document.body.style.userSelect = "none";
    document.body.style.cursor = "grabbing";
    document.body.style.touchAction = "none";

    function handleMove(event: PointerEvent) {
      event.preventDefault();
      move(event);
    }

    function handleEnd() {
      document.removeEventListener("pointermove", handleMove);
      document.removeEventListener("pointerup", handleEnd);
      document.removeEventListener("pointercancel", handleEnd);

      imageResizeRef.current = null;
      imagePositionRef.current = null;
      pendingImageMoveRef.current = null;
      setActiveImageDragId(null);

      document.body.style.userSelect = previousUserSelect;
      document.body.style.cursor = previousCursor;
      document.body.style.touchAction = previousTouchAction;

      end?.();
    }

    document.addEventListener("pointermove", handleMove, { passive: false });
    document.addEventListener("pointerup", handleEnd);
    document.addEventListener("pointercancel", handleEnd);
  }

  function startImageResize(event: React.PointerEvent, block: ProjectBlock) {
    event.preventDefault();
    event.stopPropagation();

    const frame = event.currentTarget.closest<HTMLElement>("[data-image-frame]");
    const grid = frame?.querySelector<HTMLElement>("[data-image-grid]");
    const startX = event.clientX;
    const startWidthPct = clampImageWidth(block.imageWidthPct);
    const imageTextEnabled = block.imageTextEnabled === true;
    const imageTextSide = normalizeImageTextSide(block.imageTextSide);

    let latestWidthPct = startWidthPct;

    imageResizeRef.current = null;
    imagePositionRef.current = null;
    setActiveImageDragId(block.id);

    runImagePointerDrag({
      move: (moveEvent) => {
        const delta = moveEvent.clientX - startX;

        latestWidthPct = clampImageWidth(startWidthPct + delta / 7);

        const nextGroupWidthPct = getImageGroupWidthPct(
          latestWidthPct,
          imageTextEnabled
        );

        if (frame) {
          frame.style.width = `${nextGroupWidthPct}%`;
        }

        if (grid) {
          const nextTemplate = getImageGridTemplateColumns({
            imageWidthPct: latestWidthPct,
            groupWidthPct: nextGroupWidthPct,
            imageTextEnabled,
            imageTextSide,
          });

          if (nextTemplate) {
            grid.style.gridTemplateColumns = nextTemplate;
          }
        }
      },
      end: () => {
        setBlocks((prev) =>
          prev.map((item) =>
            item.id === block.id
              ? {
                  ...item,
                  imageWidthPct: latestWidthPct,
                }
              : item
          )
        );
      },
    });
  }

  function toggleImageFit(id: string) {
    setBlocks((prev) =>
      prev.map((block) =>
        block.id === id
          ? {
              ...block,
              imageFit: block.imageFit === "crop" ? "fit" : "crop",
            }
          : block
      )
    );
  }

  function startImagePosition(event: React.PointerEvent, block: ProjectBlock) {
    if (!block.imageUrl) return;

    event.preventDefault();
    event.stopPropagation();

    const canvas = event.currentTarget.closest<HTMLElement>("[data-image-canvas]");
    const frame = event.currentTarget.closest<HTMLElement>("[data-image-frame]");
    const canvasWidth = canvas?.getBoundingClientRect().width || 1;
    const startX = event.clientX;
    const startXPercent = clampImageX(block.imageXPct);
    const startWidthPct = clampImageWidth(block.imageWidthPct);
    const startGroupWidthPct = getImageGroupWidthPct(
      startWidthPct,
      block.imageTextEnabled === true
    );
    const availableWidth = canvasWidth * (1 - startGroupWidthPct / 100);

    let latestXPercent = startXPercent;

    imageResizeRef.current = null;
    imagePositionRef.current = null;
    setActiveImageDragId(block.id);

    runImagePointerDrag({
      move: (moveEvent) => {
        const delta = moveEvent.clientX - startX;
        const deltaPercent =
          availableWidth > 0 ? (delta / availableWidth) * 100 : 0;

        latestXPercent = clampImageX(startXPercent + deltaPercent);

        const maxLeftPct = 100 - startGroupWidthPct;
        const nextLeftPct = (maxLeftPct * latestXPercent) / 100;

        if (frame) {
          frame.style.marginLeft = `${nextLeftPct}%`;
        }
      },
      end: () => {
        setBlocks((prev) =>
          prev.map((item) => {
            if (item.id !== block.id) return item;

            const currentSide = normalizeImageTextSide(item.imageTextSide);

            return {
              ...item,
              imageXPct: latestXPercent,
              imageTextSide:
                item.imageTextEnabled === true
                  ? getAutoImageTextSide(latestXPercent, currentSide)
                  : currentSide,
            };
          })
        );
      },
    });
  }

  function setImageXPosition(id: string, imageXPct: number) {
    const nextImageXPct = clampImageX(imageXPct);

    setBlocks((prev) =>
      prev.map((block) => {
        if (block.id !== id) return block;

        const currentSide = normalizeImageTextSide(block.imageTextSide);

        return {
          ...block,
          imageXPct: nextImageXPct,
          imageTextSide:
            block.imageTextEnabled === true
              ? getAutoImageTextSide(nextImageXPct, currentSide)
              : currentSide,
        };
      })
    );
  }

  function setImageSideText(id: string, side: "left" | "right") {
    setBlocks((prev) =>
      prev.map((block) =>
        block.id === id
          ? {
              ...block,
              imageTextEnabled: true,
              imageTextSide: side,
            }
          : block
      )
    );

    closeContextMenu();

    window.setTimeout(() => {
      editorRefs.current[id]?.focus();
    }, 0);
  }

  function removeImageSideText(id: string) {
    setBlocks((prev) =>
      prev.map((block) =>
        block.id === id
          ? {
              ...block,
              imageTextEnabled: false,
              imageTextSide: block.imageTextSide || "right",
              text: "",
            }
          : block
      )
    );

    closeContextMenu();
  }

  function updateBlockText(id: string, text: string) {
    setBlocks((prev) =>
      prev.map((block) => (block.id === id ? { ...block, text } : block))
    );
  }

  function updateBlockDueDate(id: string, dueDate: string) {
    setBlocks((prev) =>
      prev.map((block) => (block.id === id ? { ...block, dueDate } : block))
    );
  }

  function toggleTask(id: string) {
    setBlocks((prev) =>
      prev.map((block) =>
        block.id === id ? { ...block, done: !block.done } : block
      )
    );
  }

  function updateBlockColor(id: string, color: BlockColor) {
    setBlocks((prev) =>
      prev.map((block) => (block.id === id ? { ...block, color } : block))
    );
    closeContextMenu();
  }

  function deleteBlock(id: string) {
    setBlocks((prev) => prev.filter((block) => block.id !== id));
    closeContextMenu();
  }

  function moveBlock(
    draggedId: string,
    targetId: string,
    position: "before" | "after"
  ) {
    if (draggedId === targetId) return;

    setBlocks((prev) => {
      const fromIndex = prev.findIndex((block) => block.id === draggedId);
      const targetIndex = prev.findIndex((block) => block.id === targetId);

      if (fromIndex < 0 || targetIndex < 0) return prev;

      const next = [...prev];
      const [draggedBlock] = next.splice(fromIndex, 1);

      const updatedTargetIndex = next.findIndex(
        (block) => block.id === targetId
      );

      const insertIndex =
        position === "before" ? updatedTargetIndex : updatedTargetIndex + 1;

      next.splice(insertIndex, 0, draggedBlock);

      return next;
    });
  }

  function handleDragStart(event: React.DragEvent, blockId: string) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", blockId);

    setDragState({
      blockId,
      overBlockId: blockId,
      position: "after",
    });
  }

  function handleDragOver(event: React.DragEvent, blockId: string) {
    if (!dragState.blockId) return;

    event.preventDefault();

    const rect = event.currentTarget.getBoundingClientRect();
    const position =
      event.clientY < rect.top + rect.height / 2 ? "before" : "after";

    setDragState((prev) => ({
      ...prev,
      overBlockId: blockId,
      position,
    }));
  }

  function handleDrop(event: React.DragEvent, targetId: string) {
    event.preventDefault();

    const draggedId =
      dragState.blockId || event.dataTransfer.getData("text/plain") || "";

    if (draggedId) {
      moveBlock(draggedId, targetId, dragState.position);
    }

    setDragState({
      blockId: null,
      overBlockId: null,
      position: "after",
    });
  }

  function handleDragEnd() {
    setDragState({
      blockId: null,
      overBlockId: null,
      position: "after",
    });
  }

  function applyTextColor(hex: string) {
    toolbarPointerDownRef.current = true;

    const blockId = selectionToolbar.blockId;
    const editor = blockId ? editorRefs.current[blockId] : null;
    const savedRange = selectedRangeRef.current;

    if (!blockId || !editor || !savedRange) {
      toolbarPointerDownRef.current = false;
      return;
    }

    const range = savedRange.cloneRange();

    if (!editor.contains(range.commonAncestorContainer)) {
      toolbarPointerDownRef.current = false;
      return;
    }

    const selection = window.getSelection();

    editor.focus({ preventScroll: true });

    if (selection) {
      selection.removeAllRanges();
      selection.addRange(range);
    }

    try {
      const span = document.createElement("span");
      span.style.color = hex;

      const selectedContent = range.extractContents();
      span.appendChild(selectedContent);
      range.insertNode(span);

      editor.normalize();
      updateBlockText(blockId, editor.innerHTML);
    } catch (error) {
      console.error("Failed to apply text color:", error);
      toolbarPointerDownRef.current = false;
      return;
    }

    selection?.removeAllRanges();
    selectedRangeRef.current = null;

    setSelectionToolbar((prev) => ({ ...prev, open: false }));

    window.setTimeout(() => {
      toolbarPointerDownRef.current = false;
    }, 80);
  }

  function handleContentPaste(event: React.ClipboardEvent<HTMLElement>) {
    event.preventDefault();

    const text = event.clipboardData.getData("text/plain");
    document.execCommand("insertText", false, text);
  }

  function editableClassName(block: ProjectBlock, base: string) {
    const meta = colorMeta(block.color);

    return [
      base,
      "select-text outline-none selection:bg-[#9ec5ff] selection:text-[#111827] empty:before:pointer-events-none empty:before:text-[var(--fg-1)] empty:before:content-[attr(data-placeholder)]",
      meta.text,
    ].join(" ");
  }

  function setEditorRef(block: ProjectBlock, node: HTMLElement | null) {
    editorRefs.current[block.id] = node;

    if (!node) return;

    if (node.dataset.editorMountedFor === block.id) return;

    node.dataset.editorMountedFor = block.id;
    node.innerHTML = block.text || "";
  }

  function renderEditableBlock(block: ProjectBlock) {
    if (block.type === "image") {
      const imageWidthPct = clampImageWidth(block.imageWidthPct);
      const imageFit = normalizeImageFit(block.imageFit);
      const imageXPct = clampImageX(block.imageXPct);
      const imageTextEnabled = block.imageTextEnabled === true;
      const imageTextSide = normalizeImageTextSide(block.imageTextSide);
      const imageGroupWidthPct = getImageGroupWidthPct(
        imageWidthPct,
        imageTextEnabled
      );
      const imageGridTemplateColumns = getImageGridTemplateColumns({
        imageWidthPct,
        groupWidthPct: imageGroupWidthPct,
        imageTextEnabled,
        imageTextSide,
      });
      const maxLeftPct = 100 - imageGroupWidthPct;
      const imageLeftPct = (maxLeftPct * imageXPct) / 100;

      const imageMedia = (
        <div className="relative min-w-0">
          {block.imageUrl ? (
            <div
              title="Drag image left or right"
              onPointerDown={(event) => startImagePosition(event, block)}
              onContextMenu={(event) => openContextMenu(event, block.id)}
              className={[
                "relative w-full cursor-grab touch-none select-none overflow-hidden rounded-[12px] bg-transparent active:cursor-grabbing",
                imageFit === "crop" ? "aspect-[16/10]" : "",
              ].join(" ")}
            >
              <img
                src={block.imageUrl}
                alt={block.imageAlt || block.imageName || ""}
                className={[
                  "w-full rounded-[12px]",
                  imageFit === "crop"
                    ? "h-full object-cover"
                    : "max-h-[560px] object-contain",
                ].join(" ")}
                draggable={false}
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => openImagePicker("replace", block.id)}
              className="flex min-h-[160px] w-full flex-col items-center justify-center gap-2 rounded-[12px] border border-dashed border-[#dededb] bg-white text-[13px] font-medium text-[var(--fg-2)] transition-colors hover:border-[#c9c9c5] hover:text-[var(--fg-4)]"
            >
              <ImagePlus size={20} strokeWidth={1.9} />
              Add image
            </button>
          )}
        </div>
      );

      const imageTextPanel = imageTextEnabled ? (
        <div className="min-w-0">
          <div
            ref={(node) => setEditorRef(block, node)}
            data-project-editor-id={block.id}
            contentEditable
            suppressContentEditableWarning
            onInput={(event) =>
              updateBlockText(block.id, event.currentTarget.innerHTML)
            }
            onDragStart={(event) => event.preventDefault()}
            onPaste={handleContentPaste}
            onMouseUp={scheduleSelectionToolbarUpdate}
            onKeyUp={scheduleSelectionToolbarUpdate}
            data-placeholder="Write a description..."
            className={editableClassName(
              block,
              "min-h-[120px] w-full rounded-[12px] bg-transparent px-1 py-0 text-[15px] font-medium leading-7"
            )}
          />
        </div>
      ) : null;

      return (
        <div
          data-image-canvas
          className="group/image relative w-full overflow-visible rounded-[14px] bg-transparent"
        >
          <div
            data-image-frame
            className={[
              "relative max-w-full will-change-[margin-left,width]",
              activeImageDragId === block.id
                ? "transition-none"
                : "transition-[margin,width] duration-200 ease-out",
            ].join(" ")}
            style={{
              width: `${imageGroupWidthPct}%`,
              marginLeft: `${imageLeftPct}%`,
            }}
          >
            <div
              data-image-grid
              className={[
                imageTextEnabled ? "grid items-start gap-4" : "block",
              ].join(" ")}
              style={
                imageGridTemplateColumns
                  ? { gridTemplateColumns: imageGridTemplateColumns }
                  : undefined
              }
            >
              {imageTextEnabled && imageTextSide === "left"
                ? imageTextPanel
                : null}
              {imageMedia}
              {imageTextEnabled && imageTextSide === "right"
                ? imageTextPanel
                : null}
            </div>

            {block.imageUrl ? (
              <>
                <div
                  className="absolute right-2 top-2 flex items-center gap-1 opacity-0 transition-opacity group-hover/image:opacity-100"
                  onPointerDown={(event) => event.stopPropagation()}
                  onMouseDown={(event) => event.stopPropagation()}
                >
                  <button
                    type="button"
                    title="Align left"
                    onClick={() => setImageXPosition(block.id, 0)}
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-white/90 text-[#181925] shadow-[0_2px_10px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)] backdrop-blur"
                  >
                    <AlignLeft size={13} strokeWidth={2} />
                  </button>

                  <button
                    type="button"
                    title="Align center"
                    onClick={() => setImageXPosition(block.id, 50)}
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-white/90 text-[#181925] shadow-[0_2px_10px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)] backdrop-blur"
                  >
                    <AlignCenter size={13} strokeWidth={2} />
                  </button>

                  <button
                    type="button"
                    title="Align right"
                    onClick={() => setImageXPosition(block.id, 100)}
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-white/90 text-[#181925] shadow-[0_2px_10px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)] backdrop-blur"
                  >
                    <AlignRight size={13} strokeWidth={2} />
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleImageFit(block.id)}
                    className="rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-[#181925] shadow-[0_2px_10px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)] backdrop-blur"
                  >
                    {imageFit === "crop" ? "Fit" : "Crop"}
                  </button>

                  <button
                    type="button"
                    onClick={() => openImagePicker("replace", block.id)}
                    className="rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-[#181925] shadow-[0_2px_10px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)] backdrop-blur"
                  >
                    Replace
                  </button>

                  <button
                    type="button"
                    onClick={() => removeImageFromBlock(block.id)}
                    className="rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-[#b42318] shadow-[0_2px_10px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)] backdrop-blur"
                  >
                    Remove
                  </button>
                </div>

                <button
                  type="button"
                  aria-label="Resize image"
                  onPointerDown={(event) => startImageResize(event, block)}
                  className="absolute bottom-[-8px] right-[-8px] h-4 w-4 cursor-ew-resize touch-none rounded-full border border-black/10 bg-white opacity-0 shadow-[0_2px_10px_rgba(0,0,0,0.12)] transition-opacity group-hover/image:opacity-100"
                />
              </>
            ) : null}
          </div>
        </div>
      );
    }

    if (block.type === "title") {
      return (
        <div
          ref={(node) => setEditorRef(block, node)}
          data-project-editor-id={block.id}
          contentEditable
          suppressContentEditableWarning
          onInput={(event) =>
            updateBlockText(block.id, event.currentTarget.innerHTML)
          }
          onDragStart={(event) => event.preventDefault()}
          onPaste={handleContentPaste}
          onMouseUp={scheduleSelectionToolbarUpdate}
          onKeyUp={scheduleSelectionToolbarUpdate}
          data-placeholder="Title"
          className={editableClassName(
            block,
            "min-h-9 w-full bg-transparent text-[26px] font-semibold leading-9 tracking-[-0.03em]"
          )}
        />
      );
    }

if (block.type === "todo") {
  const dueLabel = formatTodoDateLabel(block.dueDate);

  return (
    <div className="flex max-w-full items-center gap-3">
      <button
        type="button"
        onClick={() => toggleTask(block.id)}
        className={[
          "flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-all",
          block.done
            ? "border-[#918df6] bg-[#918df6]"
            : "border-[rgba(0,0,0,0.15)] bg-white hover:border-[#918df6]",
        ].join(" ")}
      >
        {block.done ? (
          <Check size={11} strokeWidth={2.5} className="text-white" />
        ) : null}
      </button>

      <div className="flex min-w-0 items-center gap-2">
        <div
          ref={(node) => setEditorRef(block, node)}
          data-project-editor-id={block.id}
          contentEditable
          suppressContentEditableWarning
          onInput={(event) =>
            updateBlockText(block.id, event.currentTarget.innerHTML)
          }
          onDragStart={(event) => event.preventDefault()}
          onPaste={handleContentPaste}
          onMouseUp={scheduleSelectionToolbarUpdate}
          onKeyUp={scheduleSelectionToolbarUpdate}
          data-placeholder="To-do"
          className={[
            editableClassName(
              block,
              "min-h-7 min-w-[20px] max-w-[520px] bg-transparent text-[15px] font-medium leading-7"
            ),
            block.done
              ? "text-[var(--fg-2)] line-through decoration-[var(--fg-2)]"
              : "",
          ].join(" ")}
          style={{
            width: "fit-content",
          }}
        />

        <label
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          className={[
            "relative inline-flex h-6 shrink-0 cursor-pointer items-center rounded-full px-2 text-[11px] font-medium transition-colors",
            block.dueDate
              ? "bg-[#F6F6F6] text-black/50 hover:bg-[#EFEFEF] hover:text-black/65"
              : "text-black/30 hover:bg-[#F6F6F6] hover:text-black/50",
          ].join(" ")}
        >
          <span>{dueLabel}</span>

          <input
            type="date"
            value={block.dueDate || ""}
            onChange={(event) =>
              updateBlockDueDate(block.id, event.target.value)
            }
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </label>

        {block.dueDate ? (
          <button
            type="button"
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              updateBlockDueDate(block.id, "");
            }}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[13px] font-medium text-black/30 hover:bg-[var(--bg-a1)] hover:text-black/55"
          >
            ×
          </button>
        ) : null}
      </div>
    </div>
  );
}
    return (
      <div
        ref={(node) => setEditorRef(block, node)}
        data-project-editor-id={block.id}
        contentEditable
        suppressContentEditableWarning
        onInput={(event) =>
          updateBlockText(block.id, event.currentTarget.innerHTML)
        }
        onDragStart={(event) => event.preventDefault()}
        onPaste={handleContentPaste}
        onMouseUp={scheduleSelectionToolbarUpdate}
        onKeyUp={scheduleSelectionToolbarUpdate}
        data-placeholder="Write a description..."
        className={editableClassName(
          block,
          "min-h-7 w-full bg-transparent text-[15px] font-medium leading-7"
        )}
      />
    );
  }

  function renderBlock(block: ProjectBlock) {
    const meta = colorMeta(block.color);
    const isDragging = dragState.blockId === block.id;
    const showBeforeLine =
      dragState.overBlockId === block.id && dragState.position === "before";
    const showAfterLine =
      dragState.overBlockId === block.id && dragState.position === "after";

    const wrapperClass = [
      "group relative -mx-8 grid grid-cols-[24px_minmax(0,1fr)] gap-1 rounded-[8px] px-2 py-1 transition-[background-color,opacity,transform] duration-150",
      block.type === "divider" ? "items-center" : "items-start",
      block.color !== "default" ? meta.background : "",
      isDragging
        ? "opacity-35"
        : block.type === "image"
          ? ""
          : "hover:bg-[rgba(0,0,0,0.018)]",
    ].join(" ");

    return (
      <div
        key={block.id}
        data-project-block
        data-project-block-id={block.id}
        onContextMenu={(event) => openContextMenu(event, block.id)}
        onDragOver={(event) => handleDragOver(event, block.id)}
        onDrop={(event) => handleDrop(event, block.id)}
        className="relative"
      >
        {showBeforeLine ? (
          <div className="absolute left-0 right-0 top-[-2px] z-10 h-[2px] rounded-full bg-[#4f3bf4]" />
        ) : null}

        <div className={wrapperClass}>
          <button
            type="button"
            draggable
            onDragStart={(event) => handleDragStart(event, block.id)}
            onDragEnd={handleDragEnd}
            className="mt-1 flex h-6 w-6 cursor-grab items-center justify-center rounded-md text-[var(--fg-1)] opacity-35 transition-all duration-150 hover:bg-white hover:text-[var(--fg-3)] active:cursor-grabbing group-hover:opacity-100"
            aria-label={`Drag ${plainTextFromHtml(block.text) || block.type}`}
          >
            <GripVertical size={15} strokeWidth={2} />
          </button>

          {block.type === "divider" ? (
            <div className="py-3">
              <div className="border-t border-[#ececea]" />
            </div>
          ) : (
            <div className="min-w-0">{renderEditableBlock(block)}</div>
          )}
        </div>

        {showAfterLine ? (
          <div className="absolute bottom-[-2px] left-0 right-0 z-10 h-[2px] rounded-full bg-[#4f3bf4]" />
        ) : null}
      </div>
    );
  }

  return (
    <div className="h-full min-h-0 min-w-0">
      <section
        className="flex h-full min-w-0 flex-1 overflow-hidden bg-white text-[var(--fg-3)] antialiased"
        style={STYLE_VARS}
      >
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flex h-[64px] shrink-0 items-center gap-3 border-b border-[#F7F7F7] px-5">
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-[#f5f4f1]"
            >
              <ArrowLeft className="h-4 w-4 text-[#202020]" strokeWidth={2.1} />
            </button>

            <div className="min-w-0 flex-1">
              <h1 className="text-[18px] font-semibold tracking-[-0.02em] text-[#191919]">
                {projectName}
              </h1>
            </div>

            <div className="flex items-center gap-3">
              {saveState !== "idle" ? (
                <span className="text-[12px] font-medium text-[var(--fg-2)]">
                  {isUploadingImage
                    ? "Uploading image..."
                    : saveState === "saving"
                      ? "Saving..."
                      : "Saved"}
                </span>
              ) : null}

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowStatusMenu((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 text-sm font-medium"
                >
                  <span className={projectStatusTextClass(status)}>
                    {STATUS_OPTIONS.find((item) => item.value === status)?.label}
                  </span>
                  <ChevronsUpDown size={12} className="text-[var(--fg-2)]" />
                </button>

                {showStatusMenu ? (
                  <div className="absolute right-0 top-[32px] z-50 w-[180px] overflow-hidden rounded-[14px] bg-white shadow-[0_10px_40px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)]">
                    <div className="px-1.5 py-1.5">
                      {STATUS_OPTIONS.map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          onClick={() => {
                            setStatus(option.value);
                            setShowStatusMenu(false);
                          }}
                          className={[
                            "flex w-full items-center justify-between rounded-[10px] px-2 py-2 text-left text-sm font-medium transition-colors",
                            status === option.value
                              ? "bg-[var(--bg-2)] text-[var(--fg-4)]"
                              : "text-[var(--fg-4)] hover:bg-[var(--bg-2)]",
                          ].join(" ")}
                        >
                          <span>{option.label}</span>
                          {status === option.value ? (
                            <Check size={14} className="text-[var(--fg-3)]" />
                          ) : null}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          </header>

          <main
            onContextMenu={(event) => {
              const selection = window.getSelection();

              if (selection && !selection.isCollapsed) return;

              const target = event.target as HTMLElement | null;

              if (target?.closest("[data-project-block]")) return;

              openContextMenu(event);
            }}
            className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-5 py-10 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            <div className="mx-auto w-full max-w-[720px]">
              <div className="mb-6 flex items-center justify-between text-[12px] font-medium text-[var(--fg-2)]">
                <span>Work page</span>
                <span>Drag blocks from the left handle</span>
              </div>

              <div className="space-y-1">
                {blocks.map((block) => renderBlock(block))}
              </div>

              <button
                type="button"
                onClick={() => addBlock("description")}
                className="mt-3 flex h-8 items-center gap-2 rounded-[8px] px-2 text-[14px] font-medium text-[var(--fg-2)] transition-colors hover:bg-[var(--bg-a1)] hover:text-[var(--fg-4)]"
              >
                <Plus size={15} strokeWidth={2.2} />
                Add block
              </button>
            </div>
          </main>

          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={handleImageFileChange}
          />

          {selectionToolbar.open ? (
            <div
              ref={selectionToolbarRef}
              className="fixed z-[110] flex items-center gap-1 rounded-[12px] bg-[#181925] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.18)]"
              style={{ left: selectionToolbar.x, top: selectionToolbar.y }}
              onPointerDown={(event) => {
                toolbarPointerDownRef.current = true;
                event.preventDefault();
              }}
              onMouseDown={(event) => {
                toolbarPointerDownRef.current = true;
                event.preventDefault();
              }}
            >
              <div className="flex h-7 items-center gap-1 px-1.5 text-[11px] font-semibold text-white/70">
                <Palette size={13} />
                Text
              </div>

              {TEXT_COLOR_OPTIONS.map((option) => (
                <button
                  key={option.hex}
                  type="button"
                  title={option.label}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    toolbarPointerDownRef.current = true;
                    applyTextColor(option.hex);
                  }}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  className="flex h-7 w-7 items-center justify-center rounded-[8px] transition-colors hover:bg-white/10"
                >
                  <span
                    className={[
                      "h-3.5 w-3.5 rounded-full ring-1 ring-white/20",
                      option.swatch,
                    ].join(" ")}
                  />
                </button>
              ))}
            </div>
          ) : null}

          {contextMenu.open ? (
            <div
              ref={menuRef}
              className="fixed z-[100] w-[240px] overflow-hidden rounded-[14px] bg-white p-1.5 shadow-[0_16px_50px_rgba(0,0,0,0.14),0_0_0_1px_rgba(0,0,0,0.07)]"
              style={{ left: contextMenu.x, top: contextMenu.y }}
            >
              <div className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--fg-1)]">
                Add
              </div>

              <MenuItem
                icon={<Heading1 size={15} />}
                label="Title"
                hint="Large"
                onClick={() => addBlock("title")}
              />
              <MenuItem
                icon={<AlignLeft size={15} />}
                label="Description"
                hint="Text"
                onClick={() => addBlock("description")}
              />
              <MenuItem
                icon={<ImagePlus size={15} />}
                label="Image"
                hint="Upload"
                onClick={() => openImagePicker("insert", contextMenu.blockId)}
              />
              <MenuItem
                icon={<ListTodo size={15} />}
                label="To-do"
                hint="Task"
                onClick={() => addBlock("todo")}
              />
              <MenuItem
                icon={<Minus size={15} />}
                label="Divider"
                onClick={() => addBlock("divider")}
              />

              {activeBlock && activeBlock.type === "image" ? (
                <>
                  <div className="my-1 h-px bg-[var(--bg-a2)]" />

                  <div className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--fg-1)]">
                    Image layout
                  </div>

                  <MenuItem
                    icon={<AlignLeft size={15} />}
                    label="Text on left"
                    hint="Side"
                    onClick={() => setImageSideText(activeBlock.id, "left")}
                  />

                  <MenuItem
                    icon={<AlignRight size={15} />}
                    label="Text on right"
                    hint="Side"
                    onClick={() => setImageSideText(activeBlock.id, "right")}
                  />

                  {activeBlock.imageTextEnabled ? (
                    <MenuItem
                      icon={<Minus size={15} />}
                      label="Remove side text"
                      onClick={() => removeImageSideText(activeBlock.id)}
                    />
                  ) : null}
                </>
              ) : null}

              {activeBlock &&
              activeBlock.type !== "divider" &&
              activeBlock.type !== "image" ? (
                <>
                  <div className="my-1 h-px bg-[var(--bg-a2)]" />

                  <div className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--fg-1)]">
                    Block color
                  </div>

                  <div className="grid grid-cols-2 gap-1">
                    {COLOR_OPTIONS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() =>
                          updateBlockColor(activeBlock.id, option.value)
                        }
                        className="flex items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[12px] font-medium text-[var(--fg-4)] transition-colors hover:bg-[var(--bg-2)]"
                      >
                        <span
                          className={[
                            "h-3.5 w-3.5 shrink-0 rounded-full",
                            option.swatch,
                          ].join(" ")}
                        />
                        <span className="truncate">{option.label}</span>
                      </button>
                    ))}
                  </div>
                </>
              ) : null}

              {activeBlock ? (
                <>
                  <div className="my-1 h-px bg-[var(--bg-a2)]" />

                  <MenuItem
                    icon={<Trash2 size={15} />}
                    label="Delete block"
                    destructive
                    onClick={() => deleteBlock(activeBlock.id)}
                  />
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}