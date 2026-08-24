"use client";

import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  BadgeCheck,
  Building2,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleDashed,
  Copy,
  Filter,
  GamepadDirectional,
  Globe2,
  GripVertical,
  Heart,
  History,
  Mail,
  MessageCircle,
  MoreHorizontal,
  Plus,
  Search,
  Send,
  Settings,
  StickyNote,
  Trash2,
  UserCheck,
  UserRound,
  DollarSign,
  CalendarCheck2,
  Download,
  XCircle,
  type LucideIcon,
  X,
} from "lucide-react";
import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { useRouter } from "next/navigation";
import { onAuthStateChanged, type User } from "firebase/auth";
import { getFunctions, httpsCallable } from "firebase/functions";
import { auth, db } from "@/lib/firebaseClient";
import {
  identifyMixpanelUser,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";
import AddLeadModal, {
  type OpportunityRelationshipOption,
} from "./AddLeadModal";

type EnrichedRedditProfile = {
  username?: string | null;
  status?: string | null;
  authorAvatarUrl?: string | null;
  authorSnoovatarImg?: string | null;
  authorIconImg?: string | null;
};

type EnrichRedditProfilesResponse = {
  success?: boolean;
  profiles?: EnrichedRedditProfile[];
};

const REDDIT_PROFILE_BATCH_SIZE = 12;

type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

const ORGANISATION_ID_KEY = "bantico.signup.organisationId";
const WORKSPACE_ID_KEY = "bantico.signup.workspaceId";
const SIGNUP_STORAGE_KEY = "bantico_signup_draft";

function cleanWorkspaceScopeValue(value: unknown) {
  return String(value ?? "").trim();
}

function persistPipelineWorkspaceContext(
  context: BanticoWorkspaceContext,
) {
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
    // Browser storage must never block the pipeline.
  }
}

function readStoredPipelineWorkspaceContext(): BanticoWorkspaceContext {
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
      const draftRaw =
        window.sessionStorage.getItem(SIGNUP_STORAGE_KEY);

      if (draftRaw) {
        const draft = JSON.parse(draftRaw) as {
          organisationId?: unknown;
          workspaceId?: unknown;
        };

        organisationId =
          organisationId ||
          cleanWorkspaceScopeValue(draft.organisationId);
        workspaceId =
          workspaceId ||
          cleanWorkspaceScopeValue(draft.workspaceId);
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
  const url =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search)
      : null;

  const urlOrganisationId =
    url?.get("organisationId")?.trim() ||
    url?.get("organizationId")?.trim() ||
    "";

  const urlWorkspaceId =
    url?.get("workspaceId")?.trim() ||
    url?.get("workspaceIdForReads")?.trim() ||
    url?.get("workSpaceId")?.trim() ||
    "";

  if (urlOrganisationId && urlWorkspaceId) {
    const snapshot = await getDoc(
      doc(
        db,
        "Organisation",
        urlOrganisationId,
        "WorkSpace",
        urlWorkspaceId,
      ),
    );

    if (snapshot.exists()) {
      const context = {
        organisationId: urlOrganisationId,
        workspaceId: urlWorkspaceId,
      };
      persistPipelineWorkspaceContext(context);
      return context;
    }
  }

  const stored = readStoredPipelineWorkspaceContext();

  if (stored.organisationId && stored.workspaceId) {
    const snapshot = await getDoc(
      doc(
        db,
        "Organisation",
        stored.organisationId,
        "WorkSpace",
        stored.workspaceId,
      ),
    );

    if (snapshot.exists()) {
      persistPipelineWorkspaceContext(stored);
      return stored;
    }
  }

  const organisations = await getDocs(
    query(
      collection(db, "Organisation"),
      where("ownerUid", "==", user.uid),
      limit(10),
    ),
  );

  for (const organisationDocument of organisations.docs) {
    const organisationId = organisationDocument.id;
    const organisationData =
      organisationDocument.data() as Record<string, unknown>;

    const currentWorkspaceId =
      cleanWorkspaceScopeValue(
        organisationData.currentWorkspaceId,
      );

    if (currentWorkspaceId) {
      const snapshot = await getDoc(
        doc(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
          currentWorkspaceId,
        ),
      );

      if (snapshot.exists()) {
        const context = {
          organisationId,
          workspaceId: currentWorkspaceId,
        };
        persistPipelineWorkspaceContext(context);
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
      persistPipelineWorkspaceContext(context);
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
      cleanWorkspaceScopeValue(data.status).toLowerCase();

    if (
      status === "inactive" ||
      status === "disabled" ||
      status === "removed"
    ) {
      continue;
    }

    const organisationId =
      cleanWorkspaceScopeValue(data.organisationId) ||
      cleanWorkspaceScopeValue(data.organizationId);

    const workspaceId =
      cleanWorkspaceScopeValue(data.workspaceId) ||
      cleanWorkspaceScopeValue(data.workSpaceId);

    if (!organisationId || !workspaceId) continue;

    const context = { organisationId, workspaceId };
    persistPipelineWorkspaceContext(context);
    return context;
  }

  throw new Error(
    "Your Bantico Organisation / WorkSpace could not be resolved.",
  );
}

function getPipelineWorkspaceRef(
  context: BanticoWorkspaceContext,
) {
  return doc(
    db,
    "Organisation",
    context.organisationId,
    "WorkSpace",
    context.workspaceId,
  );
}

function usePipelineSidebarOverlap() {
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

function getPipelineWorkspaceChildDocRef(
  context: BanticoWorkspaceContext,
  ...pathSegments: string[]
) {
  return doc(
    db,
    "Organisation",
    context.organisationId,
    "WorkSpace",
    context.workspaceId,
    ...pathSegments,
  );
}

function getPipelineStagesSettingsRef(
  context: BanticoWorkspaceContext,
) {
  return getPipelineWorkspaceChildDocRef(
    context,
    "settings",
    "pipelineStages",
  );
}


type Stage = string;

type Source = "Reddit" | "LinkedIn" | "Email" | "Referral" | "Website" | "Other";

type ContactType = "Lead" | "Prospect" | "Client" | "Partner" | "Churned";

type PaymentStatus = "Paid" | "Unpaid" | "Draft" | "Overdue" | "—";

type OutreachLead = {
  id: string;
  name: string;
  company: string;
  website?: string;
  email?: string;
  location?: string;
  type?: ContactType;
  status?: string;
  revenue?: string;
  payment?: PaymentStatus;
  fit?: number | null;
  contactName?: string;
  priority?: string;
  priorityColor?: string;
  contractValue?: string;
  projectedCloseDate?: string | null;
  closeConfidence?: number;
  closeLostReason?: string;
  source: Source;
  stage: Stage;
  stageId?: string;
  lastContacted: unknown;
  nextInteraction?: unknown;
  nextInteractionAt?: unknown;
  nextContactAt?: unknown;
  nextActionAt?: unknown;
  followUpAt?: unknown;
  followUpDate?: unknown;
  notes: string;
  assignedTo: string;
  createdAt: unknown;
  pipelineOrder?: number | null;
  order?: number | null;
  updatedAt?: unknown;
  redditUsername?: string;
  avatarUrl?: string;
  personKey?: string;
  pipelineId?: string;
  trackedSearchId?: string;
  opportunityResultId?: string;
  relationshipId?: string | null;
  conversationId?: string | null;
  profileUrl?: string;
  opportunityName?: string;
  originalPostUrl?: string;
  latestEvidenceUrl?: string;
  latestEvidenceTitle?: string;
  nextStep?: string;
  intent?: string;
  matchScore?: number | null;
  contactedAt?: unknown;
  lastInteractionAt?: unknown;
};

type Template = {
  id: string;
  emoji: string;
  name: string;
  description: string;
  tag: string;
};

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

type PipelineStageColumn = {
  id: string;
  label: string;
  dot: string;
  icon: StageIconKey;
  description?: string;
  group?: StageGroup;
  locked?: boolean;
  stages: Stage[];
  defaultStage: Stage;
};

type WorkspacePipelineStageDoc = {
  id: string;
  name: string;
  description: string;
  color: string;
  icon: StageIconKey;
  group: StageGroup;
  locked: boolean;
};

type OutreachListStageDoc = {
  id?: string;
  name?: string;
  label?: string;
  dot?: string;
  color?: string;
  icon?: StageIconKey;
  description?: string;
  group?: StageGroup;
  locked?: boolean;
  order?: number;
};

type OutreachListDoc = {
  id: string;
  name?: string;
  title?: string;
  listName?: string;
  emoji?: string;
  templateId?: string;
  templateName?: string;
  stages?: OutreachListStageDoc[];
  columnCalculations?: Record<string, CalculationMode>;
  active?: boolean;
  archived?: boolean;
  deleted?: boolean;
};

type OpportunityFeedListDoc = {
  id: string;
  searchId: string;
  name: string;
  query: string;
  isActive: boolean;
  status: string;
};

type OpportunityFeedResultMatch = {
  list: OpportunityFeedListDoc;
  resultId: string;
  data: Record<string, unknown>;
};

type FirestoreRecord = {
  id: string;
  data: Record<string, unknown>;
};

type ListIntegrationDoc = {
  id: string;
  name?: string;
  type?: string;
  provider?: string;
  channel?: string;
  active?: boolean;
  deleted?: boolean;
  createdAt?: unknown;
};

type ListDialogMode =
  | "settings"
  | "attributes"
  | "integrations"
  | "slack"
  | "delete";

type DragPoint = {
  x: number;
  y: number;
};

type ActiveLeadDrag = {
  id: string;
  lead: OutreachLead;
  x: number;
  y: number;
  width: number;
  height: number;
  offsetX: number;
  offsetY: number;
};

type LeadDragTarget = {
  column: PipelineStageColumn;
  index: number;
};

type AccountFilter = "All" | string;
type OwnerFilter = "All" | string;
type StageFilter = "All" | string;
type RelativeDateFilter =
  | "All"
  | "1 day ago"
  | "3 days ago"
  | "1 week ago"
  | "1 month ago"
  | "3 months ago"
  | "6 months ago"
  | "1 year ago";

type AccountFilterOption = {
  name: string;
  website?: string;
};

type SortMode =
  | "Last contacted"
  | "Company"
  | "Contract value"
  | "Confidence";
type CalculationMode =
  | "none"
  | "ownerCount"
  | "unassignedCount"
  | "latestInteraction"
  | "oldestInteraction"
  | "sumContractValue"
  | "averageContractValue"
  | "highestValue"
  | "earliestCloseDate"
  | "latestCloseDate"
  // Legacy values kept so existing Firestore documents still render.
  | "count"
  | "averageConfidence";

type CalculationSubmenu =
  | "owner"
  | "lastInteraction"
  | "dealValue"
  | "closeDate"
  | null;

const DEFAULT_WORKSPACE_STAGES: WorkspacePipelineStageDoc[] = [
  {
    id: "new",
    name: "New",
    description: "A new relationship or opportunity.",
    color: "#A8A8A8",
    icon: "new",
    group: "progress",
    locked: false,
  },
  {
    id: "contacted",
    name: "Contacted",
    description: "You have reached out to this person.",
    color: "#8D8D8D",
    icon: "contacted",
    group: "progress",
    locked: false,
  },
  {
    id: "replied",
    name: "Replied",
    description: "The person has replied to your outreach.",
    color: "#4F9BE8",
    icon: "replied",
    group: "progress",
    locked: false,
  },
  {
    id: "interested",
    name: "Interested",
    description: "They have shown clear interest.",
    color: "#F0A23A",
    icon: "interested",
    group: "progress",
    locked: false,
  },
  {
    id: "qualified",
    name: "Qualified",
    description: "This relationship is a strong fit.",
    color: "#43A95F",
    icon: "qualified",
    group: "progress",
    locked: false,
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

function PipelineStageIcon({
  stage,
  className = "h-[14px] w-[14px]",
}: {
  stage: Pick<PipelineStageColumn, "icon" | "dot">;
  className?: string;
}) {
  const Icon = STAGE_ICON_MAP[stage.icon || "circle"];

  return (
    <Icon
      className={className}
      strokeWidth={1.9}
      style={{ color: stage.dot || "#A8A8A8" }}
    />
  );
}

const STAGES: { name: Stage; dot: string; bg: string; icon: StageIconKey }[] =
  DEFAULT_WORKSPACE_STAGES.map((stage) => ({
    name: stage.name,
    dot: stage.color,
    bg: "#FAFAFA",
    icon: stage.icon,
  }));

const PIPELINE_COLUMNS: PipelineStageColumn[] =
  DEFAULT_WORKSPACE_STAGES.map((stage) => ({
    id: stage.id,
    label: stage.name,
    dot: stage.color,
    icon: stage.icon,
    description: stage.description,
    group: stage.group,
    locked: stage.locked,
    stages: [stage.name],
    defaultStage: stage.name,
  }));

const STAGE_DOT_COLORS = [
  "#D4D4D8",
  "#D4D4D8",
  "#D89A4A",
  "#F2B51D",
  "#34B75B",
  "#4593E6",
  "#E65036",
  "#94A3B8",
] as const;

const DEFAULT_PIPELINE_ID = "Oppertunity";
const DEFAULT_PIPELINE_COLLECTION = "Pipelines";
const TRACKED_PIPELINE_COLLECTION = "pipelines";

const DEFAULT_OUTREACH_LIST: OutreachListDoc = {
  id: DEFAULT_PIPELINE_ID,
  name: "Opportunities",
  emoji: "🔗",
  templateId: "opportunities",
  templateName: "Opportunities",
  stages: PIPELINE_COLUMNS.map((column, index) => ({
    id: column.id,
    name: column.label,
    label: column.label,
    dot: column.dot,
    color: column.dot,
    icon: column.icon,
    description: column.description,
    group: column.group,
    locked: column.locked,
    order: index,
  })),
};

function cleanText(value: unknown) {
  return String(value ?? "").trim();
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

function normalizeWorkspacePipelineStages(
  value: unknown,
): WorkspacePipelineStageDoc[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];

    const raw = entry as Record<string, unknown>;
    const name = cleanText(raw.name);
    const id = cleanText(raw.id) || slugifyStage(name);
    const color = cleanText(raw.color) || "#A8A8A8";
    const icon = isStageIconKey(raw.icon) ? raw.icon : "circle";
    const group: StageGroup = raw.group === "done" ? "done" : "progress";

    if (!name || !id) return [];

    return [{
      id,
      name,
      description: cleanText(raw.description),
      color,
      icon,
      group,
      locked: raw.locked === true,
    } satisfies WorkspacePipelineStageDoc];
  });
}

function serializeWorkspacePipelineStages(stages: WorkspacePipelineStageDoc[]) {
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

function buildPipelineColumnsFromWorkspaceStages(
  stages: WorkspacePipelineStageDoc[],
): PipelineStageColumn[] {
  return stages.map((stage) => ({
    id: stage.id,
    label: stage.name,
    dot: stage.color,
    icon: stage.icon,
    description: stage.description,
    group: stage.group,
    locked: stage.locked,
    stages: [stage.name],
    defaultStage: stage.name,
  }));
}

function workspaceStagesToListStages(
  stages: WorkspacePipelineStageDoc[],
): OutreachListStageDoc[] {
  return stages.map((stage, index) => ({
    id: stage.id,
    name: stage.name,
    label: stage.name,
    dot: stage.color,
    color: stage.color,
    icon: stage.icon,
    description: stage.description,
    group: stage.group,
    locked: stage.locked,
    order: index,
  }));
}

function trackPipelineClientError(
  error: unknown,
  context: string,
  properties: Record<string, unknown> = {},
) {
  const normalizedError = error instanceof Error ? error : null;
  const userId = cleanText(properties.userId);

  if (userId) {
    identifyMixpanelUser(userId);
  }

  trackMixpanel("Client Error", {
    source: "pipeline",
    page: "pipeline_detail",
    context,
    errorName:
      normalizedError?.name ||
      "Error",
  });
}

function getMixpanelPipelineType(
  selectedPipelineId: string,
  isWorkspacePipeline: boolean,
) {
  if (
    selectedPipelineId ===
    DEFAULT_PIPELINE_ID
  ) {
    return "default";
  }

  return isWorkspacePipeline
    ? "workspace"
    : "tracked_search";
}

function getMixpanelStageCategory(
  value: unknown,
) {
  const normalized =
    cleanText(value).toLowerCase();

  if (
    normalized === "new" ||
    normalized === "contacted" ||
    normalized === "replied" ||
    normalized === "interested" ||
    normalized === "qualified" ||
    normalized === "customer" ||
    normalized === "unqualified"
  ) {
    return normalized;
  }

  return normalized
    ? "custom"
    : "unknown";
}

function readNestedText(
  value: unknown,
  paths: ReadonlyArray<ReadonlyArray<string>>,
) {
  if (!value || typeof value !== "object") return "";

  for (const path of paths) {
    let current: unknown = value;

    for (const key of path) {
      if (!current || typeof current !== "object") {
        current = undefined;
        break;
      }

      current = (current as Record<string, unknown>)[key];
    }

    const result = cleanText(current);
    if (result) return result;
  }

  return "";
}

function normalizeRelationshipUsername(value: unknown) {
  return cleanText(value).replace(/^u\//i, "").trim();
}

function normalizeRelationshipAvatarUrl(value: string) {
  const cleaned = value
    .replaceAll("&amp;", "&")
    .replaceAll("\\u0026", "&")
    .trim();

  if (!cleaned) return "";
  if (cleaned.startsWith("//")) return `https:${cleaned}`;
  if (/^http:\/\//i.test(cleaned)) {
    return cleaned.replace(/^http:\/\//i, "https://");
  }

  return cleaned;
}

function splitIntoBatches<T>(items: T[], batchSize: number) {
  const batches: T[][] = [];

  for (let index = 0; index < items.length; index += batchSize) {
    batches.push(items.slice(index, index + batchSize));
  }

  return batches;
}

function getEnrichedProfileAvatar(profile: EnrichedRedditProfile) {
  return normalizeRelationshipAvatarUrl(
    cleanText(profile.authorSnoovatarImg) ||
      cleanText(profile.authorAvatarUrl) ||
      cleanText(profile.authorIconImg),
  );
}

function getRedditFallbackAvatar(username: string) {
  let hash = 0;

  for (const character of username) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  return `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${hash % 8}.png`;
}

function getRelationshipAvatar(data: Record<string, unknown>) {
  const avatar = readNestedText(data, [
    ["participantPicture"],
    ["participantAvatar"],
    ["participantAvatarUrl"],
    ["participantImage"],
    ["participantImageUrl"],
    ["participantPhoto"],
    ["participantPhotoUrl"],
    ["participantProfilePicture"],
    ["participantIcon"],
    ["participant_picture"],
    ["participant_avatar"],
    ["participant_avatar_url"],
    ["participant_image_url"],
    ["participant_profile_picture"],
    ["avatar"],
    ["avatarUrl"],
    ["avatar_url"],
    ["authorAvatarUrl"],
    ["author_avatar_url"],
    ["profilePicture"],
    ["profilePictureUrl"],
    ["profile_picture"],
    ["profile_picture_url"],
    ["iconImg"],
    ["icon_img"],
    ["snoovatarImg"],
    ["snoovatar_img"],
    ["participant", "picture"],
    ["participant", "pictureUrl"],
    ["participant", "picture_url"],
    ["participant", "avatar"],
    ["participant", "avatarUrl"],
    ["participant", "avatar_url"],
    ["participant", "image"],
    ["participant", "imageUrl"],
    ["participant", "photo"],
    ["participant", "photoUrl"],
    ["participant", "profilePicture"],
    ["participant", "profilePictureUrl"],
    ["participant", "iconImg"],
    ["participant", "icon_img"],
    ["user", "avatar"],
    ["user", "avatarUrl"],
    ["user", "avatar_url"],
    ["user", "profilePicture"],
    ["user", "profilePictureUrl"],
    ["user", "iconImg"],
    ["profile", "avatar"],
    ["profile", "avatarUrl"],
    ["profile", "avatar_url"],
    ["profile", "profilePicture"],
    ["profile", "profilePictureUrl"],
    ["profile", "iconImg"],
  ]);

  return normalizeRelationshipAvatarUrl(avatar);
}

function isSelectableRedditRelationship(username: string) {
  const normalized = username.toLowerCase();

  return Boolean(username) &&
    normalized !== "reddit" &&
    normalized !== "redditadmin" &&
    normalized !== "automoderator" &&
    normalized !== "[deleted]" &&
    !normalized.startsWith("#");
}

function mapRelationshipOption(
  documentId: string,
  data: Record<string, unknown>,
  documentType: "relationship" | "reddit_chat",
): OpportunityRelationshipOption | null {
  const username = normalizeRelationshipUsername(
    cleanText(data.redditUsername) ||
      cleanText(data.username) ||
      cleanText(data.author) ||
      cleanText(data.personName) ||
      cleanText(data.displayName) ||
      cleanText(data.participantName) ||
      cleanText(data.participantId),
  );

  if (!isSelectableRedditRelationship(username)) return null;

  const personKey =
    cleanText(data.personKey) ||
    `reddit:${username.toLowerCase()}`;
  const profileUrl =
    cleanText(data.profileUrl) ||
    cleanText(data.redditProfileUrl) ||
    `https://www.reddit.com/user/${encodeURIComponent(username)}`;
  const subtitle =
    cleanText(data.whoTheyAre) ||
    cleanText(data.who_they_are) ||
    cleanText(data.role) ||
    cleanText(data.jobTitle) ||
    cleanText(data.bio) ||
    cleanText(data.description) ||
    (documentType === "relationship"
      ? "Saved Reddit relationship"
      : "Reddit conversation");

  return {
    id: personKey,
    name: `u/${username}`,
    redditUsername: username,
    personKey,
    relationshipId:
      documentType === "relationship"
        ? documentId
        : cleanText(data.relationshipId) || null,
    conversationId:
      documentType === "reddit_chat"
        ? documentId
        : cleanText(data.conversationId) ||
          cleanText(data.redditChatId) ||
          null,
    subtitle,
    avatarUrl: getRelationshipAvatar(data) || getRedditFallbackAvatar(username),
  
    website: profileUrl,
    profileUrl,
    source: "Reddit",
  };
}

function mapOpportunityFeedResultOption(
  _documentId: string,
  data: Record<string, unknown>,
  trackedSearch: OpportunityFeedListDoc,
): OpportunityRelationshipOption | null {
  // Opportunity Feed results have changed shape a few times. Read the current
  // top-level fields first, then fall back to nested author/profile objects so
  // every person visible in an Opportunity Feed list can be selected here.
  const username = normalizeRelationshipUsername(
    cleanText(data.redditUsername) ||
      cleanText(data.username) ||
      cleanText(data.authorName) ||
      cleanText(data.personName) ||
      cleanText(data.displayName) ||
      readNestedText(data, [
        ["author", "username"],
        ["author", "name"],
        ["authorProfile", "username"],
        ["authorProfile", "name"],
        ["profile", "username"],
        ["profile", "name"],
        ["user", "username"],
        ["user", "name"],
      ]) ||
      (typeof data.author === "string" ? cleanText(data.author) : ""),
  );

  if (!isSelectableRedditRelationship(username)) return null;

  const personKey =
    cleanText(data.personKey) ||
    `reddit:${username.toLowerCase()}`;
  const profileUrl =
    cleanText(data.profileUrl) ||
    cleanText(data.authorProfileUrl) ||
    cleanText(data.redditProfileUrl) ||
    `https://www.reddit.com/user/${encodeURIComponent(username)}`;
  const resultTitle =
    cleanText(data.title) ||
    cleanText(data.postTitle) ||
    cleanText(data.latestEvidenceTitle);
  const listLabel = trackedSearch.name || "Opportunity Feed";

  return {
    id: personKey,
    name: `u/${username}`,
    redditUsername: username,
    personKey,
    relationshipId: null,
    conversationId: null,
    subtitle: resultTitle
      ? `${listLabel} · ${resultTitle}`
      : `Opportunity Feed · ${listLabel}`,
    avatarUrl: getRelationshipAvatar(data) || getRedditFallbackAvatar(username),
  
    website: profileUrl,
    profileUrl,
    source: "Reddit",
  };
}

function mergeRelationshipOptions(
  opportunityFeedRelationships: OpportunityRelationshipOption[],
  chatRelationships: OpportunityRelationshipOption[],
  savedRelationships: OpportunityRelationshipOption[],
) {
  const relationshipMap = new Map<string, OpportunityRelationshipOption>();

  const mergeOption = (relationship: OpportunityRelationshipOption) => {
    const existing = relationshipMap.get(relationship.personKey);

    relationshipMap.set(relationship.personKey, {
      ...existing,
      ...relationship,
      relationshipId:
        relationship.relationshipId || existing?.relationshipId || null,
      conversationId:
        relationship.conversationId || existing?.conversationId || null,
      avatarUrl: relationship.avatarUrl || existing?.avatarUrl,
      subtitle:
        relationship.subtitle ||
        existing?.subtitle ||
        "Reddit relationship",
      website: relationship.website || existing?.website,
      profileUrl: relationship.profileUrl || existing?.profileUrl,
    });
  };

  // Opportunity Feed results from every visible list make each discovered
  // person searchable in the manual picker. Chats and All Relationships then
  // enrich the same person with conversation and relationship IDs without
  // creating duplicates.
  opportunityFeedRelationships.forEach(mergeOption);
  chatRelationships.forEach(mergeOption);
  savedRelationships.forEach(mergeOption);

  return Array.from(relationshipMap.values()).sort((first, second) =>
    first.name.localeCompare(second.name),
  );
}

function getLeadOrderValue(lead: OutreachLead, fallbackIndex: number) {
  if (typeof lead.pipelineOrder === "number") return lead.pipelineOrder;
  if (typeof lead.order === "number") return lead.order;
  return fallbackIndex;
}

function sortPipelineLeads(items: OutreachLead[]) {
  return items
    .map((lead, index) => ({ lead, index }))
    .sort((a, b) => {
      const aOrder = getLeadOrderValue(a.lead, a.index);
      const bOrder = getLeadOrderValue(b.lead, b.index);

      if (aOrder !== bOrder) return aOrder - bOrder;
      return a.index - b.index;
    })
    .map((item) => item.lead);
}

function clampIndex(index: number, max: number) {
  return Math.max(0, Math.min(index, max));
}

function slugifyStage(value: string) {
  const slug = cleanText(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

  return slug || `stage_${Date.now()}`;
}

function getOutreachListTitle(list: OutreachListDoc | null, fallbackId = "sales") {
  return (
    cleanText(list?.name) ||
    cleanText(list?.title) ||
    cleanText(list?.listName) ||
    (fallbackId ? "Pipeline" : "Opportunities")
  );
}

function normalizeStageDocs(
  list: OutreachListDoc | null,
): Array<
  Required<Pick<OutreachListStageDoc, "id" | "name" | "label" | "dot" | "order">> &
    Pick<OutreachListStageDoc, "icon">
> {
  const rawStages = Array.isArray(list?.stages) ? list?.stages || [] : [];

  const normalized = rawStages
    .map((stage, index) => {
      const label =
        cleanText(stage.label) ||
        cleanText(stage.name) ||
        cleanText(stage.id) ||
        `Stage ${index + 1}`;

      return {
        id: slugifyStage(cleanText(stage.id) || label),
        name: label,
        label,
        dot:
          cleanText(stage.dot) ||
          cleanText(stage.color) ||
          STAGE_DOT_COLORS[index % STAGE_DOT_COLORS.length],
        icon: isStageIconKey(stage.icon) ? stage.icon : "circle",
        order: typeof stage.order === "number" ? stage.order : index,
      };
    })
    .filter((stage) => Boolean(stage.label))
    .sort((a, b) => a.order - b.order);

  if (normalized.length > 0) return normalized;

  return (DEFAULT_OUTREACH_LIST.stages || []).map((stage, index) => {
    const label = cleanText(stage.label) || cleanText(stage.name) || `Stage ${index + 1}`;

    return {
      id: slugifyStage(cleanText(stage.id) || label),
      name: label,
      label,
      dot:
        cleanText(stage.dot) ||
        cleanText(stage.color) ||
        STAGE_DOT_COLORS[index % STAGE_DOT_COLORS.length],
      icon: isStageIconKey(stage.icon) ? stage.icon : "circle",
      order: typeof stage.order === "number" ? stage.order : index,
    };
  });
}

function buildPipelineColumnsFromList(list: OutreachListDoc | null) {
  return normalizeStageDocs(list).map((stage) => ({
    id: stage.id,
    label: stage.label,
    dot: stage.dot,
    icon: stage.icon || "circle",
    stages: [stage.label],
    defaultStage: stage.label,
  }));
}

function getPipelineCollectionName(pipelineId: string) {
  return pipelineId === DEFAULT_PIPELINE_ID
    ? DEFAULT_PIPELINE_COLLECTION
    : TRACKED_PIPELINE_COLLECTION;
}

function removeUndefinedFields<T extends Record<string, unknown>>(value: T) {
  return Object.fromEntries(
    Object.entries(value).filter(([, fieldValue]) => fieldValue !== undefined),
  ) as T;
}

function getLeadCollectionRef(
  workspaceContext: BanticoWorkspaceContext,
  pipelineId: string,
) {
  return collection(
    getPipelineWorkspaceRef(workspaceContext),
    "pipelines",
    pipelineId,
    "people",
  );
}

function getLeadDocRef(
  workspaceContext: BanticoWorkspaceContext,
  pipelineId: string,
  leadId: string,
) {
  return getPipelineWorkspaceChildDocRef(
    workspaceContext,
    "pipelines",
    pipelineId,
    "people",
    leadId,
  );
}

function getOutreachListCollectionRef(
  workspaceContext: BanticoWorkspaceContext,
) {
  return collection(
    getPipelineWorkspaceRef(workspaceContext),
    "pipelines",
  );
}

function getOutreachListDocRef(
  workspaceContext: BanticoWorkspaceContext,
  pipelineId: string,
) {
  return getPipelineWorkspaceChildDocRef(
    workspaceContext,
    "pipelines",
    pipelineId,
  );
}

function getOpportunityFeedListName(
  data: Record<string, unknown>,
  id: string,
) {
  return (
    cleanText(data.sidebarLabel) ||
    cleanText(data.name) ||
    cleanText(data.title) ||
    cleanText(data.query) ||
    id
  );
}

function mapOpportunityFeedListDocument(
  id: string,
  data: Record<string, unknown>,
): OpportunityFeedListDoc {
  return {
    id,
    searchId: cleanText(data.searchId) || id,
    name: getOpportunityFeedListName(data, id),
    query: cleanText(data.query),
    isActive: data.isActive !== false,
    status: cleanText(data.status) || "active",
  };
}

function readStringValues(value: unknown) {
  if (Array.isArray(value)) {
    return value.map(cleanText).filter(Boolean);
  }

  const singleValue = cleanText(value);
  return singleValue ? [singleValue] : [];
}

function getOpportunityFeedSourceIdentifiers(
  data: Record<string, unknown>,
) {
  const sourceContext =
    data.sourceContext && typeof data.sourceContext === "object"
      ? (data.sourceContext as Record<string, unknown>)
      : {};

  const exactIdentifiers = [
    cleanText(data.originTrackedSearchDocumentId),
    cleanText(sourceContext.trackedSearchDocumentId),
    cleanText(data.trackedSearchDocumentId),
    cleanText(data.originTrackedSearchId),
    cleanText(sourceContext.trackedSearchId),
    cleanText(data.trackedSearchId),
    cleanText(data.pipelineId),
  ].filter(Boolean);

  const arrayIdentifiers = [
    ...readStringValues(data.trackedSearchIds),
    ...readStringValues(sourceContext.trackedSearchIds),
  ];

  return Array.from(new Set([...exactIdentifiers, ...arrayIdentifiers]));
}

function getRedditRecordIdentity(
  data: Record<string, unknown>,
) {
  const redditUsername = normalizeRelationshipUsername(
    cleanText(data.redditUsername) ||
      cleanText(data.username) ||
      cleanText(data.author) ||
      cleanText(data.personName) ||
      cleanText(data.displayName) ||
      cleanText(data.participantName) ||
      cleanText(data.participantUsername) ||
      cleanText(data.participantId) ||
      cleanText(data.otherUsername) ||
      cleanText(data.recipientUsername),
  );

  const personKey =
    cleanText(data.personKey) ||
    (redditUsername ? `reddit:${redditUsername.toLowerCase()}` : "");

  return {
    redditUsername,
    personKey,
  };
}

function getIdentityKeys(data: Record<string, unknown>) {
  const { redditUsername, personKey } = getRedditRecordIdentity(data);

  return Array.from(
    new Set(
      [
        personKey.toLowerCase(),
        redditUsername ? `reddit:${redditUsername.toLowerCase()}` : "",
        redditUsername.toLowerCase(),
      ].filter(Boolean),
    ),
  );
}

function getOpportunityContactStage(
  data: Record<string, unknown>,
): Stage {
  const direction = (
    cleanText(data.lastMessageDirection) ||
    cleanText(data.messageDirection) ||
    cleanText(data.direction) ||
    readNestedText(data, [
      ["lastMessage", "direction"],
      ["latestMessage", "direction"],
    ])
  ).toLowerCase();
  const senderType = (
    cleanText(data.lastSenderType) ||
    cleanText(data.senderType) ||
    readNestedText(data, [
      ["lastMessage", "senderType"],
      ["latestMessage", "senderType"],
    ])
  ).toLowerCase();
  const unreadCount = Number(data.unreadCount ?? data.unreadMessages ?? 0);
  const lastMessageFromMe =
    data.lastMessageFromMe ??
    (data.lastMessage && typeof data.lastMessage === "object"
      ? (data.lastMessage as Record<string, unknown>).fromMe
      : undefined);

  const hasIncomingReply =
    direction === "incoming" ||
    direction === "inbound" ||
    direction === "received" ||
    senderType === "participant" ||
    senderType === "recipient" ||
    lastMessageFromMe === false ||
    (Number.isFinite(unreadCount) && unreadCount > 0);

  return hasIncomingReply ? "Replied" : "Contacted";
}

function keepMostAdvancedContactStage(
  currentStage: unknown,
  contactStage: Stage,
) {
  const normalizedCurrent = normalizePipelineStage(currentStage);

  if (normalizedCurrent === "New") return contactStage;
  if (normalizedCurrent === "Contacted" && contactStage === "Replied") {
    return "Replied";
  }

  return normalizedCurrent;
}

function hasContactActivity(data: Record<string, unknown>) {
  const stage = normalizePipelineStage(data.stage);

  return Boolean(
    cleanText(data.conversationId) ||
      cleanText(data.redditChatId) ||
      data.contactedAt ||
      data.lastInteractionAt ||
      data.lastMessageAt ||
      data.lastActivityAt ||
      stage !== "New",
  );
}

async function ensurePipelineDocument(
  workspaceContext: BanticoWorkspaceContext,
  ownerUidForReads: string,
  pipelineId: string,
  opportunityFeedList?: OpportunityFeedListDoc | null,
) {
  if (
    !workspaceContext.organisationId ||
    !workspaceContext.workspaceId ||
    !ownerUidForReads ||
    !pipelineId
  ) {
    return;
  }

  const pipelineRef = getOutreachListDocRef(
    workspaceContext,
    pipelineId,
  );
  const pipelineSnapshot = await getDoc(pipelineRef);
  const existingData = pipelineSnapshot.exists()
    ? (pipelineSnapshot.data() as Record<string, unknown>)
    : {};

  const isDefaultPipeline = pipelineId === DEFAULT_PIPELINE_ID;
  const existingPipelineStatus = cleanText(existingData.status).toLowerCase();
  const existingPipelineWasDeleted =
    existingData.active === false ||
    existingData.archived === true ||
    existingData.deleted === true ||
    existingPipelineStatus === "archived" ||
    existingPipelineStatus === "deleted";

  // A deleted tracked-search pipeline is a tombstone. Do not recreate it from
  // Opportunity Feed synchronization on the next snapshot.
  if (
    !isDefaultPipeline &&
    pipelineSnapshot.exists() &&
    existingPipelineWasDeleted
  ) {
    return false;
  }

  const previousSourceName = cleanText(existingData.sourceTrackedSearchName);
  const currentPipelineName =
    cleanText(existingData.name) ||
    cleanText(existingData.title) ||
    cleanText(existingData.listName);
  const sourcePipelineName =
    cleanText(opportunityFeedList?.name) ||
    cleanText(opportunityFeedList?.query) ||
    "Opportunity feed";
  const shouldSyncSourceName =
    !pipelineSnapshot.exists() ||
    !currentPipelineName ||
    currentPipelineName === "Pipeline" ||
    currentPipelineName === previousSourceName;
  const pipelineName = isDefaultPipeline
    ? "Opportunities"
    : shouldSyncSourceName
      ? sourcePipelineName
      : currentPipelineName;
  const now = serverTimestamp();
  const existingStages = Array.isArray(existingData.stages)
    ? existingData.stages
    : [];

  await setDoc(
    pipelineRef,
    removeUndefinedFields({
      id: pipelineId,
      pipelineId,
      trackedSearchId: pipelineId,
      trackedSearchDocumentId: isDefaultPipeline ? undefined : pipelineId,
      sourceTrackedSearchId: isDefaultPipeline
        ? undefined
        : cleanText(opportunityFeedList?.searchId) || pipelineId,
      sourceTrackedSearchName: isDefaultPipeline
        ? undefined
        : sourcePipelineName,
      sourceTrackedSearchQuery: isDefaultPipeline
        ? undefined
        : cleanText(opportunityFeedList?.query),
      name: pipelineName,
      title: pipelineName,
      listName: pipelineName,
      emoji: isDefaultPipeline ? "🔗" : cleanText(existingData.emoji) || "📌",
      type: isDefaultPipeline ? "default" : "pipeline",
      source: isDefaultPipeline ? "manual" : "opportunity_feed",
      templateId: isDefaultPipeline ? "opportunities" : "custom",
      templateName: pipelineName,
      defaultView: "pipeline",
      stages:
        existingStages.length > 0
          ? existingStages
          : normalizeStageDocs(DEFAULT_OUTREACH_LIST),
      active: true,
      archived: false,
      deleted: false,
      ownerUid: ownerUidForReads,
      ownerUidForReads,
      organisationId: workspaceContext.organisationId,
      workspaceId: workspaceContext.workspaceId,
      firestorePath:
        `Organisation/${workspaceContext.organisationId}` +
        `/WorkSpace/${workspaceContext.workspaceId}` +
        `/pipelines/${pipelineId}`,
      createdAt: pipelineSnapshot.exists()
        ? existingData.createdAt
        : now,
      updatedAt: now,
    }),
    { merge: true },
  );

  return true;
}

async function syncOpportunityFeedPersonToPipeline({
  workspaceContext,
  ownerUidForReads,
  match,
  sourceData,
  relationshipDocumentId,
  conversationDocumentId,
}: {
  workspaceContext: BanticoWorkspaceContext;
  ownerUidForReads: string;
  match: OpportunityFeedResultMatch;
  sourceData: Record<string, unknown>;
  relationshipDocumentId?: string | null;
  conversationDocumentId?: string | null;
}) {
  const resultData = match.data;
  const sourceIdentity = getRedditRecordIdentity(sourceData);
  const resultIdentity = getRedditRecordIdentity(resultData);
  const redditUsername =
    sourceIdentity.redditUsername || resultIdentity.redditUsername;

  if (!isSelectableRedditRelationship(redditUsername)) return;

  const pipelineAvailable = await ensurePipelineDocument(
    workspaceContext,
    ownerUidForReads,
    match.list.id,
    match.list,
  );

  if (pipelineAvailable === false) return;

  const personKey =
    sourceIdentity.personKey ||
    resultIdentity.personKey ||
    `reddit:${redditUsername.toLowerCase()}`;
  const leadId = encodeURIComponent(personKey);

  const leadRef = getLeadDocRef(
    workspaceContext,
    match.list.id,
    leadId,
  );
  const existingLeadSnapshot = await getDoc(leadRef);
  const existingLeadData = existingLeadSnapshot.exists()
    ? (existingLeadSnapshot.data() as Record<string, unknown>)
    : {};
  const contactStage = getOpportunityContactStage(sourceData);
  const stage = keepMostAdvancedContactStage(
    existingLeadData.stage,
    contactStage,
  );
  const interactionTimestamp =
    sourceData.lastMessageAt ||
    sourceData.lastInteractionAt ||
    sourceData.lastActivityAt ||
    sourceData.updatedAt ||
    sourceData.createdAt ||
    serverTimestamp();
  const profileUrl =
    cleanText(sourceData.profileUrl) ||
    cleanText(sourceData.redditProfileUrl) ||
    cleanText(resultData.profileUrl) ||
    `https://www.reddit.com/user/${encodeURIComponent(redditUsername)}`;
  const avatarUrl =
    getRelationshipAvatar(sourceData) ||
    getRelationshipAvatar(resultData) ||
    cleanText(resultData.avatarUrl) ||
    cleanText(resultData.authorAvatarUrl) ||
    getRedditFallbackAvatar(redditUsername);
  const evidenceUrl =
    cleanText(resultData.latestEvidenceUrl) ||
    cleanText(resultData.originalPostUrl) ||
    cleanText(resultData.postUrl) ||
    cleanText(resultData.permalink) ||
    cleanText(resultData.url);
  const evidenceTitle =
    cleanText(resultData.latestEvidenceTitle) ||
    cleanText(resultData.title) ||
    cleanText(resultData.postTitle) ||
    cleanText(resultData.text);
  const nextStep =
    cleanText(resultData.nextStep) ||
    cleanText(resultData.recommendedAction) ||
    cleanText(sourceData.nextStep) ||
    (stage === "Replied" ? "Review and respond" : "Wait for a response");
  const score = Number(
    resultData.matchScore ??
      resultData.score ??
      resultData.relevanceScore ??
      sourceData.opportunityMatchScore ??
      0,
  );

  await setDoc(
    leadRef,
    removeUndefinedFields({
      name: redditUsername,
      displayName: `u/${redditUsername}`,
      company: `u/${redditUsername}`,
      contactName: `u/${redditUsername}`,
      redditUsername,
      personKey,
      relationshipId:
        cleanText(sourceData.relationshipId) ||
        cleanText(relationshipDocumentId) ||
        cleanText(existingLeadData.relationshipId) ||
        null,
      conversationId:
        cleanText(sourceData.conversationId) ||
        cleanText(sourceData.redditChatId) ||
        cleanText(conversationDocumentId) ||
        cleanText(existingLeadData.conversationId) ||
        null,
      profileUrl,
      website: evidenceUrl || profileUrl,
      avatarUrl,
      source: "Reddit",
      stage,
      pipelineId: match.list.id,
      trackedSearchId: match.list.id,
      trackedSearchDocumentId: match.list.id,
      sourceTrackedSearchId: match.list.searchId,
      trackedSearchName: match.list.name,
      trackedSearchQuery: match.list.query,
      opportunityResultId:
        match.resultId ||
        cleanText(sourceData.sourceOpportunityId) ||
        cleanText(existingLeadData.opportunityResultId),
      opportunityName: evidenceTitle || match.list.name,
      originalPostUrl: evidenceUrl,
      latestEvidenceUrl: evidenceUrl,
      latestEvidenceTitle: evidenceTitle,
      subreddit:
        cleanText(resultData.subreddit) ||
        cleanText(sourceData.subreddit),
      intent:
        cleanText(resultData.intent) ||
        cleanText(resultData.intentLabel) ||
        cleanText(sourceData.opportunityIntent),
      matchScore: Number.isFinite(score) ? score : null,
      nextStep,
      status: nextStep,
      notes:
        cleanText(existingLeadData.notes) ||
        cleanText(sourceData.lastOutreachText) ||
        cleanText(sourceData.lastMessage),
      contactedAt:
        existingLeadData.contactedAt ||
        sourceData.contactedAt ||
        interactionTimestamp,
      lastInteractionAt: interactionTimestamp,
      lastContacted: interactionTimestamp,
      createdAt:
        existingLeadSnapshot.exists()
          ? existingLeadData.createdAt
          : sourceData.createdAt || serverTimestamp(),
      updatedAt: serverTimestamp(),
      ownerUid: ownerUidForReads,
      organisationId: workspaceContext.organisationId,
      workspaceId: workspaceContext.workspaceId,
    }),
    { merge: true },
  );
}

function getListIntegrationsCollectionRef(
  workspaceContext: BanticoWorkspaceContext,
  pipelineId: string,
) {
  return collection(
    getPipelineWorkspaceRef(workspaceContext),
    "pipelines",
    pipelineId,
    "integrations",
  );
}

function getListIntegrationDocRef(
  workspaceContext: BanticoWorkspaceContext,
  pipelineId: string,
  integrationId: string,
) {
  return getPipelineWorkspaceChildDocRef(
    workspaceContext,
    "pipelines",
    pipelineId,
    "integrations",
    integrationId,
  );
}

function getSafeListActionName(title: string, fallback = "Pipeline") {
  return cleanText(title) || fallback;
}




const SOURCES: Source[] = [
  "LinkedIn",
  "Email",
  "Referral",
  "Website",
  "Other",
];

const RELATIVE_DATE_FILTERS: Exclude<
  RelativeDateFilter,
  "All"
>[] = [
  "1 day ago",
  "3 days ago",
  "1 week ago",
  "1 month ago",
  "3 months ago",
  "6 months ago",
  "1 year ago",
];

const SORT_MODES: SortMode[] = [
  "Last contacted",
  "Company",
  "Contract value",
  "Confidence",
];

const TAG_COLORS = [
  "#FCEBDD", // orange
  "#E2F2FB", // blue
  "#DDF7E7", // green
  "#E2F2FB", // blue
  "#FCEBDD", // orange
  "#F1E6FF", // purple
  "#FCEBDD", // orange
  "#F1F1F3", // neutral
] as const;

const TAG_TEXT_COLORS = [
  "#A45A08",
  "#1768AE",
  "#18783A",
  "#1768AE",
  "#A45A08",
  "#7B3FC3",
  "#A45A08",
  "#66686C",
] as const;

const TAG_BORDER_COLORS = [
  "transparent",
  "transparent",
  "transparent",
  "transparent",
  "transparent",
  "transparent",
  "transparent",
  "transparent",
] as const;

function getTagPaletteStyle(colorIndex: number): React.CSSProperties {
  const safeIndex =
    ((colorIndex % TAG_COLORS.length) + TAG_COLORS.length) % TAG_COLORS.length;

  return {
    backgroundColor: TAG_COLORS[safeIndex],
    color: TAG_TEXT_COLORS[safeIndex],
    border: `1px solid ${TAG_BORDER_COLORS[safeIndex]}`,
  };
}

const SOURCE_TAG_STYLES: Record<Source, React.CSSProperties> = {
  Reddit: getTagPaletteStyle(4),
  LinkedIn: getTagPaletteStyle(5),
  Email: getTagPaletteStyle(0),
  Referral: getTagPaletteStyle(4),
  Website: getTagPaletteStyle(2),
  Other: getTagPaletteStyle(3),
};

function normalizePipelineStage(value: unknown): Stage {
  const rawStage = cleanText(value);
  const normalized = rawStage.toLowerCase();

  const stageMap: Record<string, Stage> = {
    new: "New",
    lead: "New",
    contacted: "Contacted",
    qualification: "Qualified",
    qualified: "Qualified",
    replied: "Replied",
    response: "Replied",
    interested: "Interested",
    demo: "Interested",
    trial: "Interested",
    proposal: "Interested",
    customer: "Customer",
    won: "Customer",
    unqualified: "Unqualified",
    lost: "Unqualified",
  };

  return stageMap[normalized] || rawStage || "New";
}

function getPipelinePersonName(
  data: Record<string, unknown>,
  fallbackId: string,
) {
  const username = (
    cleanText(data.redditUsername) ||
    cleanText(data.username) ||
    cleanText(data.author) ||
    cleanText(data.displayName) ||
    cleanText(data.personKey).replace(/^reddit:/i, "") ||
    fallbackId
  ).replace(/^u\//i, "");

  return username;
}

function mapPipelinePersonDocument(
  id: string,
  rawData: Record<string, unknown>,
  storageStage?: PipelineStageColumn | null,
): OutreachLead {
  const redditUsername = getPipelinePersonName(rawData, id);
  const profileUrl =
    cleanText(rawData.profileUrl) ||
    `https://www.reddit.com/user/${encodeURIComponent(redditUsername)}`;
  const originalPostUrl =
    cleanText(rawData.originalPostUrl) ||
    cleanText(rawData.latestEvidenceUrl) ||
    cleanText(rawData.postUrl);
  const nextStep =
    cleanText(rawData.nextStep) ||
    cleanText(rawData.recommendedAction) ||
    "Wait for a response";
  const score = Number(
    rawData.matchScore ??
      rawData.score ??
      rawData.relevanceScore ??
      0,
  );

  return {
    id,
    name: redditUsername,
    company: `u/${redditUsername}`,
    website: originalPostUrl || profileUrl,
    email: cleanText(rawData.email) || undefined,
    location:
      cleanText(rawData.subreddit) ||
      cleanText(rawData.location) ||
      "Reddit",
    type: "Lead",
    status: nextStep,
    revenue: nextStep,
    payment: "—",
    fit: Number.isFinite(score) ? score : null,
    contactName: `u/${redditUsername}`,
    priority:
      cleanText(rawData.intent) ||
      cleanText(rawData.intentLabel) ||
      undefined,
    contractValue: "",
    projectedCloseDate: null,
    closeLostReason:
      cleanText(rawData.opportunityName) ||
      cleanText(rawData.latestEvidenceTitle) ||
      cleanText(rawData.postTitle) ||
      "",
    source: "Reddit",
    stage:
      cleanText(storageStage?.defaultStage) ||
      cleanText(storageStage?.label) ||
      normalizePipelineStage(rawData.stage),
    stageId:
      cleanText(storageStage?.id) ||
      cleanText(rawData.stageId) ||
      undefined,
    lastContacted:
      rawData.contactedAt ||
      rawData.lastInteractionAt ||
      rawData.updatedAt ||
      rawData.createdAt ||
      null,
    nextInteraction:
      rawData.followUpAt ||
      rawData.nextInteractionAt ||
      null,
    notes:
      cleanText(rawData.lastOutreachText) ||
      cleanText(rawData.notes),
    assignedTo: "",
    createdAt: rawData.createdAt || rawData.contactedAt || null,
    pipelineOrder:
      typeof rawData.pipelineOrder === "number"
        ? rawData.pipelineOrder
        : typeof rawData.order === "number"
          ? rawData.order
          : null,
    updatedAt: rawData.updatedAt || null,
    redditUsername,
    avatarUrl:
      cleanText(rawData.avatarUrl) ||
      cleanText(rawData.authorAvatarUrl),
    personKey:
      cleanText(rawData.personKey) ||
      `reddit:${redditUsername.toLowerCase()}`,
    pipelineId:
      cleanText(rawData.pipelineId) ||
      cleanText(rawData.trackedSearchId),
    trackedSearchId: cleanText(rawData.trackedSearchId),
    opportunityResultId: cleanText(rawData.opportunityResultId),
    relationshipId: cleanText(rawData.relationshipId) || null,
    originalPostUrl,
    latestEvidenceUrl:
      cleanText(rawData.latestEvidenceUrl) ||
      originalPostUrl,
    latestEvidenceTitle:
      cleanText(rawData.latestEvidenceTitle) ||
      cleanText(rawData.postTitle),
    nextStep,
    intent:
      cleanText(rawData.intent) ||
      cleanText(rawData.intentLabel),
    matchScore: Number.isFinite(score) ? score : null,
    contactedAt: rawData.contactedAt,
    lastInteractionAt: rawData.lastInteractionAt,
  };
}

function getTagBackground(label: string, index = 0) {
  let hash = index;

  for (let charIndex = 0; charIndex < label.length; charIndex += 1) {
    hash = (hash * 31 + label.charCodeAt(charIndex)) >>> 0;
  }

  return TAG_COLORS[hash % TAG_COLORS.length];
}

function getTagStyle(label: string, index = 0): React.CSSProperties {
  let hash = index;

  for (let charIndex = 0; charIndex < label.length; charIndex += 1) {
    hash = (hash * 31 + label.charCodeAt(charIndex)) >>> 0;
  }

  return getTagPaletteStyle(hash % TAG_COLORS.length);
}

const USE_CASES = [
  "Sales",
  "Agency",
  "Cold Outreach",
  "Partnerships",
  "Investors",
];

const TEMPLATES: Template[] = [
  {
    id: "cold-linkedin",
    emoji: "💼",
    name: "Cold LinkedIn Outreach",
    description:
      "Track LinkedIn prospects from first connection to booked call. Ideal for solo founders and SDRs running manual sequences.",
    tag: "Cold Outreach",
  },
  {
    id: "agency-pipeline",
    emoji: "🎯",
    name: "Agency Pipeline",
    description:
      "For outreach agencies managing multiple client campaigns. Track leads by source, assign owners, and monitor conversion at every stage.",
    tag: "Agency",
  },
  {
    id: "email-sequence",
    emoji: "✉️",
    name: "Email Sequence Tracker",
    description:
      "Manage cold email outreach end-to-end. Know exactly who replied, went cold, and when to follow up.",
    tag: "Sales",
  },
  {
    id: "partnership",
    emoji: "🤝",
    name: "Partnership Outreach",
    description:
      "Identify and track integration or co-marketing partners. Keep notes, follow-up dates, and deal status in one place.",
    tag: "Partnerships",
  },
  {
    id: "investor",
    emoji: "💰",
    name: "Investor Pipeline",
    description:
      "Track warm intros and cold outreach with investors. Log meeting notes and next steps at every stage.",
    tag: "Investors",
  },
];
function formatDate(value: unknown) {
  const timestamp = getUnknownDateMs(value);
  if (!timestamp) return null;

  return new Date(timestamp).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  });
}

function formatCompactDate(d?: string | null) {
  if (!d) return null;

  const parsed = new Date(d);
  if (Number.isNaN(parsed.getTime())) return d;

  return parsed.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function getLeadDisplayRevenue(lead: OutreachLead) {
  return (
    cleanText(lead.nextStep) ||
    cleanText(lead.status) ||
    "Wait for a response"
  );
}

function getLeadContractValueNumber(lead: OutreachLead) {
  const raw = cleanText(lead.contractValue) || cleanText(lead.revenue);
  const normalized = raw.replace(/[^0-9.,-]+/g, "").replace(/,/g, "");
  const value = Number.parseFloat(normalized);

  return Number.isFinite(value) ? value : 0;
}

function formatMoneyValue(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "USD 0";

  return `USD ${Math.round(value).toLocaleString("en-US")}`;
}

function getCalculationLabel(mode: CalculationMode) {
  if (mode === "ownerCount") return "Owner";
  if (mode === "unassignedCount") return "Owner";
  if (mode === "latestInteraction") return "Last interaction";
  if (mode === "oldestInteraction") return "Last interaction";
  if (mode === "sumContractValue") return "Deal value";
  if (mode === "averageContractValue") return "Deal value";
  if (mode === "highestValue") return "Deal value";
  if (mode === "earliestCloseDate") return "Close date";
  if (mode === "latestCloseDate") return "Close date";

  // Legacy saved modes.
  if (mode === "count") return "Owner";
  if (mode === "averageConfidence") return "Last interaction";

  return "Deal value";
}

function formatCalculationDate(timestamp: number) {
  if (!timestamp) return "—";

  return new Date(timestamp).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  });
}

function getCalculationResult(mode: CalculationMode, leads: OutreachLead[]) {
  if (mode === "ownerCount" || mode === "count") {
    const owners = new Set(
      leads
        .map((lead) => getLeadOwnerName(lead))
        .filter((owner) => owner && owner !== "Unassigned"),
    );

    const count = owners.size;
    return `${count} ${count === 1 ? "owner" : "owners"}`;
  }

  if (mode === "unassignedCount") {
    return String(
      leads.filter(
        (lead) => getLeadOwnerName(lead) === "Unassigned",
      ).length,
    );
  }

  if (
    mode === "latestInteraction" ||
    mode === "oldestInteraction" ||
    mode === "averageConfidence"
  ) {
    const timestamps = leads
      .map(
        (lead) =>
          getUnknownDateMs(lead.lastContacted) ||
          getUnknownDateMs(lead.updatedAt) ||
          getUnknownDateMs(lead.createdAt),
      )
      .filter((timestamp) => timestamp > 0);

    if (timestamps.length === 0) return "—";

    const timestamp =
      mode === "oldestInteraction"
        ? Math.min(...timestamps)
        : Math.max(...timestamps);

    return formatCalculationDate(timestamp);
  }

  if (mode === "sumContractValue") {
    const total = leads.reduce(
      (sum, lead) => sum + getLeadContractValueNumber(lead),
      0,
    );

    return formatMoneyValue(total);
  }

  if (mode === "averageContractValue") {
    const values = leads
      .map((lead) => getLeadContractValueNumber(lead))
      .filter((value) => value > 0);

    if (values.length === 0) return formatMoneyValue(0);

    const average =
      values.reduce((sum, value) => sum + value, 0) /
      values.length;

    return formatMoneyValue(average);
  }

  if (mode === "highestValue") {
    const highest = Math.max(
      0,
      ...leads.map((lead) => getLeadContractValueNumber(lead)),
    );

    return formatMoneyValue(highest);
  }

  if (
    mode === "earliestCloseDate" ||
    mode === "latestCloseDate"
  ) {
    const timestamps = leads
      .map((lead) => getUnknownDateMs(lead.projectedCloseDate))
      .filter((timestamp) => timestamp > 0);

    if (timestamps.length === 0) return "—";

    const timestamp =
      mode === "latestCloseDate"
        ? Math.max(...timestamps)
        : Math.min(...timestamps);

    return formatCalculationDate(timestamp);
  }

  return formatMoneyValue(0);
}


function getUnknownDateMs(value: unknown) {
  if (!value) return 0;

  if (value instanceof Date) return value.getTime();

  if (
    typeof value === "object" &&
    value !== null &&
    "toDate" in value &&
    typeof (value as { toDate?: unknown }).toDate === "function"
  ) {
    const date = (value as { toDate: () => Date }).toDate();
    return Number.isNaN(date.getTime()) ? 0 : date.getTime();
  }

  if (
    typeof value === "object" &&
    value !== null &&
    "seconds" in value &&
    typeof (value as { seconds?: unknown }).seconds === "number"
  ) {
    return (value as { seconds: number }).seconds * 1000;
  }

  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? 0 : parsed.getTime();
}

function getLeadLastContactedSortValue(lead: OutreachLead) {
  return (
    getUnknownDateMs(lead.lastContacted) ||
    getUnknownDateMs(lead.updatedAt) ||
    getUnknownDateMs(lead.createdAt)
  );
}

function getLeadOwnerName(
  lead: OutreachLead,
) {
  return (
    cleanText(lead.assignedTo) ||
    cleanText(lead.contactName) ||
    "Unassigned"
  );
}

function getLeadAccountName(
  lead: OutreachLead,
) {
  return (
    cleanText(lead.company) ||
    cleanText(lead.name) ||
    "Unknown account"
  );
}

function getLeadNextInteractionMs(
  lead: OutreachLead,
) {
  return (
    getUnknownDateMs(lead.nextInteraction) ||
    getUnknownDateMs(
      lead.nextInteractionAt,
    ) ||
    getUnknownDateMs(lead.nextContactAt) ||
    getUnknownDateMs(lead.nextActionAt) ||
    getUnknownDateMs(lead.followUpAt) ||
    getUnknownDateMs(lead.followUpDate)
  );
}

function getRelativeDateWindowMs(
  filter: RelativeDateFilter,
) {
  const day = 24 * 60 * 60 * 1000;

  if (filter === "1 day ago") return day;
  if (filter === "3 days ago") {
    return day * 3;
  }
  if (filter === "1 week ago") {
    return day * 7;
  }
  if (filter === "1 month ago") {
    return day * 30;
  }
  if (filter === "3 months ago") {
    return day * 90;
  }
  if (filter === "6 months ago") {
    return day * 180;
  }
  if (filter === "1 year ago") {
    return day * 365;
  }

  return 0;
}

function matchesRelativeDateFilter(
  timestamp: number,
  filter: RelativeDateFilter,
) {
  if (filter === "All") return true;
  if (!timestamp) return false;

  const age = Date.now() - timestamp;
  const windowMs =
    getRelativeDateWindowMs(filter);

  return age >= 0 && age <= windowMs;
}


function getPriorityStyle(lead: OutreachLead): React.CSSProperties {
  const priority = cleanText(lead.priority).toLowerCase();

  if (
    priority === "high intent" ||
    priority === "high" ||
    priority === "strong buying intent"
  ) {
    return {
      backgroundColor: "#DDF7E7",
      color: "#18783A",
      border: "1px solid transparent",
    };
  }

  if (priority === "problem aware") {
    return {
      backgroundColor: "#F1E6FF",
      color: "#7B3FC3",
      border: "1px solid transparent",
    };
  }

  if (priority === "relevant") {
    return {
      backgroundColor: "#E2F2FB",
      color: "#1768AE",
      border: "1px solid transparent",
    };
  }

  if (priority === "unscored") {
    return {
      backgroundColor: "#F1F1F3",
      color: "#66686C",
      border: "1px solid transparent",
    };
  }

  if (priority === "medium") {
    return {
      backgroundColor: "#FCEBDD",
      color: "#A45A08",
      border: "1px solid transparent",
    };
  }

  if (priority === "low") {
    return {
      backgroundColor: "#F1F1F3",
      color: "#66686C",
      border: "1px solid transparent",
    };
  }

  return getTagStyle(cleanText(lead.priority) || "Priority", 0);
}

function ConfidenceDots({ value }: { value?: number | null }) {
  const confidence = Math.max(0, Math.min(5, Number(value || 0)));

  if (!confidence) return null;

  return (
    <div className="flex items-center gap-1" title={`Close confidence ${confidence}/5`}>
      {[1, 2, 3, 4, 5].map((dot) => (
        <span
          key={dot}
          className={[
            "h-1.5 w-1.5 rounded-full",
            dot <= confidence ? "bg-[#8677FF]" : "bg-[#D8D8DE]",
          ].join(" ")}
        />
      ))}
    </div>
  );
}

function getInitials(name: string) {
  return name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

function normalizeWebsiteUrl(website?: string) {
  if (!website) return "";
  if (website.startsWith("http://") || website.startsWith("https://")) {
    return website;
  }

  return `https://${website}`;
}

function getDomain(website?: string) {
  if (!website) return "";

  return website
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0];
}

function ContactLogo({ name, website }: { name: string; website?: string }) {
  const domain = getDomain(website);

  return (
    <div className="relative flex h-[18px] w-[18px] shrink-0 items-center justify-center overflow-hidden rounded-[5px] border border-[#E8E8E8] bg-white">
      {domain ? (
        <img
          src={`https://www.google.com/s2/favicons?domain=${domain}&sz=64`}
          alt=""
          className="h-[14px] w-[14px] object-contain"
          onError={(e) => {
            e.currentTarget.style.display = "none";
          }}
        />
      ) : (
        <span className="text-[9px] font-semibold text-[#777]">
          {getInitials(name)}
        </span>
      )}
    </div>
  );
}

function MiniKanban() {
  return (
    <div className="flex gap-2 overflow-hidden rounded-[8px] border border-[#EBEBEB] bg-[#FAFAFA] p-2">
      {STAGES.slice(0, 4).map((s) => (
        <div key={s.name} className="flex w-[60px] shrink-0 flex-col gap-1">
          <div className="flex items-center gap-1">
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: s.dot }}
            />
            <span className="truncate text-[8px] font-medium text-[#888]">
              {s.name}
            </span>
          </div>
          <div className="h-6 rounded-[4px] border border-dashed border-[#DDD] bg-white" />
          <div className="h-6 rounded-[4px] border border-dashed border-[#DDD] bg-white opacity-50" />
        </div>
      ))}
    </div>
  );
}

function TemplatesModal({
  onSelect,
  onScratch,
}: {
  onSelect: (t: Template) => void;
  onScratch: () => void;
}) {
  const [search, setSearch] = useState("");
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [selected, setSelected] = useState<Template>(TEMPLATES[0]);
  const [previewing, setPreviewing] = useState(false);

  const filtered = TEMPLATES.filter((t) => {
    const matchTag = !activeTag || t.tag === activeTag;
    const matchSearch =
      !search || t.name.toLowerCase().includes(search.toLowerCase());

    return matchTag && matchSearch;
  });

  if (previewing) {
    return (
      <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 backdrop-blur-[2px]">
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ type: "spring", stiffness: 400, damping: 32 }}
          className="relative flex h-[560px] w-[860px] flex-col overflow-hidden rounded-[16px] bg-white shadow-[0_24px_80px_rgba(0,0,0,0.22)]"
        >
          <div className="flex items-center border-b border-[#EBEBEB] px-5 py-3.5">
            <button
              onClick={() => setPreviewing(false)}
              className="mr-3 flex items-center gap-1 text-[12px] font-medium text-[#666] transition-colors hover:text-[#111]"
            >
              <ChevronLeft className="h-4 w-4" />
              Templates
            </button>
            <span className="text-[13px] font-semibold text-[#111]">
              {selected.name}
            </span>
            <button
              onClick={() => setPreviewing(false)}
              className="ml-auto flex h-7 w-7 items-center justify-center rounded-full text-[#999] hover:bg-[#F7F7F7]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex flex-1 overflow-hidden">
            <div className="hide-scrollbar flex-1 overflow-x-auto p-6">
              <div className="flex gap-4">
                {STAGES.map((s) => (
                  <div key={s.name} className="w-[180px] shrink-0">
                    <div className="mb-2 flex items-center gap-1.5">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: s.dot }}
                      />
                      <span className="text-[12px] font-semibold text-[#333]">
                        {s.name}
                      </span>
                      <span className="rounded-full bg-[#F0F0F0] px-1.5 text-[10px] font-medium text-[#888]">
                        0
                      </span>
                    </div>
                    <div className="space-y-2">
                      <div className="h-16 rounded-[8px] border border-[#EBEBEB] bg-[#FAFAFA]" />
                      <div className="h-16 rounded-[8px] border border-[#EBEBEB] bg-[#FAFAFA] opacity-50" />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="w-[240px] shrink-0 border-l border-[#EBEBEB] p-5">
              <p className="text-[15px] font-semibold text-[#111]">
                {selected.emoji} {selected.name}
              </p>
              <p className="mt-2 text-[12px] leading-[1.6] text-[#666]">
                {selected.description}
              </p>
              <div className="mt-5">
                <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.07em] text-[#BBB]">
                  Attributes
                </p>
                {[
                  "Stage",
                  "Source",
                  "Website",
                  "Email",
                  "Last Contacted",
                  "Assigned To",
                  "Notes",
                ].map((a) => (
                  <div key={a} className="flex items-center gap-2 py-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#CCC]" />
                    <span className="text-[12px] text-[#555]">{a}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-[#EBEBEB] px-5 py-3">
            <button
              onClick={onScratch}
              className="rounded-[8px] border border-[#E5E5E5] px-4 py-2 text-[13px] font-medium text-[#666] hover:bg-[#F7F7F7]"
            >
              Start from Scratch ↩
            </button>
            <button
              onClick={() => onSelect(selected)}
              className="rounded-[8px] bg-[#111] px-4 py-2 text-[13px] font-semibold text-white hover:bg-[#333]"
            >
              Use this template ↵
            </button>
          </div>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 backdrop-blur-[2px]">
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ type: "spring", stiffness: 400, damping: 32 }}
        className="relative flex h-[560px] w-[860px] flex-col overflow-hidden rounded-[16px] bg-white shadow-[0_24px_80px_rgba(0,0,0,0.22)]"
      >
        <div className="flex items-center justify-between border-b border-[#EBEBEB] px-5 py-3.5">
          <span className="text-[14px] font-semibold text-[#111]">
            Templates
          </span>
          <button
            onClick={onScratch}
            className="flex h-7 w-7 items-center justify-center rounded-full text-[#999] hover:bg-[#F7F7F7]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-1 overflow-hidden">
          <div className="w-[180px] shrink-0 border-r border-[#EBEBEB] p-3">
            <p className="mb-2 px-2 text-[10px] font-semibold uppercase tracking-[0.07em] text-[#BBB]">
              Use cases
            </p>
            <button
              onClick={() => setActiveTag(null)}
              className={[
                "mb-0.5 flex w-full items-center justify-between rounded-[7px] px-2.5 py-1.5 text-[13px] font-medium transition-colors",
                !activeTag
                  ? "bg-[#F7F7F7] text-[#111]"
                  : "text-[#555] hover:bg-[#F7F7F7]",
              ].join(" ")}
            >
              All
              {!activeTag && <Check className="h-3 w-3" />}
            </button>

            {USE_CASES.map((tag) => (
              <button
                key={tag}
                onClick={() => setActiveTag(activeTag === tag ? null : tag)}
                className={[
                  "mb-0.5 flex w-full items-center justify-between rounded-[7px] px-2.5 py-1.5 text-[13px] font-medium transition-colors",
                  activeTag === tag
                    ? "bg-[#F7F7F7] text-[#111]"
                    : "text-[#555] hover:bg-[#F7F7F7]",
                ].join(" ")}
              >
                {tag}
                {activeTag === tag && <Check className="h-3 w-3" />}
              </button>
            ))}
          </div>

          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="border-b border-[#EBEBEB] px-4 py-2.5">
              <div className="flex items-center gap-2 rounded-[8px] border border-[#E5E5E5] px-3 py-1.5">
                <Search className="h-4 w-4 shrink-0 text-[#CCC]" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search for templates, topics, goals..."
                  className="flex-1 bg-transparent text-[13px] text-[#111] outline-none placeholder-[#CCC]"
                />
              </div>
            </div>

            <div className="hide-scrollbar flex-1 space-y-2.5 overflow-y-auto p-4">
              {filtered.map((t) => (
                <button
                  key={t.id}
                  onClick={() => setSelected(t)}
                  className={[
                    "flex w-full gap-4 rounded-[10px] border p-3.5 text-left transition-all",
                    selected.id === t.id
                      ? "border-[#111] bg-[#FAFAFA]"
                      : "border-[#EBEBEB] hover:border-[#CCC] hover:bg-[#FAFAFA]",
                  ].join(" ")}
                >
                  <div className="w-[120px] shrink-0">
                    <MiniKanban />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[14px] font-semibold text-[#111]">
                      {t.emoji} {t.name}
                    </p>
                    <p className="mt-1 text-[12px] leading-[1.55] text-[#666]">
                      {t.description}
                    </p>
                    <span
                      className="mt-2 inline-flex h-[24px] items-center justify-center rounded-[6px] px-[8px] py-[2px] text-[12px] font-[500] leading-5"
                      style={getTagStyle(t.tag)}
                    >
                      {t.tag}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[#EBEBEB] px-5 py-3">
          <button
            onClick={onScratch}
            className="rounded-[8px] border border-[#E5E5E5] px-4 py-2 text-[13px] font-medium text-[#666] hover:bg-[#F7F7F7]"
          >
            Start from Scratch ↩
          </button>
          <button
            onClick={() => setPreviewing(true)}
            className="rounded-[8px] border border-[#E5E5E5] px-4 py-2 text-[13px] font-medium text-[#333] hover:bg-[#F7F7F7]"
          >
            Preview template
          </button>
          <button
            onClick={() => onSelect(selected)}
            className="rounded-[8px] bg-[#111] px-4 py-2 text-[13px] font-semibold text-white hover:bg-[#333]"
          >
            Use this template ↵
          </button>
        </div>
      </motion.div>
    </div>
  );
}

function AddLeadForm({
  stage,
  onSave,
  onCancel,
}: {
  stage: Stage;
  onSave: (data: Omit<OutreachLead, "id" | "createdAt">) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [company, setCompany] = useState("");
  const [website, setWebsite] = useState("");
  const [email, setEmail] = useState("");
  const [source, setSource] = useState<Source>("LinkedIn");
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    ref.current?.focus();
  }, []);

  function handleSave() {
    if (!name.trim()) return;

    onSave({
      name: name.trim(),
      company: company.trim(),
      website: website.trim(),
      email: email.trim(),
      source,
      stage,
      lastContacted: new Date().toISOString().split("T")[0],
      notes: "",
      assignedTo: "",
    });
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.15 }}
      className="rounded-[12px] border border-[#E5E5E5] bg-white p-3 shadow-[0_2px_8px_rgba(0,0,0,0.08)]"
    >
      <input
        ref={ref}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") handleSave();
          if (e.key === "Escape") onCancel();
        }}
        placeholder="Name"
        className="mb-2 w-full rounded-[7px] border border-[#E5E5E5] px-2.5 py-1.5 text-[13px] font-medium text-[#111] outline-none placeholder-[#999] focus:border-[#111]"
      />

      <input
        value={company}
        onChange={(e) => setCompany(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") handleSave();
          if (e.key === "Escape") onCancel();
        }}
        placeholder="Company"
        className="mb-2 w-full rounded-[7px] border border-[#E5E5E5] px-2.5 py-1.5 text-[13px] text-[#111] outline-none placeholder-[#999] focus:border-[#111]"
      />

      <input
        value={website}
        onChange={(e) => setWebsite(e.target.value)}
        placeholder="Website"
        className="mb-2 w-full rounded-[7px] border border-[#E5E5E5] px-2.5 py-1.5 text-[13px] text-[#111] outline-none placeholder-[#999] focus:border-[#111]"
      />

      <input
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="Email"
        className="mb-2 w-full rounded-[7px] border border-[#E5E5E5] px-2.5 py-1.5 text-[13px] text-[#111] outline-none placeholder-[#999] focus:border-[#111]"
      />

      <select
        value={source}
        onChange={(e) => setSource(e.target.value as Source)}
        className="mb-3 w-full rounded-[7px] border border-[#E5E5E5] bg-white px-2.5 py-1.5 text-[13px] text-[#111] outline-none"
      >
        {SOURCES.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>

      <div className="flex gap-2">
        <button
          onClick={handleSave}
          disabled={!name.trim()}
          className="flex-1 rounded-[7px] bg-[#111] py-1.5 text-[12px] font-semibold text-white hover:bg-[#333] disabled:opacity-40"
        >
          Add
        </button>
        <button
          onClick={onCancel}
          className="rounded-[7px] border border-[#E5E5E5] px-3 py-1.5 text-[12px] font-medium text-[#666] hover:bg-[#F7F7F7]"
        >
          Cancel
        </button>
      </div>
    </motion.div>
  );
}

function LeadCardPreview({ lead }: { lead: OutreachLead }) {
  const closeDate = formatCompactDate(lead.projectedCloseDate);
  const pointOfContact = cleanText(lead.contactName) || cleanText(lead.assignedTo);

  return (
    <div className="rounded-[10px] border border-[#DFDDF7] bg-white p-[10px] shadow-[0_20px_50px_rgba(24,25,37,0.22),0_0_0_1px_rgba(79,59,244,0.08)]">
      <div className="flex min-w-0 items-center gap-2 pr-4">
        <ContactLogo name={lead.name} website={lead.website} />
        <span className="min-w-0 truncate text-[13px] font-medium leading-5 text-[#2F2F35] underline decoration-[#D8D8D8] underline-offset-[3px]">
          {lead.company || lead.name}
        </span>
      </div>

      <div className="mt-3 space-y-2 text-[12px] font-medium text-[#4B4B55]">
        <div className="flex items-center gap-2">
          <span className="flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-full border border-[#DADADA] text-[#777]">
            <ArrowRight className="h-2.5 w-2.5" />
          </span>
          <span className="truncate">{getLeadDisplayRevenue(lead)}</span>
        </div>

        {closeDate ? (
          <div className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#666]">
            <Calendar className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
            <span className="truncate">{closeDate}</span>
          </div>
        ) : null}

        {pointOfContact ? (
          <div className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#666]">
            <UserRound className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
            <span className="truncate">{pointOfContact}</span>
          </div>
        ) : null}

        {lead.website && (
          <div className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#666]">
            <Globe2 className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
            <span className="truncate">{lead.website}</span>
          </div>
        )}

        {lead.email && (
          <div className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#666]">
            <Mail className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
            <span className="truncate">{lead.email}</span>
          </div>
        )}

        {lead.closeLostReason ? (
          <div className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#777]">
            <StickyNote className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
            <span className="truncate">{lead.closeLostReason}</span>
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span
              className="inline-flex h-[24px] items-center justify-center rounded-[6px] px-[8px] py-[2px] text-[12px] font-[500] leading-5"
              style={SOURCE_TAG_STYLES[lead.source]}
            >
              {lead.source}
            </span>

            {lead.priority ? (
              <span
                className="inline-flex h-[24px] items-center justify-center rounded-[6px] px-[8px] py-[2px] text-[12px] font-[500] leading-5"
                style={getPriorityStyle(lead)}
              >
                {lead.priority}
              </span>
            ) : null}
          </div>

          <ConfidenceDots value={lead.closeConfidence} />
        </div>
      </div>
    </div>
  );
}

function LeadCard({
  lead,
  pipelineColumns,
  onClick,
  onDelete,
  onMoveStage,
  onDragStartLead,
  onDragMoveLead,
  onDragEndLead,
  isDragging = false,
}: {
  lead: OutreachLead;
  pipelineColumns: PipelineStageColumn[];
  onClick: () => void;
  onDelete: () => void;
  onMoveStage: (stage: Stage) => void;
  onDragStartLead?: (
    lead: OutreachLead,
    rect: DOMRect,
    point: DragPoint
  ) => void;
  onDragMoveLead?: (point: DragPoint, leadId: string) => void;
  onDragEndLead?: (point?: DragPoint, leadId?: string) => void;
  isDragging?: boolean;
}) {
  const [showActions, setShowActions] = useState(false);
  const [showMove, setShowMove] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const pressRef = useRef<{
    x: number;
    y: number;
    pointerId: number;
    dragging: boolean;
  } | null>(null);
  const didDragRef = useRef(false);
  const websiteHref = normalizeWebsiteUrl(lead.website);
  const closeDate = formatCompactDate(lead.projectedCloseDate);
  const pointOfContact = cleanText(lead.contactName) || cleanText(lead.assignedTo);

  useEffect(() => {
    function h(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setShowActions(false);
        setShowMove(false);
      }
    }

    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  function shouldIgnorePointer(target: EventTarget | null) {
    const node = target as HTMLElement | null;
    return Boolean(
      node?.closest(
        "button,a,input,textarea,select,[data-no-card-drag]"
      )
    );
  }

  function resetDragClickGuard() {
    window.setTimeout(() => {
      didDragRef.current = false;
    }, 0);
  }

  return (
    <motion.div
      ref={ref}
      data-lead-card-id={lead.id}
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: isDragging ? 0.2 : 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.98 }}
      className={[
        "group relative select-none rounded-[8px] border border-[#E2E2E2] bg-white p-[8px] shadow-[0_1px_2px_rgba(0,0,0,0.035)] transition-[border-color,box-shadow,opacity] hover:border-[#D5D5D5] hover:shadow-[0_2px_6px_rgba(0,0,0,0.055)]",
        isDragging ? "cursor-grabbing" : "cursor-grab",
      ].join(" ")}
      style={{ touchAction: "none" }}
      onClick={(e) => {
        if (didDragRef.current) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }

        onClick();
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || shouldIgnorePointer(e.target)) return;

        pressRef.current = {
          x: e.clientX,
          y: e.clientY,
          pointerId: e.pointerId,
          dragging: false,
        };
        ref.current?.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const press = pressRef.current;
        if (!press) return;

        const dx = e.clientX - press.x;
        const dy = e.clientY - press.y;
        const moved = Math.hypot(dx, dy);

        if (!press.dragging && moved > 4) {
          const rect = ref.current?.getBoundingClientRect();
          if (!rect) return;

          press.dragging = true;
          didDragRef.current = true;
          setShowActions(false);
          setShowMove(false);
          onDragStartLead?.(lead, rect, { x: e.clientX, y: e.clientY });
        }

        if (press.dragging) {
          e.preventDefault();
          onDragMoveLead?.({ x: e.clientX, y: e.clientY }, lead.id);
        }
      }}
      onPointerUp={(e) => {
        const press = pressRef.current;

        if (press?.dragging) {
          e.preventDefault();
          e.stopPropagation();
          onDragEndLead?.({ x: e.clientX, y: e.clientY }, lead.id);
          resetDragClickGuard();
        }

        if (press && ref.current?.hasPointerCapture(press.pointerId)) {
          ref.current.releasePointerCapture(press.pointerId);
        }

        pressRef.current = null;
      }}
      onPointerCancel={() => {
        const press = pressRef.current;
        if (press?.dragging) {
          onDragEndLead?.(undefined, lead.id);
          resetDragClickGuard();
        }
        pressRef.current = null;
      }}
    >
      <div
        className="absolute right-2 top-2 flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={() => {
            setShowMove((p) => !p);
            setShowActions(false);
          }}
          className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#A1A1AA] hover:bg-[#F5F5F5] hover:text-[#181925]"
        >
          <ArrowRight className="h-3.5 w-3.5" />
        </button>

        <button
          onClick={() => {
            setShowActions((p) => !p);
            setShowMove(false);
          }}
          className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#A1A1AA] hover:bg-[#F5F5F5] hover:text-[#181925]"
        >
          <MoreHorizontal className="h-3.5 w-3.5" />
        </button>
      </div>

      <AnimatePresence>
        {showMove && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="absolute right-2 top-9 z-50 w-[168px] overflow-hidden rounded-[10px] border border-[#EBEBEB] bg-white shadow-[0_12px_30px_rgba(24,25,37,0.14)]"
            onClick={(e) => e.stopPropagation()}
          >
            {pipelineColumns.filter((column) => !column.stages.includes(lead.stage)).map((column) => (
              <button
                key={column.label}
                onClick={() => {
                  onMoveStage(column.defaultStage);
                  setShowMove(false);
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-[12px] font-medium text-[#3F3F46] hover:bg-[#F7F7F7]"
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: column.dot }}
                />
                {column.label}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showActions && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="absolute right-2 top-9 z-50 w-[132px] overflow-hidden rounded-[10px] border border-[#EBEBEB] bg-white shadow-[0_12px_30px_rgba(24,25,37,0.14)]"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => {
                onClick();
                setShowActions(false);
              }}
              className="flex w-full items-center gap-2 px-3 py-2 text-[12px] font-medium text-[#3F3F46] hover:bg-[#F7F7F7]"
            >
              <StickyNote className="h-3.5 w-3.5 text-[#A1A1AA]" />
              Edit
            </button>

            <button
              onClick={() => {
                onDelete();
                setShowActions(false);
              }}
              className="flex w-full items-center gap-2 px-3 py-2 text-[12px] font-medium text-red-500 hover:bg-red-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex min-w-0 items-center gap-2 pr-14">
        <ContactLogo name={lead.name} website={lead.website} />
        <button
          type="button"
          data-no-card-drag
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onClick();
          }}
          className="min-w-0 truncate text-left text-[13px] font-medium leading-5 text-[#2F2F35] underline decoration-[#D8D8D8] underline-offset-[3px] hover:text-[#4F3BF4]"
          title={`Open ${lead.company || lead.name}`}
        >
          {lead.company || lead.name}
        </button>
      </div>

      <div className="mt-3 space-y-2 text-[12px] font-medium text-[#4B4B55]">
        <div className="flex items-center gap-2">
          <span className="flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-full border border-[#DADADA] text-[#777]">
            <ArrowRight className="h-2.5 w-2.5" />
          </span>
          <span className="truncate">{getLeadDisplayRevenue(lead)}</span>
        </div>

        {closeDate ? (
          <div className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#666]">
            <Calendar className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
            <span className="truncate">{closeDate}</span>
          </div>
        ) : null}

        {pointOfContact ? (
          <div className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#666]">
            <UserRound className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
            <span className="truncate">{pointOfContact}</span>
          </div>
        ) : null}

        {lead.website && (
          <a
            href={websiteHref}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#666] hover:text-[#4F3BF4]"
          >
            <Globe2 className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
            <span className="truncate">{lead.website}</span>
          </a>
        )}

        {lead.email && (
          <a
            href={`mailto:${lead.email}`}
            onClick={(e) => e.stopPropagation()}
            className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#666] hover:text-[#4F3BF4]"
          >
            <Mail className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
            <span className="truncate">{lead.email}</span>
          </a>
        )}

        {lead.closeLostReason ? (
          <div className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#777]">
            <StickyNote className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
            <span className="truncate">{lead.closeLostReason}</span>
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span
              className="inline-flex h-[24px] items-center justify-center rounded-[6px] px-[8px] py-[2px] text-[12px] font-[500] leading-5"
              style={SOURCE_TAG_STYLES[lead.source]}
            >
              {lead.source}
            </span>

            {lead.priority ? (
              <span
                className="inline-flex h-[24px] items-center justify-center rounded-[6px] px-[8px] py-[2px] text-[12px] font-[500] leading-5"
                style={getPriorityStyle(lead)}
              >
                {lead.priority}
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-2 text-[11px] text-[#9A9AA3]">
            <ConfidenceDots value={lead.closeConfidence} />

            {!lead.closeConfidence ? (
              <span className="flex min-w-0 items-center gap-1">
                <Calendar className="h-3 w-3 shrink-0" />
                <span className="truncate">
                  {formatDate(lead.lastContacted) || lead.location || "No activity"}
                </span>
              </span>
            ) : null}
          </div>
        </div>
      </div>
    </motion.div>
  );
}

function ListSettingsMenu({
  listId,
  integrationCount,
  copied,
  duplicating,
  deleting,
  onOpenSettings,
  onOpenAttributes,
  onDuplicate,
  onCopyListId,
  onViewIntegrations,
  onAddSlackNotification,
  onDelete,
}: {
  listId: string;
  integrationCount: number;
  copied: boolean;
  duplicating: boolean;
  deleting: boolean;
  onOpenSettings: () => void;
  onOpenAttributes: () => void;
  onDuplicate: () => void;
  onCopyListId: () => void;
  onViewIntegrations: () => void;
  onAddSlackNotification: () => void;
  onDelete: () => void;
}) {
  const [integrationsOpen, setIntegrationsOpen] = useState(false);
  const actionsDisabled = !listId;

  return (
    <motion.div
      initial={{ opacity: 0, y: -6, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -6, scale: 0.98 }}
      transition={{ duration: 0.12 }}
      className="absolute right-0 top-[38px] z-[120] w-[260px] overflow-visible rounded-[12px] border border-[#E8E8E8] bg-white py-1.5 shadow-[0_14px_40px_rgba(24,25,37,0.12),0_1px_2px_rgba(24,25,37,0.06)]"
    >
      {/*
        Temporarily hidden for the MVP. Keep these options in the code so they
        can be restored when users actually ask for them.

      <button
        type="button"
        onClick={onOpenSettings}
        disabled={actionsDisabled}
        className="flex h-[34px] w-full items-center gap-2.5 px-3 text-left text-[13px] font-medium text-[#2F2F35] hover:bg-[#F7F7F7] disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Settings className="h-3.5 w-3.5 text-[#777]" />
        List settings
      </button>

      <button
        type="button"
        onClick={onOpenAttributes}
        disabled={actionsDisabled}
        className="flex h-[34px] w-full items-center gap-2.5 px-3 text-left text-[13px] font-medium text-[#2F2F35] hover:bg-[#F7F7F7] disabled:cursor-not-allowed disabled:opacity-40"
      >
        <span className="grid h-3.5 w-3.5 place-items-center text-[15px] leading-none text-[#777]">
          ⌘
        </span>
        Manage attributes
      </button>

      <button
        type="button"
        onClick={onDuplicate}
        disabled={actionsDisabled || duplicating}
        className="flex h-[34px] w-full items-center gap-2.5 px-3 text-left text-[13px] font-medium text-[#2F2F35] hover:bg-[#F7F7F7] disabled:cursor-not-allowed disabled:opacity-40"
      >
        <span className="grid h-3.5 w-3.5 place-items-center text-[15px] leading-none text-[#777]">
          ⧉
        </span>
        {duplicating ? "Duplicating…" : "Duplicate list"}
      </button>

      <button
        type="button"
        onClick={onCopyListId}
        disabled={!listId}
        className="flex h-[34px] w-full items-center gap-2.5 px-3 text-left text-[13px] font-medium text-[#2F2F35] hover:bg-[#F7F7F7] disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Copy className="h-3.5 w-3.5 text-[#777]" />
        {copied ? "Copied list ID" : "Copy list ID"}
      </button>

      <div className="my-1 h-px bg-[#EFEFEF]" />

      <div
        className="relative"
        onMouseEnter={() => setIntegrationsOpen(true)}
        onMouseLeave={() => setIntegrationsOpen(false)}
      >
        <button
          type="button"
          onClick={() => setIntegrationsOpen((open) => !open)}
          disabled={actionsDisabled}
          className="flex h-[34px] w-full items-center gap-2.5 px-3 text-left text-[13px] font-medium text-[#2F2F35] hover:bg-[#F7F7F7] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5 text-[#777]" />
          <span className="flex-1">Add integration</span>
          <ChevronRight className="h-3.5 w-3.5 text-[#999]" />
        </button>

        <AnimatePresence>
          {integrationsOpen && !actionsDisabled && (
            <motion.div
              initial={{ opacity: 0, x: 8, scale: 0.98 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 8, scale: 0.98 }}
              transition={{ duration: 0.12 }}
              className="absolute right-full top-0 z-[130] mr-1 w-[260px] overflow-hidden rounded-[12px] border border-[#E8E8E8] bg-white py-1.5 shadow-[0_14px_40px_rgba(24,25,37,0.12),0_1px_2px_rgba(24,25,37,0.06)]"
            >
              <div className="px-3 pb-1.5 pt-1 text-[12px] font-medium text-[#777]">
                Integrations
              </div>

              <button
                type="button"
                onClick={onViewIntegrations}
                className="flex h-[34px] w-full items-center gap-2.5 px-3 text-left text-[13px] font-medium text-[#2F2F35] hover:bg-[#F7F7F7]"
              >
                <span className="grid h-3.5 w-3.5 place-items-center text-[15px] leading-none text-[#777]">
                  ⚭
                </span>
                <span className="flex-1 truncate">View active integrations</span>
                <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#F1F1F1] px-1 text-[10px] font-semibold text-[#999]">
                  {integrationCount}
                </span>
              </button>

              <div className="my-1 h-px bg-[#EFEFEF]" />

              <button
                type="button"
                onClick={onAddSlackNotification}
                className="flex h-[34px] w-full items-center gap-2.5 px-3 text-left text-[13px] font-medium text-[#2F2F35] hover:bg-[#F7F7F7]"
              >
                <span className="grid h-3.5 w-3.5 place-items-center text-[13px] leading-none text-[#E01E5A]">
                 <img src={"/sclack3.jpeg"} className="h-4 w-4  mt-[-1px] object-contain" />
                </span>
                Add Slack notification
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <div className="my-1 h-px bg-[#EFEFEF]" />
      */}

      <button
        type="button"
        onClick={onDelete}
        disabled={actionsDisabled || deleting}
        className="flex h-[34px] w-full items-center gap-2.5 px-3 text-left text-[13px] font-medium text-[#D04545] hover:bg-[#FFF5F5] disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Trash2 className="h-3.5 w-3.5" />
        {deleting ? "Deleting…" : "Delete List"}
      </button>
    </motion.div>
  );
}

function ListActionModal({
  mode,
  listTitle,
  listEmoji,
  listId,
  stages,
  integrations,
  saving,
  deleting,
  onClose,
  onSaveSettings,
  onSaveSlack,
  onConfirmDelete,
}: {
  mode: ListDialogMode;
  listTitle: string;
  listEmoji: string;
  listId: string;
  stages: PipelineStageColumn[];
  integrations: ListIntegrationDoc[];
  saving: boolean;
  deleting: boolean;
  onClose: () => void;
  onSaveSettings: (values: { name: string; emoji: string }) => Promise<void> | void;
  onSaveSlack: (values: { channel: string; webhookUrl: string }) => Promise<void> | void;
  onConfirmDelete: () => Promise<void> | void;
}) {
  const [name, setName] = useState(listTitle);
  const [emoji, setEmoji] = useState(listEmoji);
  const [slackChannel, setSlackChannel] = useState("#sales");
  const [slackWebhookUrl, setSlackWebhookUrl] = useState("");

  useEffect(() => {
    setName(listTitle);
    setEmoji(listEmoji);
  }, [listTitle, listEmoji, mode]);

  const title =
    mode === "settings"
      ? "List settings"
      : mode === "attributes"
        ? "Manage attributes"
        : mode === "integrations"
          ? "Active integrations"
          : mode === "slack"
            ? "Add Slack notification"
            : "Delete list";

  return (
    <motion.div
      className="fixed inset-0 z-[220] flex items-center justify-center bg-black/[0.10] px-4 backdrop-blur-[2px]"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <motion.div
        initial={{ opacity: 0, y: 10, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 8, scale: 0.98 }}
        transition={{ duration: 0.14 }}
        className="w-full max-w-[540px] overflow-hidden rounded-[20px] border border-[#EDEDEF] bg-white shadow-[0_24px_80px_rgba(24,25,37,0.18)]"
      >
        <div className="flex min-h-[72px] items-center justify-between border-b border-[#EFEFEF] px-6 py-4">
          <div className="min-w-0">
            <h3 className="truncate text-[15px] font-semibold tracking-[-0.015em] text-[#181925]">
              {title}
            </h3>
            <p className="mt-1 truncate text-[12px] font-medium text-[#999]">
              {getSafeListActionName(listTitle)} · {listId}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[#999] hover:bg-[#F7F7F7] hover:text-[#111]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {mode === "settings" ? (
          <div className="space-y-5 px-6 py-6">
            <div>
              <label className="mb-2 block text-[12px] font-semibold text-[#777]">
                List name
              </label>
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                className="h-11 w-full rounded-[12px] border border-[#E5E5E5] bg-white px-3.5 text-[14px] font-medium text-[#111] outline-none placeholder:text-[#B4B4B4] focus:border-[#8677FF] focus:ring-2 focus:ring-[#DAD9FC]"
                placeholder="Outreach list name"
              />
            </div>

            <div>
              <label className="mb-2 block text-[12px] font-semibold text-[#777]">
                Emoji
              </label>
              <input
                value={emoji}
                onChange={(event) => setEmoji(event.target.value.slice(0, 4))}
                className="h-11 w-[88px] rounded-[12px] border border-[#E5E5E5] bg-white px-3.5 text-[18px] font-medium text-[#111] outline-none focus:border-[#8677FF] focus:ring-2 focus:ring-[#DAD9FC]"
                placeholder="📌"
              />
            </div>
          </div>
        ) : null}

        {mode === "attributes" ? (
          <div className="px-6 py-6">
            <p className="text-[13px] font-medium leading-5 text-[#777]">
              These are the pipeline stages currently used by this list. You can add more stages from the top bar with Add stage.
            </p>

            <div className="mt-4 space-y-2">
              {stages.map((stage) => (
                <div
                  key={stage.id}
                  className="flex h-9 items-center gap-2 rounded-[10px] border border-[#ECECEF] bg-white px-3 text-[13px] font-medium text-[#2F2F35]"
                >
                  <span className="flex h-[16px] w-[16px] shrink-0 items-center justify-center">
                    <PipelineStageIcon stage={stage} className="h-[13px] w-[13px]" />
                  </span>
                  <span className="min-w-0 flex-1 truncate">{stage.label}</span>
                  <span className="text-[11px] font-semibold text-[#AAA]">Stage</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {mode === "integrations" ? (
          <div className="px-6 py-6">
            {integrations.length > 0 ? (
              <div className="space-y-2">
                {integrations.map((integration) => (
                  <div
                    key={integration.id}
                    className="flex h-[46px] items-center gap-3 rounded-[12px] border border-[#ECECEF] bg-white px-3"
                  >
                    <span className="grid h-7 w-7 place-items-center rounded-[8px] bg-[#F7F7F7] text-[13px] text-[#E01E5A]">
                      {integration.provider === "slack" || integration.type === "slack_notification" ? "✣" : "⚭"}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold text-[#181925]">
                        {cleanText(integration.name) || "Integration"}
                      </span>
                      <span className="block truncate text-[12px] font-medium text-[#999]">
                        {cleanText(integration.channel) || cleanText(integration.provider) || "Active"}
                      </span>
                    </span>
                    <span className="inline-flex h-[24px] items-center justify-center rounded-[6px] bg-[#DDF7E7] px-[8px] py-[2px] text-[12px] font-[500] leading-5 text-[#18783A]">
                      Active
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-[14px] border border-dashed border-[#E0E0E4] bg-[#FAFAFA] px-4 py-8 text-center">
                <p className="text-[13px] font-semibold text-[#555]">No active integrations yet</p>
                <p className="mt-1 text-[12px] font-medium leading-5 text-[#999]">
                  Add a Slack notification to alert your team when something important happens in this list.
                </p>
              </div>
            )}
          </div>
        ) : null}

        {mode === "slack" ? (
          <div className="space-y-5 px-6 py-6">
            <div>
              <label className="mb-2 block text-[12px] font-semibold text-[#777]">
                Slack channel
              </label>
              <input
                value={slackChannel}
                onChange={(event) => setSlackChannel(event.target.value)}
                className="h-11 w-full rounded-[12px] border border-[#E5E5E5] bg-white px-3.5 text-[14px] font-medium text-[#111] outline-none placeholder:text-[#B4B4B4] focus:border-[#8677FF] focus:ring-2 focus:ring-[#DAD9FC]"
                placeholder="#sales"
              />
            </div>

            <div>
              <label className="mb-2 block text-[12px] font-semibold text-[#777]">
                Slack webhook URL
              </label>
              <input
                value={slackWebhookUrl}
                onChange={(event) => setSlackWebhookUrl(event.target.value)}
                className="h-11 w-full rounded-[12px] border border-[#E5E5E5] bg-white px-3.5 text-[14px] font-medium text-[#111] outline-none placeholder:text-[#B4B4B4] focus:border-[#8677FF] focus:ring-2 focus:ring-[#DAD9FC]"
                placeholder="https://hooks.slack.com/services/..."
              />
              <p className="mt-3 text-[12px] font-medium leading-5 text-[#999]">
                This saves the Slack notification configuration to this list. The actual notification sender can use this integration later.
              </p>
            </div>
          </div>
        ) : null}

        {mode === "delete" ? (
          <div className="px-6 py-6">
            <div className="rounded-[14px] border border-[#F2D7D7] bg-[#FFF8F8] px-4 py-3">
              <p className="text-[13px] font-semibold text-[#B42318]">
                Delete {getSafeListActionName(listTitle)}?
              </p>
              <p className="mt-1 text-[12px] font-medium leading-5 text-[#9A4A4A]">
                This hides the list from the sidebar and marks it as deleted in Firebase. Your existing lead data is not permanently destroyed.
              </p>
            </div>
          </div>
        ) : null}

        <div className="flex min-h-[68px] items-center justify-end gap-2 border-t border-[#EFEFEF] px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-[8px] px-4 text-[13px] font-semibold text-[#666] hover:bg-[#F7F7F7]"
          >
            Cancel
          </button>

          {mode === "settings" ? (
            <button
              type="button"
              disabled={!name.trim() || saving}
              onClick={() => void onSaveSettings({ name, emoji: emoji || "📌" })}
              className="h-9 rounded-[8px] bg-[#8677FF] px-5 text-[13px] font-semibold text-white hover:bg-[#5B48F5] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {saving ? "Saving…" : "Save changes"}
            </button>
          ) : null}

          {mode === "slack" ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => void onSaveSlack({ channel: slackChannel, webhookUrl: slackWebhookUrl })}
              className="h-9 rounded-[8px] bg-[#8677FF] px-5 text-[13px] font-semibold text-white hover:bg-[#5B48F5] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {saving ? "Saving…" : "Add Slack"}
            </button>
          ) : null}

          {mode === "delete" ? (
            <button
              type="button"
              disabled={deleting}
              onClick={() => void onConfirmDelete()}
              className="h-9 rounded-[8px] bg-[#D04545] px-5 text-[13px] font-semibold text-white hover:bg-[#B93D3D] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {deleting ? "Deleting…" : "Delete list"}
            </button>
          ) : null}
        </div>
      </motion.div>
    </motion.div>
  );
}



function FilterMenu({
  activeAccount,
  activeLastInteraction,
  activeNextInteraction,
  activeCreatedAt,
  activeStage,
  activeOwner,
  accountOptions,
  stageOptions,
  ownerOptions,
  activeCount,
  onSelectAccount,
  onSelectLastInteraction,
  onSelectNextInteraction,
  onSelectCreatedAt,
  onSelectStage,
  onSelectOwner,
  onClear,
}: {
  activeAccount: AccountFilter;
  activeLastInteraction: RelativeDateFilter;
  activeNextInteraction: RelativeDateFilter;
  activeCreatedAt: RelativeDateFilter;
  activeStage: StageFilter;
  activeOwner: OwnerFilter;
  accountOptions: AccountFilterOption[];
  stageOptions: string[];
  ownerOptions: string[];
  activeCount: number;
  onSelectAccount: (
    account: AccountFilter,
  ) => void;
  onSelectLastInteraction: (
    filter: RelativeDateFilter,
  ) => void;
  onSelectNextInteraction: (
    filter: RelativeDateFilter,
  ) => void;
  onSelectCreatedAt: (
    filter: RelativeDateFilter,
  ) => void;
  onSelectStage: (
    stage: StageFilter,
  ) => void;
  onSelectOwner: (
    owner: OwnerFilter,
  ) => void;
  onClear: () => void;
}) {
  type FilterCategory =
    | "account"
    | "lastInteraction"
    | "nextInteraction"
    | "createdAt"
    | "stage"
    | "owner";

  const [searchQuery, setSearchQuery] =
    useState("");
  const [accountSearch, setAccountSearch] =
    useState("");
  const [openSubmenu, setOpenSubmenu] =
    useState<FilterCategory | null>(null);

  const categories = useMemo(
    () => [
      {
        key: "account" as const,
        label: "Account",
        icon: Building2,
        active: activeAccount !== "All",
      },
      {
        key: "lastInteraction" as const,
        label: "Last interaction",
        icon: History,
        active:
          activeLastInteraction !== "All",
      },
      {
        key: "nextInteraction" as const,
        label: "Next interaction",
        icon: ArrowRight,
        active:
          activeNextInteraction !== "All",
      },
      {
        key: "createdAt" as const,
        label: "Created at",
        icon: Calendar,
        active: activeCreatedAt !== "All",
      },
      {
        key: "stage" as const,
        label: "Stage",
        icon: Circle,
        active: activeStage !== "All",
      },
      {
        key: "owner" as const,
        label: "Owner",
        icon: UserRound,
        active: activeOwner !== "All",
      },
    ],
    [
      activeAccount,
      activeCreatedAt,
      activeLastInteraction,
      activeNextInteraction,
      activeOwner,
      activeStage,
    ],
  );

  const normalizedSearch =
    searchQuery.trim().toLowerCase();

  const filteredCategories = useMemo(
    () =>
      normalizedSearch
        ? categories.filter((category) =>
            category.label
              .toLowerCase()
              .includes(normalizedSearch),
          )
        : categories,
    [categories, normalizedSearch],
  );

  useEffect(() => {
    if (
      openSubmenu &&
      !filteredCategories.some(
        (category) =>
          category.key === openSubmenu,
      )
    ) {
      setOpenSubmenu(null);
    }
  }, [filteredCategories, openSubmenu]);

  const activeCategoryIndex =
    openSubmenu === null
      ? -1
      : categories.findIndex(
          (category) =>
            category.key === openSubmenu,
        );

  const submenuTop =
    activeCategoryIndex < 0
      ? 36
      : 36 + activeCategoryIndex * 25;

  const optionButtonClassName =
    "group flex min-h-[28px] w-full items-center gap-2 rounded-[6px] px-2.5 py-1 text-left text-[12.5px] font-medium text-[#444] transition hover:bg-[#F5F5F6]";

  const renderDateOptions = (
    activeFilter: RelativeDateFilter,
    onSelect: (
      filter: RelativeDateFilter,
    ) => void,
  ) =>
    RELATIVE_DATE_FILTERS.map((option) => {
      const active =
        activeFilter === option;

      return (
        <button
          key={option}
          type="button"
          onClick={() =>
            onSelect(
              active ? "All" : option,
            )
          }
          className={[
            optionButtonClassName,
            active
              ? "bg-[#F5F5F6] text-[#222]"
              : "",
          ].join(" ")}
        >
          <span className="min-w-0 flex-1 truncate">
            {option}
          </span>
          {active ? (
            <Check className="h-3.5 w-3.5 text-[#7C6BFF]" />
          ) : null}
        </button>
      );
    });

  const renderSubmenu = () => {
    if (openSubmenu === "account") {
      const normalizedAccountSearch =
        accountSearch
          .trim()
          .toLowerCase();

      const visibleAccounts =
        accountOptions.filter((account) =>
          account.name
            .toLowerCase()
            .includes(
              normalizedAccountSearch,
            ),
        );

      return (
        <>
          <div className="border-b border-[#EFEFF2] px-2 py-1.5">
            <input
              autoFocus
              value={accountSearch}
              onChange={(event) =>
                setAccountSearch(
                  event.target.value,
                )
              }
              placeholder="Search accounts..."
              className="h-7 w-full border-0 bg-transparent px-1 text-[12px] text-[#333] outline-none placeholder:text-[#AAA]"
            />
          </div>

          <div className="max-h-[440px] overflow-y-auto p-1">
            {visibleAccounts.length ? (
              visibleAccounts.map(
                (account) => {
                  const active =
                    activeAccount ===
                    account.name;

                  return (
                    <button
                      key={account.name}
                      type="button"
                      onClick={() =>
                        onSelectAccount(
                          active
                            ? "All"
                            : account.name,
                        )
                      }
                      className={[
                        optionButtonClassName,
                        active
                          ? "bg-[#F5F5F6] text-[#222]"
                          : "",
                      ].join(" ")}
                    >
                      <ContactLogo
                        name={account.name}
                        website={
                          account.website
                        }
                      />
                      <span className="min-w-0 flex-1 truncate">
                        {account.name}
                      </span>
                      {active ? (
                        <Check className="h-3.5 w-3.5 text-[#7C6BFF]" />
                      ) : null}
                    </button>
                  );
                },
              )
            ) : (
              <div className="px-2 py-5 text-[12px] text-[#999]">
                No accounts found
              </div>
            )}
          </div>
        </>
      );
    }

    if (
      openSubmenu ===
      "lastInteraction"
    ) {
      return (
        <div className="p-1">
          {renderDateOptions(
            activeLastInteraction,
            onSelectLastInteraction,
          )}
        </div>
      );
    }

    if (
      openSubmenu ===
      "nextInteraction"
    ) {
      return (
        <div className="p-1">
          {renderDateOptions(
            activeNextInteraction,
            onSelectNextInteraction,
          )}
        </div>
      );
    }

    if (openSubmenu === "createdAt") {
      return (
        <div className="p-1">
          {renderDateOptions(
            activeCreatedAt,
            onSelectCreatedAt,
          )}
        </div>
      );
    }

    if (openSubmenu === "stage") {
      return (
        <div className="p-1">
          {stageOptions.map((stage) => {
            const active =
              activeStage === stage;

            return (
              <button
                key={stage}
                type="button"
                onClick={() =>
                  onSelectStage(
                    active
                      ? "All"
                      : stage,
                  )
                }
                className={[
                  optionButtonClassName,
                  active
                    ? "bg-[#F5F5F6] text-[#222]"
                    : "",
                ].join(" ")}
              >
                <span className="min-w-0 flex-1 truncate">
                  {stage}
                </span>
                {active ? (
                  <Check className="h-3.5 w-3.5 text-[#7C6BFF]" />
                ) : null}
              </button>
            );
          })}
        </div>
      );
    }

    if (openSubmenu === "owner") {
      return (
        <div className="max-h-[360px] overflow-y-auto p-1">
          {ownerOptions.map((owner) => {
            const active =
              activeOwner === owner;

            return (
              <button
                key={owner}
                type="button"
                onClick={() =>
                  onSelectOwner(
                    active
                      ? "All"
                      : owner,
                  )
                }
                className={[
                  optionButtonClassName,
                  active
                    ? "bg-[#F5F5F6] text-[#222]"
                    : "",
                ].join(" ")}
              >
                <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-[#F0F0F2] text-[9px] font-semibold text-[#777]">
                  {owner
                    .slice(0, 1)
                    .toUpperCase()}
                </span>
                <span className="min-w-0 flex-1 truncate">
                  {owner}
                </span>
                {active ? (
                  <Check className="h-3.5 w-3.5 text-[#7C6BFF]" />
                ) : null}
              </button>
            );
          })}
        </div>
      );
    }

    return null;
  };

  return (
    <motion.div
      initial={{
        opacity: 0,
        y: -6,
        scale: 0.98,
      }}
      animate={{
        opacity: 1,
        y: 0,
        scale: 1,
      }}
      exit={{
        opacity: 0,
        y: -6,
        scale: 0.98,
      }}
      transition={{ duration: 0.12 }}
      onMouseLeave={() =>
        setOpenSubmenu(null)
      }
      className="absolute left-0 top-[32px] z-[300] overflow-visible"
    >
      <div className="w-[196px] overflow-hidden rounded-[10px] border border-[#E5E5E8] bg-white shadow-[0_10px_28px_rgba(0,0,0,0.09),0_1px_2px_rgba(0,0,0,0.04)]">
        <div className="border-b border-[#EFEFF2] px-2 py-1.5">
          <input
            value={searchQuery}
            onChange={(event) =>
              setSearchQuery(
                event.target.value,
              )
            }
            placeholder="Search filters..."
            className="h-7 w-full border-0 bg-transparent px-1 text-[12px] text-[#333] outline-none placeholder:text-[#AAA]"
          />
        </div>

        <div className="p-1">
          {filteredCategories.length ? (
            filteredCategories.map(
              (category) => {
                const Icon =
                  category.icon;
                const active =
                  openSubmenu ===
                  category.key;

                return (
                  <button
                    key={category.key}
                    type="button"
                    onMouseEnter={() => {
                      setOpenSubmenu(
                        category.key,
                      );

                      if (
                        category.key !==
                        "account"
                      ) {
                        setAccountSearch(
                          "",
                        );
                      }
                    }}
                    onFocus={() =>
                      setOpenSubmenu(
                        category.key,
                      )
                    }
                    onClick={() =>
                      setOpenSubmenu(
                        category.key,
                      )
                    }
                    className={[
                      "flex h-[25px] w-full items-center gap-2 rounded-[6px] px-2 text-left transition",
                      active
                        ? "bg-[#F3F3F4]"
                        : "hover:bg-[#F5F5F6]",
                    ].join(" ")}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0 text-[#666]" />
                    <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-[#3F3F44]">
                      {category.label}
                    </span>
                    {category.active ? (
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#7C6BFF]" />
                    ) : null}
                    <ChevronRight className="h-3 w-3 shrink-0 text-[#A0A0A5]" />
                  </button>
                );
              },
            )
          ) : (
            <div className="px-2 py-5 text-[12px] text-[#999]">
              No filters found
            </div>
          )}
        </div>

        {activeCount > 0 ? (
          <div className="border-t border-[#EFEFF2] p-1">
            <button
              type="button"
              onClick={onClear}
              className="flex h-7 w-full items-center rounded-[6px] px-2 text-left text-[12px] font-medium text-[#666] hover:bg-[#F5F5F6] hover:text-[#333]"
            >
              Clear filters
            </button>
          </div>
        ) : null}
      </div>

      {openSubmenu ? (
        <div
          className="absolute left-[200px] w-[196px] overflow-hidden rounded-[9px] border border-[#E5E5E8] bg-white shadow-[0_10px_28px_rgba(0,0,0,0.09),0_1px_2px_rgba(0,0,0,0.04)]"
          style={{ top: submenuTop }}
        >
          {renderSubmenu()}
        </div>
      ) : null}
    </motion.div>
  );
}


function SortMenu({
  activeSort,
  onSelectSort,
  onClose,
}: {
  activeSort: SortMode;
  onSelectSort: (sort: SortMode) => void;
  onClose: () => void;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: -6, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -6, scale: 0.98 }}
      transition={{ duration: 0.12 }}
      className="absolute right-0 top-[30px] z-[140] w-[220px] overflow-hidden rounded-[12px] border border-[#E8E8E8] bg-white py-1.5 shadow-[0_14px_40px_rgba(24,25,37,0.12),0_1px_2px_rgba(24,25,37,0.06)]"
    >
      <div className="flex items-center justify-between px-3 pb-1.5 pt-1">
        <span className="text-[12px] font-semibold text-[#2F2F35]">Sort by</span>
        <button
          type="button"
          onClick={onClose}
          className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#999] hover:bg-[#F7F7F7] hover:text-[#111]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="my-1 h-px bg-[#EFEFEF]" />

      {SORT_MODES.map((mode) => {
        const active = activeSort === mode;

        return (
          <button
            key={mode}
            type="button"
            onClick={() => {
              onSelectSort(mode);
              onClose();
            }}
            className={[
              "flex h-[34px] w-full items-center gap-2.5 px-3 text-left text-[13px] font-medium text-[#2F2F35] hover:bg-[#F7F7F7]",
              active ? "bg-[#F5F3FF]" : "",
            ].join(" ")}
          >
            <span className="text-[#999]">↕</span>
            <span className="flex-1">{mode}</span>
            {active ? <Check className="h-4 w-4 text-[#8677FF]" /> : null}
          </button>
        );
      })}
    </motion.div>
  );
}


function CalculationSubmenuItem({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "flex min-h-[32px] w-full items-center justify-between rounded-[6px] px-2.5 py-1.5 text-left text-[13px] font-medium text-[#555] hover:bg-[#F2F2F2] hover:text-[#333]",
        active ? "bg-[#F2F2F2] text-[#333]" : "",
      ].join(" ")}
    >
      <span className="truncate">{label}</span>
      {active ? (
        <Check className="h-3.5 w-3.5 text-[#555]" />
      ) : null}
    </button>
  );
}

function CalculationSubmenuPanel({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="absolute left-[calc(100%+6px)] top-0 z-[95] w-[210px] rounded-[8px] border border-[#E3E3E3] bg-white p-1 shadow-[0_10px_28px_rgba(0,0,0,0.10),0_1px_2px_rgba(0,0,0,0.05)]">
      {children}
    </div>
  );
}

function CalculationCategoryRow({
  icon,
  label,
  active,
  onOpen,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  active: boolean;
  onOpen: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className="relative"
      onMouseEnter={onOpen}
    >
      <button
        type="button"
        onClick={onOpen}
        className={[
          "flex min-h-[32px] w-full items-center gap-2.5 rounded-[6px] px-2.5 py-1.5 text-left text-[13px] font-medium text-[#555] hover:bg-[#F2F2F2] hover:text-[#333]",
          active ? "bg-[#F2F2F2] text-[#333]" : "",
        ].join(" ")}
      >
        <span className="flex h-4 w-4 shrink-0 items-center justify-center text-[#666]">
          {icon}
        </span>
        <span className="min-w-0 flex-1 truncate">
          {label}
        </span>
        <ChevronRight className="ml-auto h-3 w-3 shrink-0 text-[#A0A0A0]" />
      </button>

      {active ? children : null}
    </div>
  );
}


function PipelineColumn({
  stage,
  pipelineColumns,
  leads,
  draggingLeadId,
  dragOverColumnLabel,
  calculationMode,
  onOpenAddLead,
  onDeleteLead,
  onMoveStage,
  onDragStartLead,
  onDragMoveLead,
  onDragEndLead,
  onSelectLead,
  onSelectCalculation,
}: {
  stage: PipelineStageColumn;
  pipelineColumns: PipelineStageColumn[];
  leads: OutreachLead[];
  draggingLeadId: string | null;
  dragOverColumnLabel: string | null;
  calculationMode: CalculationMode;
  onOpenAddLead: (stage: Stage) => void;
  onDeleteLead: (id: string) => void;
  onMoveStage: (id: string, stage: Stage) => void;
  onDragStartLead: (
    lead: OutreachLead,
    rect: DOMRect,
    point: DragPoint
  ) => void;
  onDragMoveLead: (point: DragPoint, leadId: string) => void;
  onDragEndLead: (point?: DragPoint, leadId?: string) => void;
  onSelectLead: (lead: OutreachLead) => void;
  onSelectCalculation: (stageId: string, mode: CalculationMode) => void;
}) {
  const [calculationMenuOpen, setCalculationMenuOpen] = useState(false);
  const [calculationSubmenu, setCalculationSubmenu] =
    useState<CalculationSubmenu>(null);
  const calculationRef = useRef<HTMLDivElement>(null);
  const calculationResult = getCalculationResult(calculationMode, leads);
  const calculationLabel = getCalculationLabel(calculationMode);
  const hasCalculation = calculationMode !== "none";
  const isDragOver = dragOverColumnLabel === stage.label;

  useEffect(() => {
    if (!calculationMenuOpen) return;

    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node | null;

      if (calculationRef.current && target && !calculationRef.current.contains(target)) {
        setCalculationMenuOpen(false);
        setCalculationSubmenu(null);
      }
    }

    document.addEventListener("pointerdown", handlePointerDown, true);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
    };
  }, [calculationMenuOpen]);

  return (
    <div
      data-pipeline-column="true"
      data-pipeline-id={stage.id}
      data-pipeline-label={stage.label}
      data-pipeline-default-stage={stage.defaultStage}
      className={[
        "relative flex h-full w-[246px] shrink-0 flex-col overflow-x-hidden px-1.5 transition-colors duration-150",
        isDragOver ? "bg-[#F7F7FF] ring-1 ring-inset ring-[#DAD7FF]" : "bg-[#FAFAFA]",
      ].join(" ")}
    >
      <div className="mb-[3px] flex h-[34px] items-center justify-between rounded-[8px] px-1.5 py-1.5 hover:bg-[#F5F5F5]">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-[16px] w-[16px] shrink-0 items-center justify-center">
            <PipelineStageIcon stage={stage} className="h-[14px] w-[14px]" />
          </span>
          <span className="truncate text-[12px] font-semibold text-[#343434]">
            {stage.label}
          </span>
          <span className="flex h-[17px] min-w-[17px] items-center justify-center rounded-[5px] bg-[#F2F2F2] px-1 text-[10px] font-semibold text-[#777]">
            {leads.length}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={() => onOpenAddLead(stage.defaultStage)}
            className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#8A8A8F] hover:bg-[#F5F5F5] hover:text-[#181925]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#B1B1B7] hover:bg-[#F5F5F5] hover:text-[#181925]">
            <GripVertical className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <button
        onClick={() => onOpenAddLead(stage.defaultStage)}
        className="mb-[7px] flex h-[32px] w-full items-center gap-2 rounded-[6px] border border-[#E2E2E2] bg-white px-3 text-left text-[12px] font-medium text-[#777] shadow-[0_1px_2px_rgba(0,0,0,0.02)] hover:border-[#D8D8D8] hover:bg-[#F8F8F8] hover:text-[#333]"
      >
        <Plus className="h-3.5 w-3.5 text-[#999]" />
        Create opportunity
      </button>

      <div className="flex flex-col gap-[7px] pb-4">
        <AnimatePresence>
          {leads.map((lead) => (
            <LeadCard
              key={lead.id}
              lead={lead}
              pipelineColumns={pipelineColumns}
              isDragging={draggingLeadId === lead.id}
              onClick={() => onSelectLead(lead)}
              onDelete={() => onDeleteLead(lead.id)}
              onMoveStage={(s) => onMoveStage(lead.id, s)}
              onDragStartLead={onDragStartLead}
              onDragMoveLead={onDragMoveLead}
              onDragEndLead={onDragEndLead}
            />
          ))}
        </AnimatePresence>
      </div>

      <div
        ref={calculationRef}
        className="sticky bottom-0 mt-auto shrink-0 bg-[#FAFAFA]"
      >
        <div className="relative">
          <AnimatePresence>
            {calculationMenuOpen ? (
              <motion.div
                initial={{ opacity: 0, y: 6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 6, scale: 0.98 }}
                transition={{ duration: 0.12 }}
                className="absolute bottom-[38px] left-1/2 z-[90] w-[240px] -translate-x-1/2 overflow-visible rounded-[8px] border border-[#E3E3E3] bg-white p-1 shadow-[0_10px_28px_rgba(0,0,0,0.10),0_1px_2px_rgba(0,0,0,0.05)]"
                onMouseLeave={() =>
                  setCalculationSubmenu(null)
                }
              >
                <CalculationCategoryRow
                  icon={<UserRound className="h-4 w-4" />}
                  label="Owner"
                  active={calculationSubmenu === "owner"}
                  onOpen={() => setCalculationSubmenu("owner")}
                >
                  <CalculationSubmenuPanel>
                    <CalculationSubmenuItem
                      label="Count unique owners"
                      active={
                        calculationMode === "ownerCount" ||
                        calculationMode === "count"
                      }
                      onClick={() => {
                        onSelectCalculation(
                          stage.id,
                          "ownerCount",
                        );
                        setCalculationMenuOpen(false);
                        setCalculationSubmenu(null);
                      }}
                    />
                    <CalculationSubmenuItem
                      label="Unassigned"
                      active={
                        calculationMode ===
                        "unassignedCount"
                      }
                      onClick={() => {
                        onSelectCalculation(
                          stage.id,
                          "unassignedCount",
                        );
                        setCalculationMenuOpen(false);
                        setCalculationSubmenu(null);
                      }}
                    />
                  </CalculationSubmenuPanel>
                </CalculationCategoryRow>

                <CalculationCategoryRow
                  icon={<History className="h-4 w-4" />}
                  label="Last interaction"
                  active={
                    calculationSubmenu ===
                    "lastInteraction"
                  }
                  onOpen={() =>
                    setCalculationSubmenu(
                      "lastInteraction",
                    )
                  }
                >
                  <CalculationSubmenuPanel>
                    <CalculationSubmenuItem
                      label="Most recent"
                      active={
                        calculationMode ===
                          "latestInteraction" ||
                        calculationMode ===
                          "averageConfidence"
                      }
                      onClick={() => {
                        onSelectCalculation(
                          stage.id,
                          "latestInteraction",
                        );
                        setCalculationMenuOpen(false);
                        setCalculationSubmenu(null);
                      }}
                    />
                    <CalculationSubmenuItem
                      label="Oldest"
                      active={
                        calculationMode ===
                        "oldestInteraction"
                      }
                      onClick={() => {
                        onSelectCalculation(
                          stage.id,
                          "oldestInteraction",
                        );
                        setCalculationMenuOpen(false);
                        setCalculationSubmenu(null);
                      }}
                    />
                  </CalculationSubmenuPanel>
                </CalculationCategoryRow>

                <CalculationCategoryRow
                  icon={<DollarSign className="h-4 w-4" />}
                  label="Deal value"
                  active={
                    calculationSubmenu === "dealValue"
                  }
                  onOpen={() =>
                    setCalculationSubmenu("dealValue")
                  }
                >
                  <CalculationSubmenuPanel>
                    <CalculationSubmenuItem
                      label="Sum"
                      active={
                        calculationMode ===
                        "sumContractValue"
                      }
                      onClick={() => {
                        onSelectCalculation(
                          stage.id,
                          "sumContractValue",
                        );
                        setCalculationMenuOpen(false);
                        setCalculationSubmenu(null);
                      }}
                    />
                    <CalculationSubmenuItem
                      label="Average"
                      active={
                        calculationMode ===
                        "averageContractValue"
                      }
                      onClick={() => {
                        onSelectCalculation(
                          stage.id,
                          "averageContractValue",
                        );
                        setCalculationMenuOpen(false);
                        setCalculationSubmenu(null);
                      }}
                    />
                    <CalculationSubmenuItem
                      label="Highest"
                      active={
                        calculationMode ===
                        "highestValue"
                      }
                      onClick={() => {
                        onSelectCalculation(
                          stage.id,
                          "highestValue",
                        );
                        setCalculationMenuOpen(false);
                        setCalculationSubmenu(null);
                      }}
                    />
                  </CalculationSubmenuPanel>
                </CalculationCategoryRow>

                <CalculationCategoryRow
                  icon={
                    <CalendarCheck2 className="h-4 w-4" />
                  }
                  label="Close date"
                  active={
                    calculationSubmenu === "closeDate"
                  }
                  onOpen={() =>
                    setCalculationSubmenu("closeDate")
                  }
                >
                  <CalculationSubmenuPanel>
                    <CalculationSubmenuItem
                      label="Earliest"
                      active={
                        calculationMode ===
                        "earliestCloseDate"
                      }
                      onClick={() => {
                        onSelectCalculation(
                          stage.id,
                          "earliestCloseDate",
                        );
                        setCalculationMenuOpen(false);
                        setCalculationSubmenu(null);
                      }}
                    />
                    <CalculationSubmenuItem
                      label="Latest"
                      active={
                        calculationMode ===
                        "latestCloseDate"
                      }
                      onClick={() => {
                        onSelectCalculation(
                          stage.id,
                          "latestCloseDate",
                        );
                        setCalculationMenuOpen(false);
                        setCalculationSubmenu(null);
                      }}
                    />
                  </CalculationSubmenuPanel>
                </CalculationCategoryRow>

                <div className="-mx-1 my-1 h-px bg-[#E7E7E7]" />

                <button
                  type="button"
                  onClick={() => {
                    onSelectCalculation(stage.id, "none");
                    setCalculationMenuOpen(false);
                    setCalculationSubmenu(null);
                  }}
                  className="flex min-h-[32px] w-full items-center rounded-[6px] px-2.5 py-1.5 text-left text-[13px] font-medium text-[#555] hover:bg-[#F2F2F2] hover:text-[#333]"
                >
                  Clear
                </button>
              </motion.div>
            ) : null}
          </AnimatePresence>

          <button
            type="button"
            onClick={() => {
              setCalculationMenuOpen((open) => {
                const nextOpen = !open;

                if (!nextOpen) {
                  setCalculationSubmenu(null);
                }

                return nextOpen;
              });
            }}
            className={[
              "flex h-[36px] w-full items-center justify-center rounded-[6px] px-2 text-[12px] font-medium transition-colors hover:bg-[#F2F2F2] hover:text-[#343434]",
              calculationMenuOpen
                ? "bg-[#F2F2F2] text-[#555]"
                : "text-[#8A8A8A]",
            ].join(" ")}
            title={
              hasCalculation
                ? `${calculationLabel}: ${calculationResult}`
                : "Add summary"
            }
          >
            <span className="truncate">
              {hasCalculation
                ? `${calculationLabel} · ${calculationResult}`
                : "+ Add summary"}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

function PipelineColumnShimmer({
  stage,
  cardCount = 3,
}: {
  stage: PipelineStageColumn;
  cardCount?: number;
}) {
  return (
    <div className="flex h-full w-[246px] shrink-0 flex-col bg-[#FAFAFA] px-1.5">
      <div className="mb-[3px] flex h-[34px] items-center justify-between rounded-[8px] px-1.5 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-[16px] w-[16px] shrink-0 items-center justify-center opacity-70">
            <PipelineStageIcon stage={stage} className="h-[13px] w-[13px]" />
          </span>
          <span className="truncate text-[13px] font-semibold text-[#2F2F35]">
            {stage.label}
          </span>
          <span className="flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-[#F2F2F2] px-1 text-[10px] font-semibold text-[#8A8A8F]">
            0
          </span>
        </div>

        <div className="flex items-center gap-1">
          <span className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#D5D5DA]">
            <Plus className="h-3.5 w-3.5" />
          </span>
          <span className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#D5D5DA]">
            <GripVertical className="h-3.5 w-3.5" />
          </span>
        </div>
      </div>

      <div className="mb-[7px] flex h-[32px] items-center gap-2 rounded-[6px] border border-[#ECECEC] bg-white px-3 text-[12px] font-medium text-[#B8B8BE]">
        <Plus className="h-3.5 w-3.5 text-[#C9C9CF]" />
        Create opportunity
      </div>

      <div className="flex flex-col gap-2 pb-4">
        {Array.from({ length: cardCount }).map((_, index) => (
          <div
            key={`${stage.id}-shimmer-${index}`}
            className="rounded-[10px] border border-[#E9E9E9] bg-white p-[10px] shadow-[0_1px_2px_rgba(24,25,37,0.04)]"
          >
            <div className="flex items-center gap-2">
              <div className="h-[18px] w-[18px] shrink-0 animate-pulse rounded-[5px] bg-[#EFEFF2]" />
              <div className="h-3.5 w-[96px] animate-pulse rounded-full bg-[#EFEFF2]" />
            </div>

            <div className="mt-3 space-y-2">
              <div className="h-3 w-[92px] animate-pulse rounded-full bg-[#F1F1F3]" />
              <div className="h-3 w-[118px] animate-pulse rounded-full bg-[#F1F1F3]" />
              <div className="h-3 w-[84px] animate-pulse rounded-full bg-[#F1F1F3]" />
              <div className="h-3 w-[132px] animate-pulse rounded-full bg-[#F1F1F3]" />

              <div className="flex items-center justify-between pt-1">
                <div className="flex gap-1.5">
                  <div className="h-[20px] w-[45px] animate-pulse rounded-[5px] bg-[#EFEFF2]" />
                  <div className="h-[20px] w-[52px] animate-pulse rounded-[5px] bg-[#EFEFF2]" />
                </div>
                <div className="flex gap-1">
                  {[1, 2, 3, 4, 5].map((dot) => (
                    <span
                      key={dot}
                      className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#E4E4E8]"
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="sticky bottom-0 mt-auto flex h-[36px] shrink-0 items-center justify-center bg-[#FAFAFA] px-2 text-[12px] font-medium text-[#C0C0C6]">
        <span>+ Add summary</span>
      </div>
    </div>
  );
}


function escapeCsvCell(value: unknown) {
  const text = value === null || value === undefined ? "" : String(value);
  return `"${text.replaceAll('"', '""')}"`;
}

function downloadCsvFile(fileName: string, rows: unknown[][]) {
  const csv = rows
    .map((row) => row.map((value) => escapeCsvCell(value)).join(","))
    .join("\r\n");
  const blob = new Blob(["\uFEFF", csv], {
    type: "text/csv;charset=utf-8",
  });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");

  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1_000);
}

function detectCsvDelimiter(value: string) {
  const firstNonEmptyLine =
    value
      .replace(/^\uFEFF/, "")
      .split(/\r?\n/)
      .find((line) => line.trim()) || "";
  const candidates = [",", ";", "\t"] as const;
  let selected: (typeof candidates)[number] = ",";
  let highestCount = -1;

  for (const candidate of candidates) {
    let count = 0;
    let insideQuotes = false;

    for (let index = 0; index < firstNonEmptyLine.length; index += 1) {
      const character = firstNonEmptyLine[index];

      if (character === '"') {
        if (insideQuotes && firstNonEmptyLine[index + 1] === '"') {
          index += 1;
        } else {
          insideQuotes = !insideQuotes;
        }
      } else if (!insideQuotes && character === candidate) {
        count += 1;
      }
    }

    if (count > highestCount) {
      highestCount = count;
      selected = candidate;
    }
  }

  return selected;
}

function parseCsv(value: string) {
  const input = value.replace(/^\uFEFF/, "");
  const delimiter = detectCsvDelimiter(input);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let insideQuotes = false;

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];

    if (character === '"') {
      if (insideQuotes && input[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        insideQuotes = !insideQuotes;
      }
      continue;
    }

    if (!insideQuotes && character === delimiter) {
      row.push(field.trim());
      field = "";
      continue;
    }

    if (!insideQuotes && (character === "\n" || character === "\r")) {
      if (character === "\r" && input[index + 1] === "\n") index += 1;
      row.push(field.trim());
      field = "";

      if (row.some((cell) => cell.trim())) rows.push(row);
      row = [];
      continue;
    }

    field += character;
  }

  row.push(field.trim());
  if (row.some((cell) => cell.trim())) rows.push(row);

  return rows;
}

function normalizeCsvHeader(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/^\uFEFF/, "")
    .replace(/[^a-z0-9]+/g, "");
}

function readCsvField(
  row: string[],
  headerIndexes: ReadonlyMap<string, number>,
  aliases: string[],
) {
  for (const alias of aliases) {
    const index = headerIndexes.get(normalizeCsvHeader(alias));
    if (index !== undefined) return row[index]?.trim() || "";
  }

  return "";
}

function formatCsvDate(value: unknown) {
  const timestamp = getUnknownDateMs(value);
  return timestamp ? new Date(timestamp).toISOString() : "";
}

function getImportSource(value: string): Source {
  const normalized = value.trim().toLowerCase();
  const source = ([
    "Reddit",
    "LinkedIn",
    "Email",
    "Referral",
    "Website",
    "Other",
  ] as Source[]).find((candidate) => candidate.toLowerCase() === normalized);

  return source || "Reddit";
}

function makeCsvFileName(value: string, suffix: string) {
  const safeName = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return `${safeName || "bantico-list"}-${suffix}.csv`;
}

const SETUP_KEY = "bantico:outreach:setup";

export default function DetailPage() {
  const router = useRouter();
  const {
    shellRef: pipelineShellRef,
    leftInset: pipelineSidebarInset,
  } = usePipelineSidebarOverlap();
  const [urlSearch, setUrlSearch] = useState("");

  useEffect(() => {
    const syncUrlSearch = () => {
      const nextSearch = window.location.search;

      setUrlSearch((currentSearch) =>
        currentSearch === nextSearch ? currentSearch : nextSearch,
      );
    };

    syncUrlSearch();
    window.addEventListener("popstate", syncUrlSearch);

    return () => {
      window.removeEventListener("popstate", syncUrlSearch);
    };
  }, []);

  // App Router can change only the query string while preserving this client
  // component. Keep the URL-backed pipeline selection synchronized.
  useEffect(() => {
    const nextSearch = window.location.search;

    setUrlSearch((currentSearch) =>
      currentSearch === nextSearch ? currentSearch : nextSearch,
    );
  });

  const urlSearchParams = useMemo(
    () => new URLSearchParams(urlSearch),
    [urlSearch],
  );

  const [currentUser, setCurrentUser] =
    useState<User | null>(auth.currentUser);
  const [workspaceContext, setWorkspaceContext] =
    useState<BanticoWorkspaceContext | null>(null);
  const [workspaceLoadError, setWorkspaceLoadError] = useState("");
  const [availablePipelines, setAvailablePipelines] =
    useState<OutreachListDoc[]>([]);
  const [pipelinesLoaded, setPipelinesLoaded] = useState(false);

  useEffect(() => {
    return onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
      setWorkspaceContext(null);
      setWorkspaceLoadError("");

      if (!user) {
        return;
      }

      void resolvePipelineWorkspaceContext(user)
        .then((context) => {
          setWorkspaceContext(context);
          setWorkspaceLoadError("");
        })
        .catch((error) => {
          console.error(
            "Pipeline Organisation / WorkSpace could not be resolved:",
            error,
          );
          trackPipelineClientError(error, "workspace_resolve_failed", {
            userId: user.uid,
          });
          setWorkspaceContext(null);
          setWorkspaceLoadError(
            error instanceof Error
              ? error.message
              : "Your Bantico Organisation / WorkSpace could not be found.",
          );
        });
    });
  }, []);

  const ownerUidForReads = cleanText(currentUser?.uid);
  const organisationId =
    cleanText(workspaceContext?.organisationId);
  const workspaceId =
    cleanText(workspaceContext?.workspaceId);

  const requestedPipelineId = cleanText(
    urlSearchParams.get("pipelineId") ||
      urlSearchParams.get("trackedSearchId") ||
      urlSearchParams.get("outreachListId") ||
      urlSearchParams.get("listId"),
  );

  // `/pipeline` is the built-in Opportunities pipeline. Tracked-search
  // pipelines are selected only when their ID is present in the URL.
  const selectedOutreachListId =
    requestedPipelineId || DEFAULT_PIPELINE_ID;

  const requestedPipelineCollection =
    cleanText(
      urlSearchParams.get("pipelineCollection"),
    ).toLowerCase();

  // Legacy stage-subcollection pipelines are still supported when a route
  // explicitly names the singular `Pipeline` collection. Normal pipelines
  // now live in the canonical workspace `pipelines` collection.
  const isWorkspacePipeline = Boolean(
    workspaceContext &&
      requestedPipelineId &&
      selectedOutreachListId !== DEFAULT_PIPELINE_ID &&
      requestedPipelineCollection === "pipeline",
  );

  // Kept as UI/backward-compat metadata only. It is no longer a Firestore
  // path segment.
  const projectId = "pipelines";

  const [leads, setLeads] = useState<OutreachLead[]>([]);
  const [outreachList, setOutreachList] =
    useState<OutreachListDoc>(DEFAULT_OUTREACH_LIST);
  const [workspacePipelineStages, setWorkspacePipelineStages] =
    useState<WorkspacePipelineStageDoc[]>(DEFAULT_WORKSPACE_STAGES);
  const [workspacePipelineStagesLoaded, setWorkspacePipelineStagesLoaded] =
    useState(false);
  const [outreachListLoaded, setOutreachListLoaded] = useState(false);
  const [outreachListExists, setOutreachListExists] = useState(false);
  const [leadsLoaded, setLeadsLoaded] = useState(false);
  const [relationshipOptions, setRelationshipOptions] =
    useState<OpportunityRelationshipOption[]>([]);
  const [relationshipsLoaded, setRelationshipsLoaded] = useState(false);
  const [addLeadStage, setAddLeadStage] = useState<Stage | null>(null);
  const [showTemplates, setShowTemplates] = useState(false);
  const [activeDrag, setActiveDrag] = useState<ActiveLeadDrag | null>(null);
  const [dragOverColumn, setDragOverColumn] =
    useState<PipelineStageColumn | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [accountFilter, setAccountFilter] =
    useState<AccountFilter>("All");
  const [
    lastInteractionFilter,
    setLastInteractionFilter,
  ] = useState<RelativeDateFilter>("All");
  const [
    nextInteractionFilter,
    setNextInteractionFilter,
  ] = useState<RelativeDateFilter>("All");
  const [createdAtFilter, setCreatedAtFilter] =
    useState<RelativeDateFilter>("All");
  const [stageFilter, setStageFilter] =
    useState<StageFilter>("All");
  const [ownerFilter, setOwnerFilter] =
    useState<OwnerFilter>("All");
  const [sortMode, setSortMode] = useState<SortMode>("Last contacted");
  const [filterMenuOpen, setFilterMenuOpen] = useState<"toolbar" | null>(
    null,
  );
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [stageComposerOpen, setStageComposerOpen] = useState(false);
  const [newStageName, setNewStageName] = useState("");
  const [creatingStage, setCreatingStage] = useState(false);
  const [listSettingsOpen, setListSettingsOpen] = useState(false);
  const [listDialogMode, setListDialogMode] = useState<ListDialogMode | null>(null);
  const [integrations, setIntegrations] = useState<ListIntegrationDoc[]>([]);
  const [copiedListId, setCopiedListId] = useState(false);
  const [duplicatingList, setDuplicatingList] = useState(false);
  const [deletingList, setDeletingList] = useState(false);
  const [savingListSettings, setSavingListSettings] = useState(false);
  const [savingSlackIntegration, setSavingSlackIntegration] = useState(false);
  const [importExportOpen, setImportExportOpen] = useState(false);
  const [importingList, setImportingList] = useState(false);

  const listSettingsRef = useRef<HTMLDivElement>(null);
  const importExportRef = useRef<HTMLDivElement>(null);
  const importFileInputRef = useRef<HTMLInputElement>(null);
  const stageComposerRef = useRef<HTMLDivElement>(null);
  const toolbarFilterRef = useRef<HTMLDivElement>(null);
  const sortMenuRef = useRef<HTMLDivElement>(null);
  const enrichedRelationshipAvatarsRef = useRef<Record<string, string>>({});
  const relationshipProfileRequestRef = useRef(0);
  const pipelineBoardScrollRef = useRef<HTMLDivElement>(null);
  const lastTrackedPipelineViewRef = useRef("");

  useEffect(() => {
    if (!ownerUidForReads) return;

    identifyMixpanelUser(ownerUidForReads);

    const handleWindowError = (event: ErrorEvent) => {
      trackPipelineClientError(event.error || event.message, "window_error", {
        userId: ownerUidForReads,
        organisationId,
        workspaceId,
        pipelineId: selectedOutreachListId,
        filename: event.filename || undefined,
        lineNumber: event.lineno || undefined,
        columnNumber: event.colno || undefined,
      });
    };

    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      trackPipelineClientError(
        event.reason,
        "unhandled_promise_rejection",
        {
          userId: ownerUidForReads,
          organisationId,
          workspaceId,
          pipelineId: selectedOutreachListId,
        },
      );
    };

    window.addEventListener("error", handleWindowError);
    window.addEventListener("unhandledrejection", handleUnhandledRejection);

    return () => {
      window.removeEventListener("error", handleWindowError);
      window.removeEventListener("unhandledrejection", handleUnhandledRejection);
    };
  }, [
    organisationId,
    ownerUidForReads,
    selectedOutreachListId,
    workspaceId,
  ]);

  useEffect(() => {
    enrichedRelationshipAvatarsRef.current = {};
    relationshipProfileRequestRef.current += 1;
    setRelationshipOptions([]);
    setRelationshipsLoaded(false);

    if (!ownerUidForReads || !workspaceContext) {
      setRelationshipsLoaded(Boolean(!currentUser));
      return;
    }

    const workspaceRef =
      getPipelineWorkspaceRef(workspaceContext);

    let cancelled = false;
    let chatsReady = false;
    let savedRelationshipsReady = false;
    let opportunityFeedReady = false;
    let chatRelationships: OpportunityRelationshipOption[] = [];
    let savedRelationships: OpportunityRelationshipOption[] = [];
    let opportunityFeedRelationships: OpportunityRelationshipOption[] = [];
    let opportunityResultUnsubscribers: Array<() => void> = [];
    const opportunityResultBuckets = new Map<
      string,
      OpportunityRelationshipOption[]
    >();

    const publishRelationships = () => {
      if (cancelled) return;

      const mergedRelationships = mergeRelationshipOptions(
        opportunityFeedRelationships,
        chatRelationships,
        savedRelationships,
      ).map((relationship) => {
        const enrichedAvatar =
          enrichedRelationshipAvatarsRef.current[
            relationship.redditUsername.toLowerCase()
          ];

        return enrichedAvatar
          ? { ...relationship, avatarUrl: enrichedAvatar }
          : relationship;
      });

      setRelationshipOptions(mergedRelationships);

      if (
        chatsReady &&
        savedRelationshipsReady &&
        opportunityFeedReady
      ) {
        setRelationshipsLoaded(true);
      }
    };

    const chatsRef = collection(
      workspaceRef,
      "redditChats",
    );
    const savedRelationshipsRef = collection(
      workspaceRef,
      "relationships",
    );
    const trackedSearchesRef = collection(
      workspaceRef,
      "trackedSearches",
    );

    const unsubscribeChats = onSnapshot(
      chatsRef,
      (snapshot) => {
        chatRelationships = snapshot.docs
          .map((relationshipDocument) =>
            mapRelationshipOption(
              relationshipDocument.id,
              relationshipDocument.data() as Record<string, unknown>,
              "reddit_chat",
            ),
          )
          .filter(
            (
              relationship,
            ): relationship is OpportunityRelationshipOption =>
              Boolean(relationship),
          );
        chatsReady = true;
        publishRelationships();
      },
      () => {
        chatRelationships = [];
        chatsReady = true;
        publishRelationships();
      },
    );

    const unsubscribeSavedRelationships = onSnapshot(
      savedRelationshipsRef,
      (snapshot) => {
        savedRelationships = snapshot.docs
          .map((relationshipDocument) =>
            mapRelationshipOption(
              relationshipDocument.id,
              relationshipDocument.data() as Record<string, unknown>,
              "relationship",
            ),
          )
          .filter(
            (
              relationship,
            ): relationship is OpportunityRelationshipOption =>
              Boolean(relationship),
          );
        savedRelationshipsReady = true;
        publishRelationships();
      },
      () => {
        savedRelationships = [];
        savedRelationshipsReady = true;
        publishRelationships();
      },
    );

    const unsubscribeTrackedSearches = onSnapshot(
      trackedSearchesRef,
      (snapshot) => {
        opportunityResultUnsubscribers.forEach((unsubscribe) => unsubscribe());
        opportunityResultUnsubscribers = [];
        opportunityResultBuckets.clear();
        opportunityFeedRelationships = [];
        opportunityFeedReady = false;

        const visibleTrackedSearches = snapshot.docs
          .map((trackedSearchDocument) =>
            mapOpportunityFeedListDocument(
              trackedSearchDocument.id,
              trackedSearchDocument.data() as Record<string, unknown>,
            ),
          )
          .filter((trackedSearch) => {
            const status = trackedSearch.status.toLowerCase();

            // Match the Opportunity Feed itself: a list can still contain and
            // display saved results even when live tracking is paused. Manual
            // pipeline creation must therefore include every visible list, not
            // only documents whose isActive flag is true.
            return status !== "deleted" && status !== "archived";
          });

        if (visibleTrackedSearches.length === 0) {
          opportunityFeedReady = true;
          publishRelationships();
          return;
        }

        const loadedTrackedSearches = new Set<string>();

        const publishOpportunityFeedRelationships = () => {
          opportunityFeedRelationships = Array.from(
            opportunityResultBuckets.values(),
          ).flat();
          opportunityFeedReady =
            loadedTrackedSearches.size >= visibleTrackedSearches.length;
          publishRelationships();
        };

        opportunityResultUnsubscribers = visibleTrackedSearches.map(
          (trackedSearch) =>
            onSnapshot(
              collection(
                workspaceRef,
                "trackedSearches",
                trackedSearch.id,
                "results",
              ),
              (resultsSnapshot) => {
                opportunityResultBuckets.set(
                  trackedSearch.id,
                  resultsSnapshot.docs
                    .map((resultDocument) =>
                      mapOpportunityFeedResultOption(
                        resultDocument.id,
                        resultDocument.data() as Record<string, unknown>,
                        trackedSearch,
                      ),
                    )
                    .filter(
                      (
                        relationship,
                      ): relationship is OpportunityRelationshipOption =>
                        Boolean(relationship),
                    ),
                );
                loadedTrackedSearches.add(trackedSearch.id);
                publishOpportunityFeedRelationships();
              },
              (error) => {
                console.error(
                  `Relationship picker could not load Opportunity Feed list ${trackedSearch.name}`,
                  error,
                );
                opportunityResultBuckets.set(trackedSearch.id, []);
                loadedTrackedSearches.add(trackedSearch.id);
                publishOpportunityFeedRelationships();
              },
            ),
        );
      },
      (error) => {
        console.error(
          "Relationship picker could not load Opportunity Feed lists",
          error,
        );
        opportunityResultUnsubscribers.forEach((unsubscribe) => unsubscribe());
        opportunityResultUnsubscribers = [];
        opportunityResultBuckets.clear();
        opportunityFeedRelationships = [];
        opportunityFeedReady = true;
        publishRelationships();
      },
    );

    return () => {
      cancelled = true;
      unsubscribeChats();
      unsubscribeSavedRelationships();
      unsubscribeTrackedSearches();
      opportunityResultUnsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [
    currentUser,
    ownerUidForReads,
    workspaceContext,
  ]);

  const relationshipUsernamesKey = useMemo(
    () =>
      Array.from(
        new Set(
          relationshipOptions
            .map((relationship) =>
              normalizeRelationshipUsername(relationship.redditUsername),
            )
            .filter(Boolean)
            .map((username) => username.toLowerCase()),
        ),
      )
        .sort()
        .join("|"),
    [relationshipOptions],
  );

  useEffect(() => {
    if (!ownerUidForReads || !relationshipUsernamesKey) return;

    const requestId = relationshipProfileRequestRef.current + 1;
    relationshipProfileRequestRef.current = requestId;
    let cancelled = false;

    const usernames = relationshipUsernamesKey
      .split("|")
      .map((username) => username.trim())
      .filter(Boolean);

    const loadRedditProfileImages = async () => {
      try {
        const functions = getFunctions(auth.app, "europe-west1");
        const enrichRedditProfiles = httpsCallable<
          { usernames: string[] },
          EnrichRedditProfilesResponse
        >(functions, "enrichRedditProfiles", { timeout: 60_000 });

        for (const usernameBatch of splitIntoBatches(
          usernames,
          REDDIT_PROFILE_BATCH_SIZE,
        )) {
          if (cancelled || relationshipProfileRequestRef.current !== requestId) {
            return;
          }

          const result = await enrichRedditProfiles({
            usernames: usernameBatch,
          });

          if (cancelled || relationshipProfileRequestRef.current !== requestId) {
            return;
          }

          const profileImages = new Map<string, string>();

          for (const profile of result.data.profiles || []) {
            const username = normalizeRelationshipUsername(profile.username);
            const avatarUrl = getEnrichedProfileAvatar(profile);

            if (!username || !avatarUrl) continue;

            profileImages.set(username.toLowerCase(), avatarUrl);
            enrichedRelationshipAvatarsRef.current[username.toLowerCase()] =
              avatarUrl;
          }

          if (profileImages.size === 0) continue;

          setRelationshipOptions((currentRelationships) =>
            currentRelationships.map((relationship) => {
              const avatarUrl = profileImages.get(
                relationship.redditUsername.toLowerCase(),
              );

              return avatarUrl
                ? { ...relationship, avatarUrl }
                : relationship;
            }),
          );
        }
      } catch (error) {
        if (!cancelled) {
          console.error(
            "Reddit relationship profile images could not be loaded",
            error,
          );
        }
      }
    };

    void loadRedditProfileImages();

    return () => {
      cancelled = true;
    };
  }, [ownerUidForReads, relationshipUsernamesKey]);

  useEffect(() => {
    // Pipelines are created automatically from tracked Opportunity Feed lists.
    // Never show demo/template data automatically.
    setShowTemplates(false);
  }, [selectedOutreachListId]);


  useEffect(() => {
    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node | null;

      if (
        listSettingsRef.current &&
        target &&
        !listSettingsRef.current.contains(target)
      ) {
        setListSettingsOpen(false);
      }

      if (
        stageComposerRef.current &&
        target &&
        !stageComposerRef.current.contains(target)
      ) {
        setStageComposerOpen(false);
        setNewStageName("");
      }

      if (
        importExportRef.current &&
        target &&
        !importExportRef.current.contains(target)
      ) {
        setImportExportOpen(false);
      }

      const clickedToolbarFilter =
        toolbarFilterRef.current &&
        target &&
        toolbarFilterRef.current.contains(target);

      const clickedSortMenu =
        sortMenuRef.current && target && sortMenuRef.current.contains(target);

      if (!clickedToolbarFilter) {
        setFilterMenuOpen(null);
      }

      if (!clickedSortMenu) {
        setSortMenuOpen(false);
      }
    }

    document.addEventListener("pointerdown", handlePointerDown, true);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
    };
  }, []);

  useEffect(() => {
    setPipelinesLoaded(false);
    setAvailablePipelines([]);

    if (!ownerUidForReads || !workspaceContext) {
      setPipelinesLoaded(Boolean(!currentUser));
      return;
    }

    const pipelinesRef = getOutreachListCollectionRef(
      workspaceContext,
    );

    const unsubscribe = onSnapshot(
      pipelinesRef,
      (snapshot) => {
        const pipelines = snapshot.docs
          .map((pipelineDocument) => ({
            id: pipelineDocument.id,
            ...(pipelineDocument.data() as Omit<OutreachListDoc, "id">),
          }))
          .filter(
            (pipeline) =>
              pipeline.active !== false &&
              !pipeline.archived &&
              !pipeline.deleted,
          )
          .sort((first, second) =>
            getOutreachListTitle(first, first.id).localeCompare(
              getOutreachListTitle(second, second.id),
            ),
          );

        setAvailablePipelines(pipelines);
        setPipelinesLoaded(true);
      },
      () => {
        setAvailablePipelines([]);
        setPipelinesLoaded(true);
      },
    );

    return () => unsubscribe();
  }, [
    currentUser,
    ownerUidForReads,
    workspaceContext,
  ]);

  useEffect(() => {
    if (!ownerUidForReads || !workspaceContext) return;

    void ensurePipelineDocument(
      workspaceContext,
      ownerUidForReads,
      DEFAULT_PIPELINE_ID,
    ).catch((error) => {
      console.error("Default Opportunities pipeline could not be created", error);
    });
  }, [
    ownerUidForReads,
    workspaceContext,
  ]);


  useEffect(() => {
    if (!ownerUidForReads || !workspaceContext) return;

    const workspaceRef =
      getPipelineWorkspaceRef(workspaceContext);

    let cancelled = false;
    let syncTimer: number | null = null;
    let resultUnsubscribers: Array<() => void> = [];
    let chatsReady = false;
    let relationshipsReady = false;
    let opportunityFeedLists: OpportunityFeedListDoc[] = [];
    let chatRecords: FirestoreRecord[] = [];
    let relationshipRecords: FirestoreRecord[] = [];
    const resultBuckets = new Map<string, FirestoreRecord[]>();

    const scheduleSync = () => {
      if (cancelled) return;
      if (syncTimer !== null) window.clearTimeout(syncTimer);

      syncTimer = window.setTimeout(() => {
        syncTimer = null;
        void syncContactedPeople();
      }, 0);
    };

    const syncContactedPeople = async () => {
      if (
        cancelled ||
        !chatsReady ||
        !relationshipsReady ||
        opportunityFeedLists.length === 0
      ) {
        return;
      }

      const listByIdentifier = new Map<string, OpportunityFeedListDoc>();
      opportunityFeedLists.forEach((list) => {
        listByIdentifier.set(list.id, list);
        listByIdentifier.set(list.searchId, list);
      });

      const relationshipsByIdentity = new Map<string, FirestoreRecord>();
      relationshipRecords.forEach((record) => {
        getIdentityKeys(record.data).forEach((key) => {
          relationshipsByIdentity.set(key, record);
        });
      });

      const matchesByIdentity = new Map<string, OpportunityFeedResultMatch[]>();
      opportunityFeedLists.forEach((list) => {
        const results = resultBuckets.get(list.id) || [];

        results.forEach((result) => {
          const match: OpportunityFeedResultMatch = {
            list,
            resultId: result.id,
            data: result.data,
          };

          getIdentityKeys(result.data).forEach((key) => {
            const existing = matchesByIdentity.get(key) || [];
            existing.push(match);
            matchesByIdentity.set(key, existing);
          });
        });
      });

      const jobs: Array<Promise<void>> = [];
      const queuedPeople = new Set<string>();

      const queueRecord = (
        record: FirestoreRecord,
        isConversation: boolean,
      ) => {
        const identityKeys = getIdentityKeys(record.data);
        if (identityKeys.length === 0) return;

        const relationship = identityKeys
          .map((key) => relationshipsByIdentity.get(key))
          .find(Boolean);
        const sourceData = {
          ...(relationship?.data || {}),
          ...record.data,
        };
        const directListIdentifiers = [
          ...getOpportunityFeedSourceIdentifiers(record.data),
          ...getOpportunityFeedSourceIdentifiers(relationship?.data || {}),
        ];
        const directMatches = directListIdentifiers
          .map((identifier) => listByIdentifier.get(identifier))
          .filter((list): list is OpportunityFeedListDoc => Boolean(list))
          .map<OpportunityFeedResultMatch>((list) => ({
            list,
            resultId:
              cleanText(sourceData.sourceOpportunityId) ||
              cleanText(sourceData.opportunityResultId),
            data: {},
          }));
        const resultMatches = identityKeys.flatMap(
          (key) => matchesByIdentity.get(key) || [],
        );
        const matches = Array.from(
          new Map(
            [...directMatches, ...resultMatches].map((match) => [
              match.list.id,
              match,
            ]),
          ).values(),
        );
        const identity = getRedditRecordIdentity(sourceData);

        matches.forEach((match) => {
          const queueKey = `${match.list.id}:${identity.personKey}`;
          if (!identity.personKey || queuedPeople.has(queueKey)) return;
          queuedPeople.add(queueKey);

          jobs.push(
            syncOpportunityFeedPersonToPipeline({
              workspaceContext,
              ownerUidForReads,
              match,
              sourceData,
              relationshipDocumentId:
                relationship?.id || cleanText(sourceData.relationshipId) || null,
              conversationDocumentId: isConversation ? record.id : null,
            }),
          );
        });
      };

      chatRecords.forEach((record) => queueRecord(record, true));
      relationshipRecords
        .filter((record) => hasContactActivity(record.data))
        .forEach((record) => queueRecord(record, false));

      const results = await Promise.allSettled(jobs);
      const failures = results.filter((result) => result.status === "rejected");

      if (!cancelled && failures.length > 0) {
        console.error(
          `${failures.length} Opportunity Feed contact(s) could not be synced to pipelines`,
          failures,
        );
      }
    };

    const unsubscribeTrackedSearches = onSnapshot(
      collection(workspaceRef, "trackedSearches"),
      (snapshot) => {
        resultUnsubscribers.forEach((unsubscribe) => unsubscribe());
        resultUnsubscribers = [];
        resultBuckets.clear();

        opportunityFeedLists = snapshot.docs
          .map((trackedSearchDocument) =>
            mapOpportunityFeedListDocument(
              trackedSearchDocument.id,
              trackedSearchDocument.data() as Record<string, unknown>,
            ),
          )
          .filter((trackedSearch) => {
            const status = trackedSearch.status.toLowerCase();

            // Match the Opportunity Feed itself: a list can still contain and
            // display saved results even when live tracking is paused. Manual
            // pipeline creation must therefore include every visible list, not
            // only documents whose isActive flag is true.
            return status !== "deleted" && status !== "archived";
          });

        void Promise.allSettled(
          opportunityFeedLists.map((trackedSearch) =>
            ensurePipelineDocument(
              workspaceContext,
              ownerUidForReads,
              trackedSearch.id,
              trackedSearch,
            ),
          ),
        );

        resultUnsubscribers = opportunityFeedLists.map((trackedSearch) =>
          onSnapshot(
            collection(
              workspaceRef,
              "trackedSearches",
              trackedSearch.id,
              "results",
            ),
            (resultsSnapshot) => {
              resultBuckets.set(
                trackedSearch.id,
                resultsSnapshot.docs.map((resultDocument) => ({
                  id: resultDocument.id,
                  data: resultDocument.data() as Record<string, unknown>,
                })),
              );
              scheduleSync();
            },
            (error) => {
              console.error(
                `Opportunity Feed results could not be loaded for ${trackedSearch.name}`,
                error,
              );
              resultBuckets.set(trackedSearch.id, []);
              scheduleSync();
            },
          ),
        );

        scheduleSync();
      },
      (error) => {
        console.error(
          "Opportunity Feed lists could not be synced to pipelines",
          error,
        );
        opportunityFeedLists = [];
        resultBuckets.clear();
        scheduleSync();
      },
    );

    const unsubscribeChats = onSnapshot(
      collection(workspaceRef, "redditChats"),
      (snapshot) => {
        chatRecords = snapshot.docs.map((chatDocument) => ({
          id: chatDocument.id,
          data: chatDocument.data() as Record<string, unknown>,
        }));
        chatsReady = true;
        scheduleSync();
      },
      (error) => {
        console.error("Reddit chats could not be synced to pipelines", error);
        chatRecords = [];
        chatsReady = true;
        scheduleSync();
      },
    );

    const unsubscribeRelationships = onSnapshot(
      collection(workspaceRef, "relationships"),
      (snapshot) => {
        relationshipRecords = snapshot.docs.map((relationshipDocument) => ({
          id: relationshipDocument.id,
          data: relationshipDocument.data() as Record<string, unknown>,
        }));
        relationshipsReady = true;
        scheduleSync();
      },
      (error) => {
        console.error(
          "Relationships could not be synced to Opportunity Feed pipelines",
          error,
        );
        relationshipRecords = [];
        relationshipsReady = true;
        scheduleSync();
      },
    );

    return () => {
      cancelled = true;
      if (syncTimer !== null) window.clearTimeout(syncTimer);
      resultUnsubscribers.forEach((unsubscribe) => unsubscribe());
      unsubscribeTrackedSearches();
      unsubscribeChats();
      unsubscribeRelationships();
    };
  }, [
    ownerUidForReads,
    workspaceContext,
  ]);

  useEffect(() => {
    setWorkspacePipelineStages(DEFAULT_WORKSPACE_STAGES);
    setWorkspacePipelineStagesLoaded(false);

    if (!ownerUidForReads || !workspaceContext) {
      setWorkspacePipelineStagesLoaded(Boolean(!currentUser));
      return;
    }

    const stagesRef = getPipelineStagesSettingsRef(workspaceContext);

    const unsubscribe = onSnapshot(
      stagesRef,
      (snapshot) => {
        if (!snapshot.exists()) {
          setWorkspacePipelineStages(DEFAULT_WORKSPACE_STAGES);
          setWorkspacePipelineStagesLoaded(true);

          void setDoc(
            stagesRef,
            {
              type: "pipeline_stages",
              organisationId: workspaceContext.organisationId,
              workspaceId: workspaceContext.workspaceId,
              stages: serializeWorkspacePipelineStages(DEFAULT_WORKSPACE_STAGES),
              stageCount: DEFAULT_WORKSPACE_STAGES.length,
              updatedAt: serverTimestamp(),
              updatedByUid: ownerUidForReads,
            },
            { merge: true },
          ).catch((error) => {
            trackPipelineClientError(error, "pipeline_stages_seed_failed", {
              userId: ownerUidForReads,
              organisationId: workspaceContext.organisationId,
              workspaceId: workspaceContext.workspaceId,
              pipelineId: selectedOutreachListId,
            });
          });

          return;
        }

        const data = snapshot.data() as Record<string, unknown>;
        const savedStages = normalizeWorkspacePipelineStages(data.stages);
        const nextStages =
          savedStages.length > 0 ? savedStages : DEFAULT_WORKSPACE_STAGES;

        setWorkspacePipelineStages(nextStages);
        setWorkspacePipelineStagesLoaded(true);

      },
      (error) => {
        console.error("Pipeline stages could not be loaded from Settings:", error);
        setWorkspacePipelineStages(DEFAULT_WORKSPACE_STAGES);
        setWorkspacePipelineStagesLoaded(true);
        trackPipelineClientError(error, "pipeline_stages_settings_load_failed", {
          userId: ownerUidForReads,
          organisationId: workspaceContext.organisationId,
          workspaceId: workspaceContext.workspaceId,
          pipelineId: selectedOutreachListId,
        });
      },
    );

    return () => unsubscribe();
  }, [
    currentUser,
    ownerUidForReads,
    selectedOutreachListId,
    workspaceContext,
  ]);

  useEffect(() => {
    setOutreachListLoaded(false);
    setOutreachListExists(false);

    if (!ownerUidForReads || !workspaceContext || !selectedOutreachListId) {
      setOutreachList({
        ...DEFAULT_OUTREACH_LIST,
        id: DEFAULT_PIPELINE_ID,
        name: "Opportunities",
      });
      setOutreachListLoaded(pipelinesLoaded);
      return;
    }

    const listRef = isWorkspacePipeline
      ? getPipelineWorkspaceChildDocRef(
          workspaceContext,
          "Pipeline",
          selectedOutreachListId,
        )
      : getOutreachListDocRef(
          workspaceContext,
          selectedOutreachListId,
        );

    const unsubscribe = onSnapshot(
      listRef,
      (snap) => {
        setOutreachListLoaded(true);

        if (!snap.exists()) {
          setOutreachListExists(false);
          setOutreachList({
            ...DEFAULT_OUTREACH_LIST,
            id: selectedOutreachListId,
            name:
              selectedOutreachListId === DEFAULT_PIPELINE_ID
                ? "Opportunities"
                : "Pipeline",
          });
          return;
        }

        setOutreachListExists(true);
        setOutreachList({
          id: snap.id,
          ...(snap.data() as Omit<OutreachListDoc, "id">),
        });
      },
      () => {
        setOutreachListLoaded(true);
        setOutreachListExists(false);
        setOutreachList({
          ...DEFAULT_OUTREACH_LIST,
          id: selectedOutreachListId,
          name:
            selectedOutreachListId === DEFAULT_PIPELINE_ID
              ? "Opportunities"
              : "Pipeline",
        });
      },
    );

    return () => unsubscribe();
  }, [
    isWorkspacePipeline,
    ownerUidForReads,
    pipelinesLoaded,
    projectId,
    selectedOutreachListId,
    workspaceContext,
    workspaceId,
  ]);

  useEffect(() => {
    setIntegrations([]);

    if (
      !ownerUidForReads ||
      !workspaceContext ||
      !selectedOutreachListId
    ) {
      return;
    }

    const integrationsRef = getListIntegrationsCollectionRef(
      workspaceContext,
      selectedOutreachListId,
    );

    const unsubscribe = onSnapshot(
      integrationsRef,
      (snapshot) => {
        setIntegrations(
          snapshot.docs
            .map((integrationDoc) => ({
              id: integrationDoc.id,
              ...(integrationDoc.data() as Omit<ListIntegrationDoc, "id">),
            }))
            .filter((integration) => integration.active !== false && !integration.deleted),
        );
      },
      () => {
        setIntegrations([]);
      },
    );

    return () => unsubscribe();
  }, [
    ownerUidForReads,
    selectedOutreachListId,
    workspaceContext,
  ]);

  const pipelineColumns = useMemo(() => {
    if (!workspacePipelineStagesLoaded) return [];

    return buildPipelineColumnsFromWorkspaceStages(
      workspacePipelineStages.length > 0
        ? workspacePipelineStages
        : DEFAULT_WORKSPACE_STAGES,
    );
  }, [workspacePipelineStages, workspacePipelineStagesLoaded]);

  const pipelineBoardKey = useMemo(
    () =>
      `${selectedOutreachListId}:${pipelineColumns
        .map((stage) => `${stage.id}:${stage.icon}:${stage.dot}`)
        .join("|")}`,
    [pipelineColumns, selectedOutreachListId],
  );

  useLayoutEffect(() => {
    if (!workspacePipelineStagesLoaded) return;

    const board = pipelineBoardScrollRef.current;
    if (!board) return;

    board.scrollLeft = 0;
    board.scrollTop = 0;

    const frame = window.requestAnimationFrame(() => {
      if (!pipelineBoardScrollRef.current) return;
      pipelineBoardScrollRef.current.scrollLeft = 0;
      pipelineBoardScrollRef.current.scrollTop = 0;
    });

    return () => window.cancelAnimationFrame(frame);
  }, [pipelineBoardKey, workspacePipelineStagesLoaded]);

  const columnCalculations = useMemo<Record<string, CalculationMode>>(() => {
    return outreachList.columnCalculations || {};
  }, [outreachList.columnCalculations]);

  const outreachListTitle = getOutreachListTitle(
    outreachList,
    selectedOutreachListId,
  );

  const outreachListEmoji = cleanText(outreachList?.emoji) || "📌";

  useEffect(() => {
    setLeadsLoaded(false);
    setLeads([]);

    if (
      !ownerUidForReads ||
      !workspaceContext ||
      !selectedOutreachListId
    ) {
      setLeadsLoaded(Boolean(!currentUser));
      return;
    }

    const workspaceRef =
      getPipelineWorkspaceRef(workspaceContext);

    if (isWorkspacePipeline) {
      if (!workspaceId || pipelineColumns.length === 0) {
        setLeadsLoaded(true);
        return;
      }

      let cancelled = false;
      const stageBuckets = new Map<string, OutreachLead[]>();
      const readyStageIds = new Set<string>();

      const publishStagePeople = () => {
        if (cancelled) return;

        const peopleByDocumentPath = new Map<string, OutreachLead>();

        pipelineColumns.forEach((column) => {
          for (const lead of stageBuckets.get(column.id) || []) {
            peopleByDocumentPath.set(`${column.id}/${lead.id}`, lead);
          }
        });

        const nextLeads = Array.from(peopleByDocumentPath.values()).sort(
          (first, second) =>
            getLeadLastContactedSortValue(second) -
            getLeadLastContactedSortValue(first),
        );

        setLeads(nextLeads);
        setLeadsLoaded(readyStageIds.size >= pipelineColumns.length);
      };

      const unsubscribers = pipelineColumns.map((column) => {
        const stagePeopleRef = collection(
          workspaceRef,
          "Pipeline",
          selectedOutreachListId,
          "Stages",
          column.id,
          "People",
        );

        return onSnapshot(
          stagePeopleRef,
          (snapshot) => {
            stageBuckets.set(
              column.id,
              snapshot.docs.map((personDocument) =>
                mapPipelinePersonDocument(
                  personDocument.id,
                  personDocument.data() as Record<string, unknown>,
                  column,
                ),
              ),
            );
            readyStageIds.add(column.id);
            publishStagePeople();
          },
          (loadError) => {
            console.error("Could not fetch people from pipeline stage", {
              path:
                `Organisation/${workspaceContext.organisationId}` +
                `/WorkSpace/${workspaceContext.workspaceId}` +
                `/Pipeline/${selectedOutreachListId}` +
                `/Stages/${column.id}/People`,
              error: loadError,
            });
            stageBuckets.set(column.id, []);
            readyStageIds.add(column.id);
            publishStagePeople();
          },
        );
      });

      return () => {
        cancelled = true;
        unsubscribers.forEach((unsubscribe) => unsubscribe());
      };
    }

    const leadCollectionRef = getLeadCollectionRef(
      workspaceContext,
      selectedOutreachListId,
    );

    const unsubscribe = onSnapshot(
      leadCollectionRef,
      (snapshot) => {
        const validStageNames = new Set(
          pipelineColumns.flatMap((column) => column.stages),
        );
        const firstPipelineStage =
          pipelineColumns[0]?.defaultStage ||
          pipelineColumns[0]?.label ||
          "New";

        const nextLeads = snapshot.docs
          .map((personDocument) => {
            const lead = mapPipelinePersonDocument(
              personDocument.id,
              personDocument.data() as Record<string, unknown>,
            );

            return validStageNames.has(lead.stage)
              ? lead
              : { ...lead, stage: firstPipelineStage };
          })
          .sort(
            (first, second) =>
              getLeadLastContactedSortValue(second) -
              getLeadLastContactedSortValue(first),
          );

        setLeads(nextLeads);
        setLeadsLoaded(true);
      },
      (loadError) => {
        console.error("Could not fetch pipeline people", loadError);
        setLeads([]);
        setLeadsLoaded(true);
      },
    );

    return () => unsubscribe();
  }, [
    isWorkspacePipeline,
    ownerUidForReads,
    pipelineColumns,
    projectId,
    selectedOutreachListId,
    workspaceContext,
    workspaceId,
  ]);

  function markSetupDone() {
    if (typeof window !== "undefined") {
      localStorage.setItem(SETUP_KEY, "1");
    }

    setShowTemplates(false);
  }

  const handleAddLead = useCallback(
    async (
      _stage: Stage,
      data: Omit<OutreachLead, "id" | "createdAt">,
      trackingMethod:
        | "manual"
        | "csv_import" =
        "manual",
    ) => {
      if (
        !ownerUidForReads ||
        !workspaceContext ||
        !selectedOutreachListId
      ) {
        throw new Error("You must be signed in before creating an opportunity.");
      }

      // Capture the resolved context once. This keeps TypeScript narrowed
      // throughout the async callback and prevents ts(18047).
      const resolvedWorkspaceContext = workspaceContext;
      const workspaceRef =
        getPipelineWorkspaceRef(resolvedWorkspaceContext);

      const redditUsername = cleanText(data.redditUsername).replace(/^u\//i, "");

      if (!redditUsername) {
        throw new Error("Choose a relationship from All Relationships.");
      }

      const personKey =
        cleanText(data.personKey) ||
        `reddit:${redditUsername.toLowerCase()}`;
      const opportunityName = cleanText(data.name);

      if (isWorkspacePipeline) {
        if (!workspaceId) {
          throw new Error("The workspace could not be resolved.");
        }

        const requestedStage = cleanText(data.stage) || cleanText(_stage);
        const selectedColumn =
          pipelineColumns.find(
            (column) =>
              column.id === cleanText(data.stageId) ||
              column.label === requestedStage ||
              column.defaultStage === requestedStage ||
              column.stages.includes(requestedStage),
          ) || pipelineColumns[0];

        if (!selectedColumn) {
          throw new Error("The selected pipeline stage could not be resolved.");
        }

        const stagePeopleRef = collection(
          workspaceRef,
          "Pipeline",
          selectedOutreachListId,
          "Stages",
          selectedColumn.id,
          "People",
        );
        const leadDocRef = doc(stagePeopleRef);

        await setDoc(
          leadDocRef,
          removeUndefinedFields({
            ...data,
            id: leadDocRef.id,
            opportunityId: leadDocRef.id,
            name: redditUsername,
            displayName: `u/${redditUsername}`,
            company: `u/${redditUsername}`,
            contactName: `u/${redditUsername}`,
            opportunityName,
            redditUsername,
            personKey,
            relationshipId: cleanText(data.relationshipId) || null,
            conversationId: cleanText(data.conversationId) || null,
            profileUrl:
              cleanText(data.profileUrl) ||
              `https://www.reddit.com/user/${encodeURIComponent(redditUsername)}`,
            pipelineId: selectedOutreachListId,
            organisationId: resolvedWorkspaceContext.organisationId,
            workspaceId: resolvedWorkspaceContext.workspaceId,
            ownerUid: ownerUidForReads,
            ownerUidForReads,
            source: "Reddit",
            stage: selectedColumn.defaultStage,
            stageId: selectedColumn.id,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );

        if (
          trackingMethod ===
          "manual"
        ) {
          identifyMixpanelUser(
            ownerUidForReads,
          );

          trackMixpanel(
            "Pipeline Lead Added",
            {
              source:
                "pipeline",
              pipelineType:
                getMixpanelPipelineType(
                  selectedOutreachListId,
                  isWorkspacePipeline,
                ),
              leadSource:
                "Reddit",
              stageCategory:
                getMixpanelStageCategory(
                  selectedColumn.defaultStage,
                ),
              hasRelationship:
                Boolean(
                  cleanText(
                    data.relationshipId,
                  ),
                ),
              hasConversation:
                Boolean(
                  cleanText(
                    data.conversationId,
                  ),
                ),
              method:
                "manual",
            },
          );
        }

        return;
      }

      await ensurePipelineDocument(
        resolvedWorkspaceContext,
        ownerUidForReads,
        selectedOutreachListId,
      );

      const pipelinePersonId = encodeURIComponent(personKey);
      const leadDocRef = getLeadDocRef(
        resolvedWorkspaceContext,
        selectedOutreachListId,
        pipelinePersonId,
      );

      await setDoc(
        leadDocRef,
        removeUndefinedFields({
          ...data,
          name: redditUsername,
          displayName: `u/${redditUsername}`,
          company: `u/${redditUsername}`,
          contactName: `u/${redditUsername}`,
          opportunityName,
          redditUsername,
          personKey,
          relationshipId: cleanText(data.relationshipId) || null,
          conversationId: cleanText(data.conversationId) || null,
          profileUrl:
            cleanText(data.profileUrl) ||
            `https://www.reddit.com/user/${encodeURIComponent(redditUsername)}`,
          pipelineId: selectedOutreachListId,
          trackedSearchId: selectedOutreachListId,
          ownerUid: ownerUidForReads,
          organisationId: resolvedWorkspaceContext.organisationId,
          workspaceId: resolvedWorkspaceContext.workspaceId,
          source: data.source || "Reddit",
          stage: normalizePipelineStage(data.stage),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
        { merge: true },
      );

      if (
        trackingMethod ===
        "manual"
      ) {
        identifyMixpanelUser(
          ownerUidForReads,
        );

        trackMixpanel(
          "Pipeline Lead Added",
          {
            source:
              "pipeline",
            pipelineType:
              getMixpanelPipelineType(
                selectedOutreachListId,
                isWorkspacePipeline,
              ),
            leadSource:
              data.source ||
              "Reddit",
            stageCategory:
              getMixpanelStageCategory(
                data.stage,
              ),
            hasRelationship:
              Boolean(
                cleanText(
                  data.relationshipId,
                ),
              ),
            hasConversation:
              Boolean(
                cleanText(
                  data.conversationId,
                ),
              ),
            method:
              "manual",
          },
        );
      }
    },
    [
      isWorkspacePipeline,
      ownerUidForReads,
      pipelineColumns,
      projectId,
      selectedOutreachListId,
      workspaceContext,
      workspaceId,
    ],
  );

  const openAddLeadModal = useCallback(
    (stage?: Stage) => {
      setAddLeadStage(stage || pipelineColumns[0]?.defaultStage || null);
    },
    [pipelineColumns],
  );

  const handleUpdateLead = useCallback(
    async (
      id: string,
      data: Partial<OutreachLead>,
      trackingMethod:
        | "stage_menu"
        | "csv_import"
        | "update" =
        "update",
    ) => {
      if (
        !ownerUidForReads ||
        !workspaceContext ||
        !selectedOutreachListId
      ) {
        return;
      }

      const workspaceRef =
        getPipelineWorkspaceRef(workspaceContext);
      const currentLead =
        leads.find(
          (lead) =>
            lead.id === id,
        );

      if (isWorkspacePipeline) {
        if (!workspaceId) return;
        if (!currentLead) return;

        const sourceColumn =
          pipelineColumns.find(
            (column) =>
              column.id === currentLead.stageId ||
              column.stages.includes(currentLead.stage),
          ) || pipelineColumns[0];
        const requestedStage = cleanText(data.stage) || currentLead.stage;
        const targetColumn =
          pipelineColumns.find(
            (column) =>
              column.id === cleanText(data.stageId) ||
              column.label === requestedStage ||
              column.defaultStage === requestedStage ||
              column.stages.includes(requestedStage),
          ) || sourceColumn;

        if (!sourceColumn || !targetColumn) return;

        const sourceRef = doc(
          workspaceRef,
          "Pipeline",
          selectedOutreachListId,
          "Stages",
          sourceColumn.id,
          "People",
          id,
        );

        if (targetColumn.id !== sourceColumn.id) {
          const sourceSnapshot = await getDoc(sourceRef);
          const sourceData = sourceSnapshot.exists()
            ? (sourceSnapshot.data() as Record<string, unknown>)
            : (currentLead as unknown as Record<string, unknown>);
          const targetRef = doc(
            workspaceRef,
            "Pipeline",
            selectedOutreachListId,
            "Stages",
            targetColumn.id,
            "People",
            id,
          );
          const batch = writeBatch(db);
          batch.set(
            targetRef,
            removeUndefinedFields({
              ...sourceData,
              ...data,
              id,
              stage: targetColumn.defaultStage,
              stageId: targetColumn.id,
              updatedAt: serverTimestamp(),
            }),
            { merge: true },
          );
          batch.delete(sourceRef);
          await batch.commit();
        } else {
          await updateDoc(
            sourceRef,
            removeUndefinedFields({
              ...data,
              stage: targetColumn.defaultStage,
              stageId: targetColumn.id,
              updatedAt: serverTimestamp(),
            }),
          );
        }

        if (
          trackingMethod !==
            "csv_import" &&
          currentLead.stage !==
            targetColumn.defaultStage
        ) {
          identifyMixpanelUser(
            ownerUidForReads,
          );

          trackMixpanel(
            "Pipeline Stage Changed",
            {
              source:
                "pipeline",
              pipelineType:
                getMixpanelPipelineType(
                  selectedOutreachListId,
                  isWorkspacePipeline,
                ),
              fromStageCategory:
                getMixpanelStageCategory(
                  currentLead.stage,
                ),
              toStageCategory:
                getMixpanelStageCategory(
                  targetColumn.defaultStage,
                ),
              method:
                trackingMethod ===
                "stage_menu"
                  ? "menu"
                  : "update",
            },
          );
        }

        return;
      }

      const leadDocRef = getLeadDocRef(
        workspaceContext,
        selectedOutreachListId,
        id,
      );

      await updateDoc(leadDocRef, data);

      if (
        trackingMethod !==
          "csv_import" &&
        currentLead &&
        data.stage &&
        currentLead.stage !==
          data.stage
      ) {
        identifyMixpanelUser(
          ownerUidForReads,
        );

        trackMixpanel(
          "Pipeline Stage Changed",
          {
            source:
              "pipeline",
            pipelineType:
              getMixpanelPipelineType(
                selectedOutreachListId,
                isWorkspacePipeline,
              ),
            fromStageCategory:
              getMixpanelStageCategory(
                currentLead.stage,
              ),
            toStageCategory:
              getMixpanelStageCategory(
                data.stage,
              ),
            method:
              trackingMethod ===
              "stage_menu"
                ? "menu"
                : "update",
          },
        );
      }
    },
    [
      isWorkspacePipeline,
      leads,
      ownerUidForReads,
      pipelineColumns,
      projectId,
      selectedOutreachListId,
      workspaceContext,
      workspaceId,
    ],
  );

  const handleDeleteLead = useCallback(
    async (id: string) => {
      if (
        !ownerUidForReads ||
        !workspaceContext ||
        !selectedOutreachListId
      ) {
        return;
      }

      const workspaceRef =
        getPipelineWorkspaceRef(workspaceContext);
      const currentLead =
        leads.find(
          (lead) =>
            lead.id === id,
        );

      if (isWorkspacePipeline) {
        if (!workspaceId) return;
        const sourceColumn =
          pipelineColumns.find(
            (column) =>
              column.id === currentLead?.stageId ||
              column.stages.includes(currentLead?.stage || ""),
          ) || pipelineColumns[0];
        if (!sourceColumn) return;

        await deleteDoc(
          doc(
            workspaceRef,
            "Pipeline",
            selectedOutreachListId,
            "Stages",
            sourceColumn.id,
            "People",
            id,
          ),
        );

        identifyMixpanelUser(
          ownerUidForReads,
        );

        trackMixpanel(
          "Pipeline Lead Deleted",
          {
            source:
              "pipeline",
            pipelineType:
              getMixpanelPipelineType(
                selectedOutreachListId,
                isWorkspacePipeline,
              ),
            stageCategory:
              getMixpanelStageCategory(
                currentLead?.stage,
              ),
            leadSource:
              currentLead?.source ||
              "Reddit",
          },
        );

        return;
      }

      const leadDocRef = getLeadDocRef(
        workspaceContext,
        selectedOutreachListId,
        id,
      );

      await deleteDoc(leadDocRef);

      identifyMixpanelUser(
        ownerUidForReads,
      );

      trackMixpanel(
        "Pipeline Lead Deleted",
        {
          source:
            "pipeline",
          pipelineType:
            getMixpanelPipelineType(
              selectedOutreachListId,
              isWorkspacePipeline,
            ),
          stageCategory:
            getMixpanelStageCategory(
              currentLead?.stage,
            ),
          leadSource:
            currentLead?.source ||
            "Reddit",
        },
      );
    },
    [
      isWorkspacePipeline,
      leads,
      ownerUidForReads,
      pipelineColumns,
      projectId,
      selectedOutreachListId,
      workspaceId,
    ],
  );


  function getPipelineExportValue(lead: OutreachLead, column: string) {
    switch (column) {
      case "Reddit Username":
        return cleanText(lead.redditUsername).replace(/^u\//i, "");
      case "Stage":
        return cleanText(lead.stage);
      case "Source":
        return cleanText(lead.source);
      case "Notes":
        return cleanText(lead.notes);
      case "Profile URL":
        return cleanText(lead.profileUrl);
      case "Original Post URL":
        return cleanText(lead.originalPostUrl) || cleanText(lead.latestEvidenceUrl);
      case "Opportunity":
        return cleanText(lead.opportunityName) || cleanText(lead.latestEvidenceTitle);
      case "Intent":
        return cleanText(lead.intent);
      case "Match Score":
        return lead.matchScore ?? lead.fit ?? "";
      case "Next Step":
        return cleanText(lead.nextStep) || cleanText(lead.status);
      case "Last Interaction":
        return formatCsvDate(lead.lastInteractionAt || lead.lastContacted);
      case "Created At":
        return formatCsvDate(lead.createdAt);
      default:
        return "";
    }
  }

  function exportCurrentView() {
    const columns = [
      "Reddit Username",
      "Stage",
      "Source",
      "Notes",
      "Profile URL",
      "Original Post URL",
      "Opportunity",
      "Intent",
      "Match Score",
      "Next Step",
      "Last Interaction",
      "Created At",
    ];

    downloadCsvFile(makeCsvFileName(outreachListTitle, "current-view"), [
      columns,
      ...filteredContacts.map((lead) =>
        columns.map((column) => getPipelineExportValue(lead, column)),
      ),
    ]);

    if (ownerUidForReads) {
      identifyMixpanelUser(
        ownerUidForReads,
      );

      trackMixpanel(
        "Pipeline CSV Exported",
        {
          source:
            "pipeline",
          pipelineType:
            getMixpanelPipelineType(
              selectedOutreachListId,
              isWorkspacePipeline,
            ),
          exportedCount:
            filteredContacts.length,
          filtered:
            filteredContacts.length !==
            displayContacts.length,
        },
      );
    }

    setImportExportOpen(false);
  }

  function downloadImportTemplate() {
    downloadCsvFile(makeCsvFileName(outreachListTitle, "import-template"), [
      [
        "Reddit Username",
        "Stage",
        "Source",
        "Notes",
        "Profile URL",
        "Original Post URL",
        "Opportunity",
        "Intent",
        "Match Score",
        "Next Step",
      ],
      [
        "example_user",
        pipelineColumns[0]?.defaultStage || "New",
        "Reddit",
        "",
        "https://www.reddit.com/user/example_user",
        "",
        "",
        "",
        "",
        "Review opportunity",
      ],
    ]);

    if (ownerUidForReads) {
      identifyMixpanelUser(
        ownerUidForReads,
      );

      trackMixpanel(
        "Pipeline Import Template Downloaded",
        {
          source:
            "pipeline",
          pipelineType:
            getMixpanelPipelineType(
              selectedOutreachListId,
              isWorkspacePipeline,
            ),
        },
      );
    }

    setImportExportOpen(false);
  }

  async function importCsvFile(file: File) {
    if (importingList) return;

    try {
      if (!ownerUidForReads || !selectedOutreachListId) {
        window.alert("Sign in before importing a list.");
        return;
      }

      setImportingList(true);
      const csvRows = parseCsv(await file.text());

      if (csvRows.length < 2) {
        window.alert("This CSV does not contain any opportunity rows.");
        return;
      }

      const headerIndexes = new Map(
        csvRows[0].map((header, index) => [normalizeCsvHeader(header), index]),
      );
      const existingByUsername = new Map(
        leads
          .map((lead) => [
            normalizeRelationshipUsername(lead.redditUsername).toLowerCase(),
            lead,
          ] as const)
          .filter(([username]) => Boolean(username)),
      );
      const seenUsernames = new Set<string>();
      let importedCount = 0;
      let skippedCount = 0;
      let createdCount = 0;
      let updatedCount = 0;

      for (const row of csvRows.slice(1)) {
        const username = normalizeRelationshipUsername(
          readCsvField(row, headerIndexes, [
            "Reddit Username",
            "Person",
            "Reddit user",
            "Username",
            "Name",
          ]),
        );
        const normalizedUsername = username.toLowerCase();

        if (
          !isSelectableRedditRelationship(username) ||
          seenUsernames.has(normalizedUsername)
        ) {
          skippedCount += 1;
          continue;
        }
        seenUsernames.add(normalizedUsername);

        const importedStage = readCsvField(row, headerIndexes, [
          "Stage",
          "Status",
        ]);
        const targetColumn =
          pipelineColumns.find(
            (column) =>
              column.id.toLowerCase() === importedStage.toLowerCase() ||
              column.label.toLowerCase() === importedStage.toLowerCase() ||
              column.defaultStage.toLowerCase() === importedStage.toLowerCase() ||
              column.stages.some(
                (stage) => stage.toLowerCase() === importedStage.toLowerCase(),
              ),
          ) || pipelineColumns[0];

        if (!targetColumn) {
          skippedCount += 1;
          continue;
        }

        const profileUrl =
          readCsvField(row, headerIndexes, [
            "Profile URL",
            "Reddit Profile URL",
          ]) ||
          `https://www.reddit.com/user/${encodeURIComponent(username)}`;
        const originalPostUrl = readCsvField(row, headerIndexes, [
          "Original Post URL",
          "Post URL",
          "URL",
        ]);
        const opportunityName = readCsvField(row, headerIndexes, [
          "Opportunity",
          "Opportunity Name",
          "Title",
        ]);
        const notes = readCsvField(row, headerIndexes, ["Notes", "Note"]);
        const nextStep = readCsvField(row, headerIndexes, [
          "Next Step",
          "Next action",
          "Recommended action",
        ]);
        const intent = readCsvField(row, headerIndexes, [
          "Intent",
          "Intent label",
        ]);
        const source = getImportSource(
          readCsvField(row, headerIndexes, ["Source", "Platform", "Channel"]) ||
            "Reddit",
        );
        const rawScore = readCsvField(row, headerIndexes, [
          "Match Score",
          "Score",
          "Fit",
        ]);
        const score = rawScore ? Number(rawScore) : NaN;
        const personKey = `reddit:${normalizedUsername}`;
        const existingLead = existingByUsername.get(normalizedUsername);
        const importedLead: Omit<OutreachLead, "id" | "createdAt"> = {
          name: username,
          company: `u/${username}`,
          website: originalPostUrl || profileUrl,
          source,
          stage: targetColumn.defaultStage,
          stageId: targetColumn.id,
          lastContacted: null,
          notes,
          assignedTo: "",
          redditUsername: username,
          profileUrl,
          personKey,
          opportunityName: opportunityName || undefined,
          originalPostUrl: originalPostUrl || undefined,
          latestEvidenceUrl: originalPostUrl || undefined,
          nextStep: nextStep || undefined,
          status: nextStep || undefined,
          intent: intent || undefined,
          matchScore: Number.isFinite(score) ? score : null,
          lastInteractionAt: null,
        };

        if (existingLead) {
          await handleUpdateLead(
            existingLead.id,
            importedLead,
            "csv_import",
          );
          updatedCount += 1;
        } else {
          await handleAddLead(
            targetColumn.defaultStage,
            importedLead,
            "csv_import",
          );
          createdCount += 1;
        }

        importedCount += 1;
      }

      if (importedCount === 0) {
        window.alert(
          'No opportunities were imported. Add a "Reddit Username" or "Person" column.',
        );
        return;
      }

      window.alert(
        `${importedCount} opportunit${importedCount === 1 ? "y" : "ies"} imported successfully${
          skippedCount ? ` (${skippedCount} skipped)` : ""
        }.`,
      );

      identifyMixpanelUser(
        ownerUidForReads,
      );

      trackMixpanel(
        "Pipeline CSV Imported",
        {
          source:
            "pipeline",
          pipelineType:
            getMixpanelPipelineType(
              selectedOutreachListId,
              isWorkspacePipeline,
            ),
          importedCount,
          createdCount,
          updatedCount,
          skippedCount,
        },
      );
    } catch (error) {
      console.error("Opportunities CSV could not be imported", error);
      window.alert("The CSV could not be imported. Check the file and try again.");
    } finally {
      setImportingList(false);
      if (importFileInputRef.current) importFileInputRef.current.value = "";
      setImportExportOpen(false);
    }
  }

  const handleMoveLead = useCallback(
    async (id: string, stage: Stage) => {
      await handleUpdateLead(
        id,
        { stage },
        "stage_menu",
      );
    },
    [handleUpdateLead],
  );

  const boardIsLoading =
    !pipelinesLoaded ||
    !workspacePipelineStagesLoaded ||
    !outreachListLoaded ||
    !leadsLoaded;

  // Firebase is the only data source. An empty pipeline stays empty.
  const displayContacts = boardIsLoading ? [] : leads;

  useEffect(() => {
    if (
      boardIsLoading ||
      !ownerUidForReads ||
      !workspaceContext
    ) {
      return;
    }

    if (
      lastTrackedPipelineViewRef.current ===
      selectedOutreachListId
    ) {
      return;
    }

    lastTrackedPipelineViewRef.current =
      selectedOutreachListId;

    identifyMixpanelUser(
      ownerUidForReads,
    );

    trackMixpanel(
      "Pipeline Viewed",
      {
        source:
          "pipeline",
        pipelineType:
          getMixpanelPipelineType(
            selectedOutreachListId,
            isWorkspacePipeline,
          ),
        leadCount:
          leads.length,
        stageCount:
          pipelineColumns.length,
      },
    );
  }, [
    boardIsLoading,
    isWorkspacePipeline,
    leads.length,
    ownerUidForReads,
    pipelineColumns.length,
    selectedOutreachListId,
    workspaceContext,
  ]);

  const accountOptions = useMemo<
    AccountFilterOption[]
  >(() => {
    const accountMap = new Map<
      string,
      AccountFilterOption
    >();

    displayContacts.forEach((lead) => {
      const name =
        getLeadAccountName(lead);

      if (
        !name ||
        name === "Unknown account"
      ) {
        return;
      }

      const existing =
        accountMap.get(name);

      accountMap.set(name, {
        name,
        website:
          existing?.website ||
          cleanText(lead.website) ||
          undefined,
      });
    });

    return Array.from(
      accountMap.values(),
    ).sort((first, second) =>
      first.name.localeCompare(
        second.name,
      ),
    );
  }, [displayContacts]);

  const stageOptions = useMemo(
    () =>
      pipelineColumns.map(
        (column) => column.label,
      ),
    [pipelineColumns],
  );

  const ownerOptions = useMemo(() => {
    return Array.from(
      new Set(
        displayContacts
          .map((lead) =>
            getLeadOwnerName(lead),
          )
          .filter(
            (owner) =>
              owner &&
              owner !== "Unassigned",
          ),
      ),
    ).sort((a, b) =>
      a.localeCompare(b),
    );
  }, [displayContacts]);

  useEffect(() => {
    if (accountFilter === "All") {
      return;
    }

    if (
      !accountOptions.some(
        (account) =>
          account.name ===
          accountFilter,
      )
    ) {
      setAccountFilter("All");
    }
  }, [accountFilter, accountOptions]);

  useEffect(() => {
    if (stageFilter === "All") {
      return;
    }

    if (
      !stageOptions.includes(stageFilter)
    ) {
      setStageFilter("All");
    }
  }, [stageFilter, stageOptions]);

  useEffect(() => {
    if (ownerFilter === "All") {
      return;
    }

    if (
      !ownerOptions.includes(ownerFilter)
    ) {
      setOwnerFilter("All");
    }
  }, [ownerFilter, ownerOptions]);

  const activeFilterCount = [
    accountFilter !== "All",
    lastInteractionFilter !== "All",
    nextInteractionFilter !== "All",
    createdAtFilter !== "All",
    stageFilter !== "All",
    ownerFilter !== "All",
  ].filter(Boolean).length;

  const filterButtonLabel =
    activeFilterCount === 0
      ? "Filter"
      : activeFilterCount === 1
        ? "1 filter"
        : `${activeFilterCount} filters`;

  function clearFilters() {
    setAccountFilter("All");
    setLastInteractionFilter("All");
    setNextInteractionFilter("All");
    setCreatedAtFilter("All");
    setStageFilter("All");
    setOwnerFilter("All");
  }

  const filteredContacts = useMemo(() => {
    const q =
      search.trim().toLowerCase();

    const nextContacts =
      displayContacts.filter((lead) => {
        const matchesAccount =
          accountFilter === "All" ||
          getLeadAccountName(lead) ===
            accountFilter;

        const matchesLastInteraction =
          matchesRelativeDateFilter(
            getLeadLastContactedSortValue(
              lead,
            ),
            lastInteractionFilter,
          );

        const matchesNextInteraction =
          matchesRelativeDateFilter(
            getLeadNextInteractionMs(
              lead,
            ),
            nextInteractionFilter,
          );

        const matchesCreatedAt =
          matchesRelativeDateFilter(
            getUnknownDateMs(
              lead.createdAt,
            ),
            createdAtFilter,
          );

        const matchesStage =
          stageFilter === "All" ||
          cleanText(lead.stage) ===
            stageFilter;

        const matchesOwner =
          ownerFilter === "All" ||
          getLeadOwnerName(lead) ===
            ownerFilter;

        const matchesSearch =
          !q ||
          [
            lead.name,
            lead.company,
            lead.website,
            lead.email,
            lead.location,
            lead.source,
            lead.status,
            lead.type,
            lead.contactName,
            lead.assignedTo,
            lead.priority,
            lead.closeLostReason,
            lead.contractValue,
            lead.projectedCloseDate,
            lead.nextInteraction,
            lead.nextInteractionAt,
            lead.nextContactAt,
            lead.nextActionAt,
            lead.followUpAt,
            lead.followUpDate,
            lead.stage,
            lead.notes,
          ]
            .filter(Boolean)
            .some((value) =>
              String(value)
                .toLowerCase()
                .includes(q),
            );

        return (
          matchesAccount &&
          matchesLastInteraction &&
          matchesNextInteraction &&
          matchesCreatedAt &&
          matchesStage &&
          matchesOwner &&
          matchesSearch
        );
      });

    return [...nextContacts].sort(
      (a, b) => {
        if (sortMode === "Company") {
          return (
            a.company || a.name
          ).localeCompare(
            b.company || b.name,
          );
        }

        if (
          sortMode ===
          "Contract value"
        ) {
          return (
            getLeadContractValueNumber(
              b,
            ) -
            getLeadContractValueNumber(
              a,
            )
          );
        }

        if (
          sortMode === "Confidence"
        ) {
          return (
            Number(
              b.closeConfidence || 0,
            ) -
            Number(
              a.closeConfidence || 0,
            )
          );
        }

        return (
          getLeadLastContactedSortValue(
            b,
          ) -
          getLeadLastContactedSortValue(
            a,
          )
        );
      },
    );
  }, [
    accountFilter,
    createdAtFilter,
    displayContacts,
    lastInteractionFilter,
    nextInteractionFilter,
    ownerFilter,
    search,
    sortMode,
    stageFilter,
  ]);


  const getPipelineColumnElementAtPoint = useCallback((point: DragPoint) => {
    if (typeof document === "undefined") return null;

    const elements = document.elementsFromPoint(
      point.x,
      point.y,
    ) as HTMLElement[];

    for (const element of elements) {
      const column = element.closest(
        "[data-pipeline-column='true']",
      ) as HTMLElement | null;

      if (column) return column;
    }

    const columns = Array.from(
      document.querySelectorAll<HTMLElement>("[data-pipeline-column='true']"),
    );

    return (
      columns.find((column) => {
        const rect = column.getBoundingClientRect();

        return (
          point.x >= rect.left &&
          point.x <= rect.right &&
          point.y >= rect.top &&
          point.y <= rect.bottom
        );
      }) || null
    );
  }, []);

  const getColumnFromElement = useCallback(
    (column: HTMLElement | null) => {
      if (!column) return null;

      const id = column.dataset.pipelineId || "";
      const label = column.dataset.pipelineLabel || "";
      const defaultStage = column.dataset.pipelineDefaultStage || "";

      return (
        pipelineColumns.find((item) => item.id === id) ||
        pipelineColumns.find((item) => item.label === label) ||
        pipelineColumns.find((item) => item.defaultStage === defaultStage) ||
        null
      );
    },
    [pipelineColumns],
  );

  const getDragTargetAtPoint = useCallback(
    (point: DragPoint, activeLeadId?: string | null): LeadDragTarget | null => {
      const dragCenterPoint =
        activeDrag && activeDrag.id === activeLeadId
          ? {
              x: point.x - activeDrag.offsetX + activeDrag.width / 2,
              y: point.y - activeDrag.offsetY + activeDrag.height / 2,
            }
          : point;

      const columnElement = getPipelineColumnElementAtPoint(dragCenterPoint);
      const column = getColumnFromElement(columnElement);

      if (!columnElement || !column) return null;

      const compareY = dragCenterPoint.y;

      const cards = Array.from(
        columnElement.querySelectorAll<HTMLElement>("[data-lead-card-id]"),
      ).filter((card) => card.dataset.leadCardId !== activeLeadId);

      let index = cards.length;

      for (let cardIndex = 0; cardIndex < cards.length; cardIndex += 1) {
        const rect = cards[cardIndex].getBoundingClientRect();
        const midpoint = rect.top + rect.height / 2;

        if (compareY < midpoint) {
          index = cardIndex;
          break;
        }
      }

      return { column, index };
    },
    [activeDrag, getColumnFromElement, getPipelineColumnElementAtPoint],
  );

  const handleLeadDragStart = useCallback(
    (lead: OutreachLead, rect: DOMRect, point: DragPoint) => {
      const target = getDragTargetAtPoint(point, lead.id);

      setListSettingsOpen(false);
      setStageComposerOpen(false);
      setFilterMenuOpen(null);
      setActiveDrag({
        id: lead.id,
        lead,
        x: point.x,
        y: point.y,
        width: rect.width,
        height: rect.height,
        offsetX: point.x - rect.left,
        offsetY: point.y - rect.top,
      });
      setDragOverColumn(target?.column || null);
      setDragOverIndex(target?.index ?? null);
    },
    [getDragTargetAtPoint],
  );

  const handleLeadDragMove = useCallback(
    (point: DragPoint, leadId?: string) => {
      const activeLeadId = leadId || activeDrag?.id || null;
      const target = getDragTargetAtPoint(point, activeLeadId);

      setActiveDrag((current) =>
        current ? { ...current, x: point.x, y: point.y } : current,
      );
      setDragOverColumn(target?.column || null);
      setDragOverIndex(target?.index ?? null);
    },
    [activeDrag?.id, getDragTargetAtPoint],
  );

  const commitLeadDrop = useCallback(
    async (draggedLead: OutreachLead, target: LeadDragTarget) => {
      const targetColumn = target.column;
      const sourceColumn = pipelineColumns.find((column) =>
        column.stages.includes(draggedLead.stage),
      );

      const contactsForOrdering = filteredContacts.length > 0 ? filteredContacts : displayContacts;
      const targetColumnLeadsWithoutDragged = sortPipelineLeads(
        contactsForOrdering.filter(
          (lead) =>
            lead.id !== draggedLead.id && targetColumn.stages.includes(lead.stage),
        ),
      );

      const insertAt = clampIndex(target.index, targetColumnLeadsWithoutDragged.length);
      const movedLead: OutreachLead = {
        ...draggedLead,
        stage: targetColumn.defaultStage,
      };

      const nextTargetColumnLeads = [
        ...targetColumnLeadsWithoutDragged.slice(0, insertAt),
        movedLead,
        ...targetColumnLeadsWithoutDragged.slice(insertAt),
      ];

      const updates = new Map<string, Partial<OutreachLead>>();

      nextTargetColumnLeads.forEach((lead, index) => {
        updates.set(lead.id, {
          stage: targetColumn.defaultStage,
          pipelineOrder: (index + 1) * 1000,
        });
      });

      if (sourceColumn && sourceColumn.id !== targetColumn.id) {
        const sourceColumnLeadsWithoutDragged = sortPipelineLeads(
          contactsForOrdering.filter(
            (lead) =>
              lead.id !== draggedLead.id && sourceColumn.stages.includes(lead.stage),
          ),
        );

        sourceColumnLeadsWithoutDragged.forEach((lead, index) => {
          updates.set(lead.id, {
            stage: sourceColumn.defaultStage,
            pipelineOrder: (index + 1) * 1000,
          });
        });
      }

      const applyLocalUpdates = (items: OutreachLead[]) =>
        items.map((lead) => {
          const update = updates.get(lead.id);
          return update ? { ...lead, ...update } : lead;
        });

      setLeads((previous) => applyLocalUpdates(previous));

      if (!ownerUidForReads || !workspaceContext) return;

      const batch = writeBatch(db);

      updates.forEach((update, id) => {
        batch.update(
          getLeadDocRef(workspaceContext, selectedOutreachListId, id),
          {
            ...update,
            updatedAt: serverTimestamp(),
          },
        );
      });

      await batch.commit();

      if (
        sourceColumn &&
        sourceColumn.id !==
          targetColumn.id &&
        ownerUidForReads
      ) {
        identifyMixpanelUser(
          ownerUidForReads,
        );

        trackMixpanel(
          "Pipeline Stage Changed",
          {
            source:
              "pipeline",
            pipelineType:
              getMixpanelPipelineType(
                selectedOutreachListId,
                isWorkspacePipeline,
              ),
            fromStageCategory:
              getMixpanelStageCategory(
                draggedLead.stage,
              ),
            toStageCategory:
              getMixpanelStageCategory(
                targetColumn.defaultStage,
              ),
            method:
              "drag",
          },
        );
      }
    },
    [
      displayContacts,
      filteredContacts,
      leads.length,
      ownerUidForReads,
      pipelineColumns,
      projectId,
      selectedOutreachListId,
    ],
  );

  const handleLeadDragEnd = useCallback(
    (point?: DragPoint, leadId?: string) => {
      setActiveDrag((current) => {
        if (!current) return null;

        const activeLeadId = leadId || current.id;
        const target = point
          ? getDragTargetAtPoint(point, activeLeadId)
          : getDragTargetAtPoint({ x: current.x, y: current.y }, activeLeadId);

        const fallbackTarget = dragOverColumn
          ? {
              column: dragOverColumn,
              index: dragOverIndex ?? Number.MAX_SAFE_INTEGER,
            }
          : null;

        const finalTarget = target || fallbackTarget;

        if (finalTarget) {
          void commitLeadDrop(current.lead, finalTarget);
        }

        return null;
      });

      setDragOverColumn(null);
      setDragOverIndex(null);
    },
    [commitLeadDrop, dragOverColumn, dragOverIndex, getDragTargetAtPoint],
  );

  useEffect(() => {
    if (!activeDrag?.id) return;

    const activeLeadId = activeDrag.id;

    function handleWindowPointerMove(event: PointerEvent) {
      event.preventDefault();
      handleLeadDragMove({ x: event.clientX, y: event.clientY }, activeLeadId);
    }

    function handleWindowPointerEnd(event: PointerEvent) {
      event.preventDefault();
      handleLeadDragEnd({ x: event.clientX, y: event.clientY }, activeLeadId);
    }

    window.addEventListener("pointermove", handleWindowPointerMove, {
      passive: false,
    });
    window.addEventListener("pointerup", handleWindowPointerEnd, {
      passive: false,
    });
    window.addEventListener("pointercancel", handleWindowPointerEnd, {
      passive: false,
    });

    return () => {
      window.removeEventListener("pointermove", handleWindowPointerMove);
      window.removeEventListener("pointerup", handleWindowPointerEnd);
      window.removeEventListener("pointercancel", handleWindowPointerEnd);
    };
  }, [activeDrag?.id, handleLeadDragEnd, handleLeadDragMove]);

  const getPipelineLeadsForColumn = useCallback(
    (column: PipelineStageColumn) => {
      if (!activeDrag || !dragOverColumn) {
        return sortPipelineLeads(
          filteredContacts.filter((lead) => column.stages.includes(lead.stage)),
        );
      }

      const draggedLead =
        filteredContacts.find((lead) => lead.id === activeDrag.id) ||
        activeDrag.lead;

      const columnLeads = sortPipelineLeads(
        filteredContacts.filter(
          (lead) =>
            lead.id !== activeDrag.id && column.stages.includes(lead.stage),
        ),
      );

      if (dragOverColumn.id !== column.id) return columnLeads;

      const insertAt = clampIndex(
        dragOverIndex ?? columnLeads.length,
        columnLeads.length,
      );

      const previewLead: OutreachLead = {
        ...draggedLead,
        stage: dragOverColumn.defaultStage,
      };

      return [
        ...columnLeads.slice(0, insertAt),
        previewLead,
        ...columnLeads.slice(insertAt),
      ];
    },
    [activeDrag, dragOverColumn, dragOverIndex, filteredContacts],
  );

  const handleOpenLead = useCallback(
    (lead: OutreachLead) => {
      const leadDocumentId = cleanText(lead.id);

      if (!leadDocumentId) return;

      if (ownerUidForReads) {
        identifyMixpanelUser(
          ownerUidForReads,
        );

        trackMixpanel(
          "Pipeline Lead Viewed",
          {
            source:
              "pipeline",
            pipelineType:
              getMixpanelPipelineType(
                selectedOutreachListId,
                isWorkspacePipeline,
              ),
            leadSource:
              lead.source,
            stageCategory:
              getMixpanelStageCategory(
                lead.stage,
              ),
            hasRelationship:
              Boolean(
                cleanText(
                  lead.relationshipId,
                ),
              ),
            hasConversation:
              Boolean(
                cleanText(
                  lead.conversationId,
                ),
              ),
            hasMatchScore:
              typeof lead.matchScore ===
              "number",
          },
        );
      }

      const params = new URLSearchParams();

      /*
       * `/pipeline/[id]` is the PERSON DETAIL PAGE.
       *
       * Keep the exact Firestore pipeline-person document id in the route and
       * query string so the detail page opens the person that was actually
       * clicked instead of trying to reconstruct the record from a username.
       */
      params.set("pipelineId", selectedOutreachListId);
      params.set(
        "pipelineCollection",
        getPipelineCollectionName(selectedOutreachListId),
      );
      params.set("pipelinePersonId", leadDocumentId);

      if (organisationId) {
        params.set("organisationId", organisationId);
      }

      if (workspaceId) {
        params.set("workspaceId", workspaceId);
      }

      if (lead.personKey) {
        params.set("personKey", lead.personKey);
      }

      if (lead.relationshipId) {
        params.set("relationshipId", lead.relationshipId);
      }

      if (lead.conversationId) {
        params.set("conversationId", lead.conversationId);
      }

      if (lead.trackedSearchId) {
        params.set("trackedSearchId", lead.trackedSearchId);
      }

      let routeDocumentId = leadDocumentId;

      try {
        routeDocumentId = decodeURIComponent(leadDocumentId);
      } catch {
        routeDocumentId = leadDocumentId;
      }

      router.push(
        `/pipeline/${encodeURIComponent(routeDocumentId)}?${params.toString()}`,
      );
    },
    [
      isWorkspacePipeline,
      organisationId,
      ownerUidForReads,
      router,
      selectedOutreachListId,
      workspaceId,
    ],
  );

  function buildCurrentOutreachHref(nextPipelineId?: string | null) {
    const params = new URLSearchParams(window.location.search);

    params.delete("projectId");
    params.delete("projectIdForReads");
    params.delete("outreachListId");
    params.delete("listId");
    params.delete("trackedSearchId");

    if (nextPipelineId) {
      params.set("pipelineId", nextPipelineId);
      params.set("view", "detail");
    } else {
      params.delete("pipelineId");
      params.delete("view");
    }

    const queryString = params.toString();

    return queryString ? `/pipeline?${queryString}` : "/pipeline";
  }

  function openListDialog(mode: ListDialogMode) {
    setListSettingsOpen(false);
    setFilterMenuOpen(null);
    setSortMenuOpen(false);
    setStageComposerOpen(false);
    setListDialogMode(mode);
  }

  async function handleSaveListSettings(values: { name: string; emoji: string }) {
    const name = values.name.trim();
    const emoji = cleanText(values.emoji) || "📌";

    if (
      !name ||
      !ownerUidForReads ||
      !workspaceContext ||
      !selectedOutreachListId
    ) {
      return;
    }
    if (savingListSettings) return;

    setSavingListSettings(true);

    try {
      await setDoc(
        getOutreachListDocRef(workspaceContext, selectedOutreachListId),
        {
          name,
          title: name,
          listName: name,
          emoji,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      identifyMixpanelUser(
        ownerUidForReads,
      );

      trackMixpanel(
        "Pipeline Settings Updated",
        {
          source:
            "pipeline",
          pipelineType:
            getMixpanelPipelineType(
              selectedOutreachListId,
              isWorkspacePipeline,
            ),
          changedName:
            name !==
            outreachListTitle,
          changedEmoji:
            emoji !==
            outreachListEmoji,
        },
      );

      setListDialogMode(null);
    } catch (error) {
      console.error("Failed to save list settings:", error);
    } finally {
      setSavingListSettings(false);
    }
  }

  async function handleDuplicateList() {
    if (
      !ownerUidForReads ||
      !workspaceContext ||
      !selectedOutreachListId
    ) {
      return;
    }
    if (duplicatingList) return;

    setDuplicatingList(true);
    setListSettingsOpen(false);

    try {
      const newListRef = doc(
        getOutreachListCollectionRef(workspaceContext),
      );
      const now = serverTimestamp();
      const currentStages = workspaceStagesToListStages(
        workspacePipelineStages.length > 0
          ? workspacePipelineStages
          : DEFAULT_WORKSPACE_STAGES,
      );
      const duplicatedName = `${outreachListTitle} copy`;
      const batch = writeBatch(db);

      batch.set(newListRef, {
        id: newListRef.id,
        name: duplicatedName,
        title: duplicatedName,
        listName: duplicatedName,
        emoji: outreachListEmoji,
        type: "pipeline",
        listType: "outreach",
        recordType: "companies",
        templateId: cleanText(outreachList.templateId) || "custom",
        templateName: cleanText(outreachList.templateName) || outreachListTitle,
        copiedFromOutreachListId: selectedOutreachListId,
        defaultView: "pipeline",
        stageCount: currentStages.length,
        stages: currentStages,
        columnCalculations: outreachList.columnCalculations || {},
        leadCount: 0,
        contactCount: 0,
        totalContacts: 0,
        ownerUid: ownerUidForReads,
        ownerUidForReads,
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        firestorePath:
          `Organisation/${workspaceContext.organisationId}` +
          `/WorkSpace/${workspaceContext.workspaceId}` +
          `/pipelines/${newListRef.id}`,
        active: true,
        archived: false,
        deleted: false,
        createdAt: now,
        updatedAt: now,
      });

      currentStages.forEach((stage) => {
        const stageRef = getPipelineWorkspaceChildDocRef(
          workspaceContext,
          "pipelines",
          newListRef.id,
          "stages",
          cleanText(stage.id),
        );

        batch.set(stageRef, {
          ...stage,
          pipelineId: newListRef.id,
          trackedSearchId: newListRef.id,
          ownerUid: ownerUidForReads,
          ownerUidForReads,
          organisationId: workspaceContext.organisationId,
          workspaceId: workspaceContext.workspaceId,
          createdAt: now,
          updatedAt: now,
        });
      });

      await batch.commit();

      identifyMixpanelUser(
        ownerUidForReads,
      );

      trackMixpanel(
        "Pipeline Duplicated",
        {
          source:
            "pipeline",
          pipelineType:
            getMixpanelPipelineType(
              selectedOutreachListId,
              isWorkspacePipeline,
            ),
          stageCount:
            currentStages.length,
        },
      );

      router.push(buildCurrentOutreachHref(newListRef.id));
    } catch (error) {
      console.error("Failed to duplicate list:", error);
    } finally {
      setDuplicatingList(false);
    }
  }

  async function handleCopyListId() {
    if (!selectedOutreachListId) return;

    try {
      await navigator.clipboard.writeText(selectedOutreachListId);
      setCopiedListId(true);
      window.setTimeout(() => setCopiedListId(false), 1400);
    } catch (error) {
      console.error("Failed to copy list ID:", error);
    }
  }

  async function handleSaveSlackIntegration(values: {
    channel: string;
    webhookUrl: string;
  }) {
    if (
      !ownerUidForReads ||
      !workspaceContext ||
      !selectedOutreachListId
    ) {
      return;
    }
    if (savingSlackIntegration) return;

    setSavingSlackIntegration(true);

    try {
      const cleanChannel = cleanText(values.channel) || "#sales";
      const cleanWebhookUrl = cleanText(values.webhookUrl);
      const integrationRef = getListIntegrationDocRef(
        workspaceContext,
        selectedOutreachListId,
        "slack_notification",
      );

      await setDoc(
        integrationRef,
        {
          id: "slack_notification",
          name: "Slack notification",
          type: "slack_notification",
          provider: "slack",
          channel: cleanChannel,
          webhookUrl: cleanWebhookUrl,
          active: true,
          deleted: false,
          ownerUid: ownerUidForReads,
          ownerUidForReads,
          organisationId: workspaceContext.organisationId,
          workspaceId: workspaceContext.workspaceId,
          outreachListId: selectedOutreachListId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      identifyMixpanelUser(
        ownerUidForReads,
      );

      trackMixpanel(
        "Pipeline Integration Connected",
        {
          source:
            "pipeline",
          pipelineType:
            getMixpanelPipelineType(
              selectedOutreachListId,
              isWorkspacePipeline,
            ),
          provider:
            "slack",
          hasChannel:
            Boolean(
              cleanChannel,
            ),
          hasWebhook:
            Boolean(
              cleanWebhookUrl,
            ),
        },
      );

      setListDialogMode("integrations");
    } catch (error) {
      console.error("Failed to save Slack integration:", error);
    } finally {
      setSavingSlackIntegration(false);
    }
  }

  async function handleDeleteList() {
    if (!ownerUidForReads || !projectId || !selectedOutreachListId) return;
    if (deletingList) return;

    // The built-in Opportunities board is permanent.
    if (selectedOutreachListId === DEFAULT_PIPELINE_ID) {
      setListDialogMode(null);
      setListSettingsOpen(false);
      return;
    }

    setDeletingList(true);

    const deletedState = {
      active: false,
      archived: true,
      deleted: true,
      status: "deleted",
      deletedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    try {
      if (!workspaceContext) {
        throw new Error("The Organisation / WorkSpace could not be resolved.");
      }

      const selectedPipelineRef = getOutreachListDocRef(
        workspaceContext,
        selectedOutreachListId,
      );

      await setDoc(selectedPipelineRef, deletedState, { merge: true });

      // Tracked-search pipelines are rendered by the sidebar from contact
      // activity. Persist the tombstone in the canonical workspace pipeline doc.
      if (!isWorkspacePipeline) {
        await setDoc(
          getPipelineWorkspaceChildDocRef(
            workspaceContext,
            "pipelines",
            selectedOutreachListId,
          ),
          {
            id: selectedOutreachListId,
            pipelineId: selectedOutreachListId,
            trackedSearchId: selectedOutreachListId,
            organisationId: workspaceContext.organisationId,
            workspaceId: workspaceContext.workspaceId,
            ...deletedState,
          },
          { merge: true },
        );
      }

      // Remove it from this board immediately. Firestore listeners then keep
      // the sidebar and board in sync with the persisted tombstone.
      setAvailablePipelines((current) =>
        current.filter((pipeline) => pipeline.id !== selectedOutreachListId),
      );
      setOutreachList((current) => ({
        ...current,
        ...deletedState,
      }));
      setLeads([]);

      identifyMixpanelUser(
        ownerUidForReads,
      );

      trackMixpanel(
        "Pipeline Deleted",
        {
          source:
            "pipeline",
          pipelineType:
            getMixpanelPipelineType(
              selectedOutreachListId,
              isWorkspacePipeline,
            ),
          leadCount:
            leads.length,
          stageCount:
            pipelineColumns.length,
        },
      );

      setListDialogMode(null);
      setListSettingsOpen(false);
      router.replace(buildCurrentOutreachHref(null));
    } catch (error) {
      console.error("Failed to delete list:", error);
    } finally {
      setDeletingList(false);
    }
  }

  async function handleUpdateColumnCalculation(
    stageId: string,
    mode: CalculationMode,
  ) {
    if (!stageId) return;

    const nextCalculations: Record<string, CalculationMode> = {
      ...columnCalculations,
    };

    if (mode === "none") {
      delete nextCalculations[stageId];
    } else {
      nextCalculations[stageId] = mode;
    }

    setOutreachList((previous) => ({
      ...previous,
      columnCalculations: nextCalculations,
    }));

    if (
      !ownerUidForReads ||
      !workspaceContext ||
      !selectedOutreachListId
    ) {
      return;
    }

    try {
      await setDoc(
        getOutreachListDocRef(workspaceContext, selectedOutreachListId),
        {
          columnCalculations: nextCalculations,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      identifyMixpanelUser(
        ownerUidForReads,
      );

      trackMixpanel(
        "Pipeline Calculation Changed",
        {
          source:
            "pipeline",
          pipelineType:
            getMixpanelPipelineType(
              selectedOutreachListId,
              isWorkspacePipeline,
            ),
          mode,
          enabled:
            mode !== "none",
        },
      );
    } catch (error) {
      console.error("Failed to save column calculation:", error);
    }
  }

  async function handleCreateStage() {
    const name = newStageName.trim();

    if (
      !name ||
      !ownerUidForReads ||
      !workspaceContext ||
      creatingStage
    ) {
      return;
    }

    setCreatingStage(true);

    try {
      const currentStages =
        workspacePipelineStages.length > 0
          ? workspacePipelineStages
          : DEFAULT_WORKSPACE_STAGES;
      const baseId = slugifyStage(name);
      let nextId = baseId;
      let duplicateIndex = 2;
      const usedIds = new Set(currentStages.map((stage) => stage.id));

      while (usedIds.has(nextId)) {
        nextId = `${baseId}_${duplicateIndex}`;
        duplicateIndex += 1;
      }

      const nextStage: WorkspacePipelineStageDoc = {
        id: nextId,
        name,
        description: "",
        color:
          STAGE_DOT_COLORS[currentStages.length % STAGE_DOT_COLORS.length],
        icon: "circle",
        group: "progress",
        locked: false,
      };
      const nextStages = [...currentStages, nextStage];

      await setDoc(
        getPipelineStagesSettingsRef(workspaceContext),
        {
          type: "pipeline_stages",
          organisationId: workspaceContext.organisationId,
          workspaceId: workspaceContext.workspaceId,
          stages: serializeWorkspacePipelineStages(nextStages),
          stageCount: nextStages.length,
          updatedAt: serverTimestamp(),
          updatedByUid: ownerUidForReads,
        },
        { merge: true },
      );

      identifyMixpanelUser(
        ownerUidForReads,
      );

      trackMixpanel(
        "Pipeline Stage Created",
        {
          source:
            "pipeline",
          pipelineType:
            getMixpanelPipelineType(
              selectedOutreachListId,
              isWorkspacePipeline,
            ),
          stageCount:
            nextStages.length,
        },
      );

      setNewStageName("");
      setStageComposerOpen(false);
    } catch (error) {
      console.error("Failed to create pipeline stage:", error);
      trackPipelineClientError(error, "pipeline_stage_create_failed", {
        userId: ownerUidForReads,
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        pipelineId: selectedOutreachListId,
      });
    } finally {
      setCreatingStage(false);
    }
  }

  return (
    <div
      ref={pipelineShellRef}
      data-pipeline-sidebar-inset={pipelineSidebarInset}
      className={[
        "bantico-campaigns-shell relative h-full min-h-0 min-w-0 w-full max-w-full overflow-hidden rounded-[18px] border border-[#F0F0F0] bg-[#FAFAFA] text-[var(--fg-3)] antialiased shadow-none",
        "[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
      ].join(" ")}
      style={
        {
          fontFamily:
            '"OpenRunde","Inter",ui-sans-serif,system-ui,sans-serif',
          letterSpacing: "-0.02em",
          marginLeft: pipelineSidebarInset
            ? `${pipelineSidebarInset}px`
            : undefined,
          width: pipelineSidebarInset
            ? `calc(100% - ${pipelineSidebarInset}px)`
            : "100%",
          maxWidth: pipelineSidebarInset
            ? `calc(100% - ${pipelineSidebarInset}px)`
            : "100%",
          ["--background" as any]: "#ffffff",
          ["--background-subtle" as any]: "#fafafa",
          ["--bg-1" as any]: "#ffffff",
          ["--bg-2" as any]: "#f5f5f5",
          ["--bg-3" as any]: "#f0f0f0",
          ["--bg-4" as any]: "#e8e8e8",
          ["--fg-1" as any]: "#b3b3b3",
          ["--fg-2" as any]: "#999999",
          ["--fg-3" as any]: "#666666",
          ["--fg-4" as any]: "#181925",
          ["--bg-a1" as any]: "rgba(0,0,0,0.03)",
          ["--bg-a2" as any]: "rgba(0,0,0,0.05)",
          ["--bg-a3" as any]: "rgba(0,0,0,0.08)",
          ["--fg-4-10" as any]: "rgba(24,25,37,0.10)",
          ["--purple-2" as any]: "#dad9fc",
          ["--purple-4" as any]: "#918df6",
          ["--brand" as any]: "#4f3bf4",
          ["--brand-soft" as any]: "#e8e5ff",
          ["--brand-ring" as any]: "#c9c2ff",
        } as React.CSSProperties
      }
    >
      <style jsx global>{`
        .bantico-campaigns-shell,
        .bantico-campaigns-shell .hide-scrollbar,
        .bantico-campaigns-shell .campaign-table-scroll,
        .bantico-campaigns-shell .campaign-leads-scroll,
        .campaign-table-scroll,
        .hide-scrollbar {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }

        .bantico-campaigns-shell::-webkit-scrollbar,
        .bantico-campaigns-shell .hide-scrollbar::-webkit-scrollbar,
        .bantico-campaigns-shell .campaign-table-scroll::-webkit-scrollbar,
        .bantico-campaigns-shell .campaign-leads-scroll::-webkit-scrollbar,
        .campaign-table-scroll::-webkit-scrollbar,
        .hide-scrollbar::-webkit-scrollbar {
          width: 0px;
          height: 0px;
          display: none;
        }

        .campaign-table-scroll th.sticky,
        .campaign-table-scroll td.sticky {
          background-clip: padding-box;
        }

        .campaign-table-scroll thead th.sticky,
        .campaign-table-scroll tbody td.sticky,
        .campaign-table-scroll tfoot td.sticky {
          background-color: #ffffff;
        }

        .client-table-sticky-left-cell {
          background-color: #ffffff;
          background-clip: padding-box;
        }

        .client-table-sticky-scroll-edge {
          position: sticky;
        }

        .client-table-sticky-scroll-edge::before {
          content: "";
          pointer-events: none;
          position: absolute;
          top: 0;
          right: -1px;
          bottom: 0;
          width: 1px;
          z-index: 80;
          background: rgba(24, 25, 37, 0.18);
        }

        .client-table-sticky-scroll-edge::after {
          content: "";
          pointer-events: none;
          position: absolute;
          top: 0;
          right: -9px;
          bottom: 0;
          width: 8px;
          z-index: 70;
          background: linear-gradient(
            90deg,
            rgba(24, 25, 37, 0.06),
            rgba(24, 25, 37, 0)
          );
        }

        .client-work-row:not(.client-work-row-selected):hover > td {
          background-color: var(--bg-a1);
        }

        .client-work-row:not(.client-work-row-selected):hover
          > .client-table-sticky-left-cell {
          background-color: #f7f7f7 !important;
        }

        .client-work-row:not(.client-work-row-selected):hover > td.sticky {
          background-color: #f7f7f7 !important;
        }

        .lead-row-action-button {
          display: grid;
          height: 20px;
          width: 16px;
          place-items: center;
          border-radius: 5px;
          color: #a1a1aa;
          transition: none;
        }

        .lead-row-action-button:hover,
        .lead-row-action-button[data-open="true"] {
          background: rgba(0, 0, 0, 0.06);
          color: #52525b;
        }
      `}</style>

      <div className="relative flex h-full min-h-0 min-w-0 cursor-default flex-col overflow-hidden text-[var(--fg-3)] antialiased">
        {workspaceLoadError ? (
          <div className="mx-4 mt-2 rounded-[8px] border border-[#f0d6d2] bg-[#fff8f7] px-3 py-2 text-[12px] font-medium text-[#9a4f46]">
            {workspaceLoadError}
          </div>
        ) : null}
        <AnimatePresence>
          {showTemplates && (
            <TemplatesModal
              onSelect={markSetupDone}
              onScratch={markSetupDone}
            />
          )}
        </AnimatePresence>

        <AddLeadModal
          open={Boolean(addLeadStage)}
          stages={pipelineColumns}
          defaultStage={addLeadStage || pipelineColumns[0]?.defaultStage}
          title="Create opportunity"
          relationships={relationshipOptions}
          relationshipsLoading={!relationshipsLoaded}
          userId={ownerUidForReads}
          organisationId={
            isWorkspacePipeline ? organisationId || undefined : undefined
          }
          workspaceId={
            isWorkspacePipeline ? workspaceId || undefined : undefined
          }
          pipelineId={selectedOutreachListId}
          onClose={() => setAddLeadStage(null)}
          onSave={handleAddLead}
        />

        <div className="flex h-[44px] w-full items-center justify-between bg-[#FAFAFA] px-[10px] md:pl-[30px] md:pr-[14px]">
          <div className="flex min-w-[140px] flex-1 items-center gap-1.5">
            <button
              type="button"
              className="ml-[-8px] inline-flex h-6 min-w-0 items-center gap-1 rounded-[6px] border border-transparent bg-transparent px-1.5 text-[13px] font-medium text-[#333] hover:bg-[#F5F5F5]"
            >
              <svg
                viewBox="0 0 64 64"
                aria-hidden="true"
                className="h-[18px] w-[18px] shrink-0 fill-current"
              >
                <path
                  fillRule="evenodd"
                  d="M32 46.9689C29.1398 48.8835 25.7003 50 22 50C12.0589 50 4 41.9411 4 32C4 22.0589 12.0589 14 22 14C25.7003 14 29.1398 15.1165 32 17.0311C34.8602 15.1165 38.2997 14 42 14C51.9411 14 60 22.0589 60 32C60 41.9411 51.9411 50 42 50C38.2997 50 34.8602 48.8835 32 46.9689ZM8 32C8 24.268 14.268 18 22 18C24.4686 18 26.7879 18.6389 28.8017 19.7604C25.8219 22.9721 24 27.2733 24 32C24 36.7267 25.8219 41.0279 28.8017 44.2396C26.7879 45.3611 24.4686 46 22 46C14.268 46 8 39.732 8 32ZM35.1983 19.7604C37.2121 18.6389 39.5314 18 42 18C49.732 18 56 24.268 56 32C56 39.732 49.732 46 42 46C39.5314 46 37.2121 45.3611 35.1983 44.2396C38.1781 41.0279 40 36.7267 40 32C40 27.2733 38.1781 22.9721 35.1983 19.7604ZM32 22.202C34.4744 24.7271 36 28.1854 36 32C36 35.8146 34.4744 39.2729 32 41.798C29.5256 39.2729 28 35.8146 28 32C28 28.1854 29.5256 24.7271 32 22.202Z"
                />
              </svg>
              <span className="truncate">{outreachListTitle}</span>
            </button>

            <button
              type="button"
              className="inline-flex h-6 max-w-[200px] items-center gap-1 rounded-[6px] border border-[#E1E1E1] bg-[#F1F1F1] px-1.5 text-[12px] font-medium text-[#333]"
            >
              <svg
                viewBox="0 0 64 64"
                aria-hidden="true"
                className="h-[18px] w-[18px] shrink-0 fill-current"
              >
                <path d="M24 12C27.3137 12 30 14.6863 30 18V46C30 49.3137 27.3137 52 24 52H17C13.6863 52 11 49.3137 11 46V18C11 14.6863 13.6863 12 17 12H24ZM17 16C15.8954 16 15 16.8954 15 18V46C15 47.1046 15.8954 48 17 48H24C25.1046 48 26 47.1046 26 46V18C26 16.8954 25.1046 16 24 16H17Z" />
                <path d="M48 12C51.3137 12 54 14.6863 54 18V32C54 35.3137 51.3137 38 48 38H41C37.6863 38 35 35.3137 35 32V18C35 14.6863 37.6863 12 41 12H48ZM41 16C39.8954 16 39 16.8954 39 18V32C39 33.1046 39.8954 34 41 34H48C49.1046 34 50 33.1046 50 32V18C50 16.8954 49.1046 16 48 16H41Z" />
              </svg>
              All
            </button>

            <div ref={stageComposerRef} className="relative">
              <button
                type="button"
                aria-label="Add stage"
                onClick={() => {
                  setFilterMenuOpen(null);
                  setSortMenuOpen(false);
                  setImportExportOpen(false);
                  setStageComposerOpen((open) => !open);
                }}
                className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#777] hover:bg-[#F1F1F1] hover:text-[#333]"
              >
                <Plus className="h-4 w-4" />
              </button>

              <AnimatePresence>
                {stageComposerOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: -6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.98 }}
                    transition={{ duration: 0.12 }}
                    className="absolute left-0 top-[32px] z-[130] w-[250px] rounded-[10px] border border-[#E3E3E3] bg-white p-3 shadow-[0_14px_40px_rgba(24,25,37,0.12),0_1px_2px_rgba(24,25,37,0.06)]"
                  >
                    <p className="mb-2 text-[12px] font-semibold text-[#333]">
                      New pipeline stage
                    </p>
                    <input
                      autoFocus
                      value={newStageName}
                      onChange={(event) => setNewStageName(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          setStageComposerOpen(false);
                          setNewStageName("");
                        }

                        if (event.key === "Enter") {
                          event.preventDefault();
                          void handleCreateStage();
                        }
                      }}
                      placeholder="Due diligence"
                      className="h-8 w-full rounded-[6px] border border-[#E2E2E2] px-2.5 text-[12px] font-medium text-[#333] outline-none placeholder:text-[#AAA] focus:border-[#CFCFCF]"
                    />
                    <button
                      type="button"
                      disabled={!newStageName.trim() || creatingStage}
                      onClick={() => void handleCreateStage()}
                      className="mt-2 h-8 w-full rounded-[6px] border border-[#DEDEDE] bg-white px-3 text-[12px] font-medium text-[#333] hover:bg-[#F7F7F7] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {creatingStage ? "Adding…" : "Add stage"}
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <div
              ref={importExportRef}
              className="relative"
              onClick={(event) => event.stopPropagation()}
            >
              <input
                ref={importFileInputRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  if (file) void importCsvFile(file);
                }}
              />

              <button
                type="button"
                onClick={() => {
                  setFilterMenuOpen(null);
                  setSortMenuOpen(false);
                  setStageComposerOpen(false);
                  setListSettingsOpen(false);
                  setImportExportOpen((current) => !current);
                }}
                className="inline-flex h-[30px] items-center gap-[6px] bg-transparent px-[8px] text-[13px] font-[500] text-[#303236] hover:bg-black/[0.035]"
                style={{ borderRadius: 6 }}
              >
                <Download className="h-[14px] w-[14px]" strokeWidth={1.8} />
                Import / Export
                <ChevronDown className="h-[13px] w-[13px] text-[#7b7d81]" />
              </button>

              {importExportOpen ? (
                <div
                  className="absolute right-0 top-[35px] z-50 w-[190px] border border-[#dedfe2] bg-white p-[5px] shadow-[0_10px_26px_rgba(16,17,18,0.12)]"
                  style={{ borderRadius: 8 }}
                >
                  <button
                    type="button"
                    disabled={importingList || boardIsLoading}
                    onClick={() => {
                      setImportExportOpen(false);
                      importFileInputRef.current?.click();
                    }}
                    className="flex h-[34px] w-full items-center px-[8px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04] disabled:cursor-not-allowed disabled:opacity-40"
                    style={{ borderRadius: 7 }}
                  >
                    Import CSV
                  </button>
                  <button
                    type="button"
                    disabled={boardIsLoading}
                    onClick={exportCurrentView}
                    className="flex h-[34px] w-full items-center px-[8px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04] disabled:cursor-not-allowed disabled:opacity-40"
                    style={{ borderRadius: 7 }}
                  >
                    Export current view
                  </button>
                  <button
                    type="button"
                    onClick={downloadImportTemplate}
                    className="flex h-[34px] w-full items-center px-[8px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04]"
                    style={{ borderRadius: 7 }}
                  >
                    Download template
                  </button>
                </div>
              ) : null}
            </div>

            <button
              type="button"
              onClick={() => {
                setFilterMenuOpen(null);
                setSortMenuOpen(false);
                setStageComposerOpen(false);
                setImportExportOpen(false);
                openAddLeadModal(pipelineColumns[0]?.defaultStage);
              }}
              className="inline-flex h-6 items-center gap-1 rounded-[6px] border border-[#DCDCDC] bg-white px-1.5 text-[12px] font-medium text-[#333] shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:bg-[#F5F5F5]"
            >
              <Plus className="h-4 w-4" />
              <span className="hidden sm:inline">Create opportunity</span>
            </button>

            <div ref={listSettingsRef} className="relative">
              <button
                type="button"
                aria-label="More options"
                onClick={() => {
                  setFilterMenuOpen(null);
                  setSortMenuOpen(false);
                  setStageComposerOpen(false);
                  setImportExportOpen(false);
                  setListSettingsOpen((open) => !open);
                }}
                className={[
                  "flex h-6 w-6 items-center justify-center rounded-[6px] text-[#777] hover:bg-[#F3F3F3] hover:text-[#333]",
                  listSettingsOpen ? "bg-[#F1F1F1] text-[#333]" : "",
                ].join(" ")}
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>

              <AnimatePresence>
                {listSettingsOpen && (
                  <ListSettingsMenu
                    listId={selectedOutreachListId}
                    integrationCount={integrations.length}
                    copied={copiedListId}
                    duplicating={duplicatingList}
                    deleting={deletingList}
                    onOpenSettings={() => openListDialog("settings")}
                    onOpenAttributes={() => openListDialog("attributes")}
                    onDuplicate={() => void handleDuplicateList()}
                    onCopyListId={() => void handleCopyListId()}
                    onViewIntegrations={() => openListDialog("integrations")}
                    onAddSlackNotification={() => openListDialog("slack")}
                    onDelete={() => openListDialog("delete")}
                  />
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>

        <div className="flex w-full items-start justify-between gap-3.5 border-y border-[#E5E5E5] bg-[#FAFAFA] px-[10px] py-2 md:pl-[30px] md:pr-[14px]">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div ref={toolbarFilterRef} className="relative">
              <button
                type="button"
                onClick={() =>
                  setFilterMenuOpen((open) =>
                    open === "toolbar" ? null : "toolbar",
                  )
                }
                className={[
                  "inline-flex h-6 items-center gap-1 rounded-[6px] border border-[#DEDEDE] bg-white px-1.5 text-[12px] font-medium text-[#444] hover:bg-[#F5F5F5]",
                  filterMenuOpen === "toolbar" || activeFilterCount > 0
                    ? "bg-[#F1F1F1] text-[#333]"
                    : "",
                ].join(" ")}
              >
                <Filter className="h-3.5 w-3.5" />
                {filterButtonLabel}
              </button>

              <AnimatePresence>
                {filterMenuOpen === "toolbar" ? (
                  <FilterMenu
                    activeAccount={
                      accountFilter
                    }
                    activeLastInteraction={
                      lastInteractionFilter
                    }
                    activeNextInteraction={
                      nextInteractionFilter
                    }
                    activeCreatedAt={
                      createdAtFilter
                    }
                    activeStage={
                      stageFilter
                    }
                    activeOwner={
                      ownerFilter
                    }
                    accountOptions={
                      accountOptions
                    }
                    stageOptions={
                      stageOptions
                    }
                    ownerOptions={
                      ownerOptions
                    }
                    activeCount={
                      activeFilterCount
                    }
                    onSelectAccount={
                      setAccountFilter
                    }
                    onSelectLastInteraction={
                      setLastInteractionFilter
                    }
                    onSelectNextInteraction={
                      setNextInteractionFilter
                    }
                    onSelectCreatedAt={
                      setCreatedAtFilter
                    }
                    onSelectStage={
                      setStageFilter
                    }
                    onSelectOwner={
                      setOwnerFilter
                    }
                    onClear={clearFilters}
                  />
                ) : null}
              </AnimatePresence>
            </div>

            <button
              type="button"
              aria-label="Find in view"
              title="Find in view"
              onClick={() => setSearchExpanded((open) => !open)}
              className={[
                "flex h-6 w-6 items-center justify-center rounded-[6px] border border-[#DEDEDE] bg-white text-[#555] hover:bg-[#F5F5F5]",
                searchExpanded || search ? "bg-[#F1F1F1]" : "",
              ].join(" ")}
            >
              <Search className="h-3.5 w-3.5" />
            </button>

            {(searchExpanded || search) ? (
              <div className="flex h-6 w-[210px] items-center rounded-[6px] border border-[#DEDEDE] bg-white px-2">
                <input
                  autoFocus={searchExpanded}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      setSearch("");
                      setSearchExpanded(false);
                    }
                  }}
                  placeholder="Search opportunities..."
                  className="h-full w-full bg-transparent text-[12px] font-medium text-[#333] outline-none placeholder:text-[#AAA]"
                />
              </div>
            ) : null}
          </div>

          <div ref={sortMenuRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setFilterMenuOpen(null);
                setSortMenuOpen((open) => !open);
              }}
              className={[
                "inline-flex h-6 items-center gap-1 rounded-[6px] border border-[#DEDEDE] bg-white px-1.5 text-[12px] font-medium text-[#444] hover:bg-[#F5F5F5]",
                sortMenuOpen ? "bg-[#F1F1F1] text-[#333]" : "",
              ].join(" ")}
            >
              <Settings className="h-3.5 w-3.5" />
              Display
            </button>

            <AnimatePresence>
              {sortMenuOpen ? (
                <SortMenu
                  activeSort={sortMode}
                  onSelectSort={setSortMode}
                  onClose={() => setSortMenuOpen(false)}
                />
              ) : null}
            </AnimatePresence>
          </div>
        </div>

        <div
          key={pipelineBoardKey}
          ref={pipelineBoardScrollRef}
          data-pipeline-board-scroll="true"
          className="hide-scrollbar relative min-h-0 min-w-0 w-full max-w-full flex-1 overflow-auto overscroll-x-contain bg-[#FAFAFA]"
        >
          <div
            className="inline-flex h-full min-h-full space-x-0 px-[4px] pb-0 pt-[6px] align-top md:pl-[24px] md:pr-[8px]"
            style={{ minWidth: `${Math.max(1, pipelineColumns.length) * 246 + 32}px` }}
          >
            {boardIsLoading
              ? pipelineColumns.map((stage, index) => (
                  <PipelineColumnShimmer
                    key={`${stage.id}-loading`}
                    stage={stage}
                    cardCount={index === 0 ? 3 : index === 1 ? 2 : 1}
                  />
                ))
              : pipelineColumns.map((stage) => (
                  <PipelineColumn
                    key={stage.id}
                    stage={stage}
                    pipelineColumns={pipelineColumns}
                    leads={getPipelineLeadsForColumn(stage)}
                    draggingLeadId={activeDrag?.id || null}
                    dragOverColumnLabel={dragOverColumn?.label || null}
                    calculationMode={columnCalculations[stage.id] || "none"}
                    onOpenAddLead={openAddLeadModal}
                    onDeleteLead={handleDeleteLead}
                    onMoveStage={handleMoveLead}
                    onDragStartLead={handleLeadDragStart}
                    onDragMoveLead={handleLeadDragMove}
                    onDragEndLead={handleLeadDragEnd}
                    onSelectLead={handleOpenLead}
                    onSelectCalculation={(stageId, mode) =>
                      void handleUpdateColumnCalculation(stageId, mode)
                    }
                  />
                ))}
          </div>
        </div>

        <AnimatePresence>
          {activeDrag && (
            <motion.div
              key={activeDrag.id}
              initial={{ opacity: 0, scale: 0.98, rotate: 0 }}
              animate={{ opacity: 1, scale: 1.02, rotate: -1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={{ type: "spring", stiffness: 520, damping: 36, mass: 0.7 }}
              className="pointer-events-none fixed z-[200]"
              style={{
                left: activeDrag.x - activeDrag.offsetX,
                top: activeDrag.y - activeDrag.offsetY,
                width: activeDrag.width,
              }}
            >
              <LeadCardPreview lead={activeDrag.lead} />
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {listDialogMode ? (
            <ListActionModal
              mode={listDialogMode}
              listTitle={outreachListTitle}
              listEmoji={outreachListEmoji}
              listId={selectedOutreachListId}
              stages={pipelineColumns}
              integrations={integrations}
              saving={savingListSettings || savingSlackIntegration}
              deleting={deletingList}
              onClose={() => setListDialogMode(null)}
              onSaveSettings={handleSaveListSettings}
              onSaveSlack={handleSaveSlackIntegration}
              onConfirmDelete={handleDeleteList}
            />
          ) : null}
        </AnimatePresence>
      </div>
    </div>
  );
}