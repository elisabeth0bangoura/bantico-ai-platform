"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Filter,
  GamepadDirectional,
  Globe2,
  GripVertical,
  Mail,
  MoreHorizontal,
  Plus,
  Search,
  Settings,
  StickyNote,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
import { useRouter, useSearchParams } from "next/navigation";
import { db } from "@/lib/firebaseClient";
import { useBanticoScope } from "@/app/(platform)/BanticoScopeProvider";
import AddLeadModal from "./AddLeadModal";
import OutreachCommentRightPanel from "./OutreachCommentRightPanel";

type Stage = string;

type Source = "LinkedIn" | "Email" | "Referral" | "Website" | "Other";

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
  lastContacted: string | null;
  notes: string;
  assignedTo: string;
  createdAt: unknown;
  pipelineOrder?: number | null;
  order?: number | null;
  updatedAt?: unknown;
};

type Template = {
  id: string;
  emoji: string;
  name: string;
  description: string;
  tag: string;
};

type PipelineStageColumn = {
  id: string;
  label: string;
  dot: string;
  stages: Stage[];
  defaultStage: Stage;
};

type OutreachListStageDoc = {
  id?: string;
  name?: string;
  label?: string;
  dot?: string;
  color?: string;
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

type PriorityFilter = "All" | "Low" | "Medium" | "High";
type ConfidenceFilter = "All" | "High" | "Medium" | "Low" | "None";
type OwnerFilter = "All" | string;
type SortMode = "Last contacted" | "Company" | "Contract value" | "Confidence";
type CalculationMode =
  | "none"
  | "count"
  | "sumContractValue"
  | "averageConfidence"
  | "highestValue";

const STAGES: { name: Stage; dot: string; bg: string }[] = [
  { name: "Prospecting", dot: "#94A3B8", bg: "#F8FAFC" },
  { name: "Reached Out", dot: "#F59E0B", bg: "#FFFBEB" },
  { name: "Replied", dot: "#4F3BF4", bg: "#F5F3FF" },
  { name: "Call Booked", dot: "#10B981", bg: "#ECFDF5" },
  { name: "Converted", dot: "#8B5CF6", bg: "#F5F3FF" },
];

const PIPELINE_COLUMNS: PipelineStageColumn[] = [
  {
    id: "prospecting",
    label: "Prospecting",
    dot: "#94A3B8",
    stages: ["Prospecting"],
    defaultStage: "Prospecting",
  },
  {
    id: "reached_out",
    label: "Reached Out",
    dot: "#F59E0B",
    stages: ["Reached Out"],
    defaultStage: "Reached Out",
  },
  {
    id: "replied",
    label: "Replied",
    dot: "#4F3BF4",
    stages: ["Replied"],
    defaultStage: "Replied",
  },
  {
    id: "booked_converted",
    label: "Booked / Converted",
    dot: "#10B981",
    stages: ["Call Booked", "Converted"],
    defaultStage: "Call Booked",
  },
];

const STAGE_DOT_COLORS = [
  "#94A3B8",
  "#F59E0B",
  "#4F3BF4",
  "#10B981",
  "#8B5CF6",
  "#FFE2E3",
  "#D9EAFF",
  "#D4F7E1",
] as const;

const DEFAULT_OUTREACH_LIST: OutreachListDoc = {
  id: "sales",
  name: "Sales",
  emoji: "📌",
  templateId: "sales",
  templateName: "Sales",
  stages: PIPELINE_COLUMNS.map((column, index) => ({
    id: column.id,
    name: column.label,
    label: column.label,
    dot: column.dot,
    order: index,
  })),
};

function cleanText(value: unknown) {
  return String(value ?? "").trim();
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
    (fallbackId === "sales" ? "Sales" : "Outreach")
  );
}

function normalizeStageDocs(
  list: OutreachListDoc | null,
): Required<Pick<OutreachListStageDoc, "id" | "name" | "label" | "dot" | "order">>[] {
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
      order: typeof stage.order === "number" ? stage.order : index,
    };
  });
}

function buildPipelineColumnsFromList(list: OutreachListDoc | null) {
  return normalizeStageDocs(list).map((stage) => ({
    id: stage.id,
    label: stage.label,
    dot: stage.dot,
    stages: [stage.label],
    defaultStage: stage.label,
  }));
}

function getLeadCollectionRef(
  ownerUidForReads: string,
  projectId: string,
  outreachListId: string,
) {
  return collection(
    db,
    "businesses",
    ownerUidForReads,
    "Projects",
    projectId,
    "OutreachLists",
    outreachListId,
    "Leads",
  );
}

function getLeadDocRef(
  ownerUidForReads: string,
  projectId: string,
  outreachListId: string,
  leadId: string,
) {
  return doc(
    db,
    "businesses",
    ownerUidForReads,
    "Projects",
    projectId,
    "OutreachLists",
    outreachListId,
    "Leads",
    leadId,
  );
}

function getOutreachListCollectionRef(ownerUidForReads: string, projectId: string) {
  return collection(
    db,
    "businesses",
    ownerUidForReads,
    "Projects",
    projectId,
    "OutreachLists",
  );
}

function getOutreachListDocRef(
  ownerUidForReads: string,
  projectId: string,
  outreachListId: string,
) {
  return doc(
    db,
    "businesses",
    ownerUidForReads,
    "Projects",
    projectId,
    "OutreachLists",
    outreachListId,
  );
}

function getListIntegrationsCollectionRef(
  ownerUidForReads: string,
  projectId: string,
  outreachListId: string,
) {
  return collection(
    db,
    "businesses",
    ownerUidForReads,
    "Projects",
    projectId,
    "OutreachLists",
    outreachListId,
    "Integrations",
  );
}

function getListIntegrationDocRef(
  ownerUidForReads: string,
  projectId: string,
  outreachListId: string,
  integrationId: string,
) {
  return doc(
    db,
    "businesses",
    ownerUidForReads,
    "Projects",
    projectId,
    "OutreachLists",
    outreachListId,
    "Integrations",
    integrationId,
  );
}

function getSafeListActionName(title: string, fallback = "Outreach list") {
  return cleanText(title) || fallback;
}




const SOURCES: Source[] = ["LinkedIn", "Email", "Referral", "Website", "Other"];
const PRIORITY_FILTERS: PriorityFilter[] = ["All", "High", "Medium", "Low"];
const CONFIDENCE_FILTERS: ConfidenceFilter[] = [
  "All",
  "High",
  "Medium",
  "Low",
  "None",
];
const SORT_MODES: SortMode[] = [
  "Last contacted",
  "Company",
  "Contract value",
  "Confidence",
];

const CALCULATION_OPTIONS: Array<{
  mode: Exclude<CalculationMode, "none">;
  label: string;
  description: string;
}> = [
  {
    mode: "count",
    label: "Count leads",
    description: "Number of cards in this stage",
  },
  {
    mode: "sumContractValue",
    label: "Sum contract value",
    description: "Total estimated value",
  },
  {
    mode: "averageConfidence",
    label: "Average confidence",
    description: "Average close confidence",
  },
  {
    mode: "highestValue",
    label: "Highest value",
    description: "Largest deal in this stage",
  },
];

const TAG_COLORS = [
  "#FFE7C2",
  "#D9EAFF",
  "#D4F7E1",
  "#D5F4F6",
  "#FFE2E3",
  "#F1DCFF",
  "#FFF4B8",
  "#F1F3F5",
] as const;

const TAG_TEXT_COLORS = [
  "#AD4E0B",
  "#155CBD",
  "#087D47",
  "#0C7E88",
  "#A91C24",
  "#842BB2",
  "#8B6500",
  "#343A40",
] as const;

const SOURCE_TAG_STYLES: Record<Source, React.CSSProperties> = {
  LinkedIn: { backgroundColor: TAG_COLORS[5], color: TAG_TEXT_COLORS[5] },
  Email: { backgroundColor: TAG_COLORS[0], color: TAG_TEXT_COLORS[0] },
  Referral: { backgroundColor: TAG_COLORS[4], color: TAG_TEXT_COLORS[4] },
  Website: { backgroundColor: TAG_COLORS[2], color: TAG_TEXT_COLORS[2] },
  Other: { backgroundColor: TAG_COLORS[3], color: TAG_TEXT_COLORS[3] },
};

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

  const colorIndex = hash % TAG_COLORS.length;

  return {
    backgroundColor: TAG_COLORS[colorIndex],
    color: TAG_TEXT_COLORS[colorIndex],
  };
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
const FAKE_CONTACTS: OutreachLead[] = [
  {
    id: "fake-apollo",
    name: "Apollo",
    company: "Apollo",
    website: "apollo.io",
    email: "growth@apollo.io",
    location: "New York, US",
    type: "Lead",
    status: "Ready to contact",
    revenue: "USD 2,400",
    payment: "Unpaid",
    fit: 74,
    source: "Email",
    stage: "Prospecting",
    lastContacted: "2026-05-18",
    notes: "",
    assignedTo: "Alex Smith",
    contactName: "Nina Torres",
    priority: "Low",
    priorityColor: "#FFE7C2",
    contractValue: "2400",
    projectedCloseDate: "2026-06-03",
    closeConfidence: 1,
    closeLostReason: "",
    createdAt: null,
  },
  {
    id: "fake-clay",
    name: "Clay",
    company: "Clay",
    website: "clay.com",
    email: "hello@clay.com",
    location: "Berlin, DE",
    type: "Prospect",
    status: "Needs contact",
    revenue: "USD 3,800",
    payment: "Draft",
    fit: 68,
    source: "Other",
    stage: "Reached Out",
    lastContacted: "2026-05-20",
    notes: "",
    assignedTo: "Elisabeth Bangoura",
    contactName: "Maya Lee",
    priority: "Medium",
    priorityColor: "#D5F4F6",
    contractValue: "3800",
    projectedCloseDate: "2026-06-10",
    closeConfidence: 3,
    closeLostReason: "",
    createdAt: null,
  },
  {
    id: "fake-smartlead",
    name: "Smartlead",
    company: "Smartlead",
    website: "smartlead.ai",
    email: "team@smartlead.ai",
    location: "Bangalore, IN",
    type: "Lead",
    status: "Needs contact",
    revenue: "USD 5,200",
    payment: "Unpaid",
    fit: 71,
    source: "Email",
    stage: "Scheduled",
    lastContacted: "2026-05-22",
    notes: "",
    assignedTo: "Alex Smith",
    contactName: "Rahul Mehta",
    priority: "High",
    priorityColor: "#FFE2E3",
    contractValue: "5200",
    projectedCloseDate: "2026-06-14",
    closeConfidence: 4,
    closeLostReason: "",
    createdAt: null,
  },
  {
    id: "fake-outreach",
    name: "Outreach.io",
    company: "Outreach.io",
    website: "outreach.io",
    email: "sales@outreach.io",
    location: "Dubai, AE",
    type: "Prospect",
    status: "Ready to contact",
    revenue: "USD 4,600",
    payment: "Draft",
    fit: 82,
    source: "LinkedIn",
    stage: "Drafting",
    lastContacted: "2026-05-24",
    notes: "",
    assignedTo: "Elisabeth Bangoura",
    contactName: "Sofia Khan",
    priority: "High",
    priorityColor: "#FFE2E3",
    contractValue: "4600",
    projectedCloseDate: "2026-06-08",
    closeConfidence: 4,
    closeLostReason: "",
    createdAt: null,
  },
  {
    id: "fake-close",
    name: "Close CRM",
    company: "Close CRM",
    website: "close.com",
    email: "hello@close.com",
    location: "Hamburg, DE",
    type: "Lead",
    status: "Needs contact",
    revenue: "USD 2,900",
    payment: "Unpaid",
    fit: 76,
    source: "Email",
    stage: "Review",
    lastContacted: "2026-05-25",
    notes: "",
    assignedTo: "Alex Smith",
    contactName: "Jonas Weber",
    priority: "Medium",
    priorityColor: "#D5F4F6",
    contractValue: "2900",
    projectedCloseDate: "2026-06-05",
    closeConfidence: 2,
    closeLostReason: "Timing not right",
    createdAt: null,
  },
  {
    id: "fake-zoom",
    name: "Zoom",
    company: "Zoom",
    website: "zoom.us",
    email: "partners@zoom.us",
    location: "Tokyo, JP",
    type: "Partner",
    status: "Booked",
    revenue: "USD 6,000",
    payment: "—",
    fit: null,
    source: "Other",
    stage: "Published",
    lastContacted: "2026-05-23",
    notes: "",
    assignedTo: "Alex Smith",
    contactName: "Kei Sato",
    priority: "Medium",
    priorityColor: "#D9EAFF",
    contractValue: "6000",
    projectedCloseDate: "2026-06-18",
    closeConfidence: 5,
    closeLostReason: "",
    createdAt: null,
  },
  {
    id: "fake-activecampaign",
    name: "ActiveCampaign",
    company: "ActiveCampaign",
    website: "activecampaign.com",
    email: "sales@activecampaign.com",
    location: "Dakar, SN",
    type: "Prospect",
    status: "AI draft ready",
    revenue: "USD 3,100",
    payment: "Draft",
    fit: 78,
    source: "LinkedIn",
    stage: "Reached Out",
    lastContacted: "2026-05-19",
    notes: "",
    assignedTo: "Elisabeth Bangoura",
    contactName: "Awa Diallo",
    priority: "Low",
    priorityColor: "#D4F7E1",
    contractValue: "3100",
    projectedCloseDate: "2026-06-12",
    closeConfidence: 2,
    closeLostReason: "",
    createdAt: null,
  },
  {
    id: "fake-lusha",
    name: "Lusha",
    company: "Lusha",
    website: "lusha.com",
    email: "hello@lusha.com",
    location: "Milan, IT",
    type: "Client",
    status: "Replied",
    revenue: "$900/mo",
    payment: "Overdue",
    fit: 79,
    source: "Other",
    stage: "Ideas",
    lastContacted: "2026-05-17",
    notes: "",
    assignedTo: "Alex Smith",
    contactName: "Marco Rossi",
    priority: "Medium",
    priorityColor: "#D5F4F6",
    contractValue: "900",
    projectedCloseDate: "2026-06-01",
    closeConfidence: 3,
    closeLostReason: "",
    createdAt: null,
  },
  {
    id: "fake-notion",
    name: "Notion",
    company: "Notion",
    website: "notion.so",
    email: "team@notion.so",
    location: "San Francisco, US",
    type: "Client",
    status: "Became client",
    revenue: "$4,200/mo",
    payment: "Paid",
    fit: 92,
    source: "LinkedIn",
    stage: "Outreach",
    lastContacted: "2026-05-26",
    notes: "",
    assignedTo: "Elisabeth Bangoura",
    contactName: "Sophie Brown",
    priority: "High",
    priorityColor: "#FFE2E3",
    contractValue: "4200",
    projectedCloseDate: "2026-06-21",
    closeConfidence: 5,
    closeLostReason: "",
    createdAt: null,
  },
  {
    id: "fake-instantly",
    name: "Instantly",
    company: "Instantly",
    website: "instantly.ai",
    email: "hello@instantly.ai",
    location: "Lagos, NG",
    type: "Client",
    status: "AI reaching out",
    revenue: "$3,500/mo",
    payment: "Paid",
    fit: 88,
    source: "LinkedIn",
    stage: "Scheduled",
    lastContacted: "2026-05-21",
    notes: "",
    assignedTo: "Alex Smith",
    contactName: "Tobi Ade",
    priority: "High",
    priorityColor: "#FFE2E3",
    contractValue: "3500",
    projectedCloseDate: "2026-06-09",
    closeConfidence: 4,
    closeLostReason: "",
    createdAt: null,
  },
  {
    id: "fake-lemlist",
    name: "Lemlist",
    company: "Lemlist",
    website: "lemlist.com",
    email: "team@lemlist.com",
    location: "Paris, FR",
    type: "Client",
    status: "Became client",
    revenue: "$1,800/mo",
    payment: "Paid",
    fit: 85,
    source: "Other",
    stage: "Drafting",
    lastContacted: "2026-05-16",
    notes: "",
    assignedTo: "Elisabeth Bangoura",
    contactName: "Claire Martin",
    priority: "Low",
    priorityColor: "#FFE7C2",
    contractValue: "1800",
    projectedCloseDate: "2026-06-07",
    closeConfidence: 2,
    closeLostReason: "Waiting for internal sign-off",
    createdAt: null,
  },
  {
    id: "fake-slack",
    name: "Slack",
    company: "Slack",
    website: "slack.com",
    email: "sales@slack.com",
    location: "Seattle, US",
    type: "Partner",
    status: "Interested",
    revenue: "USD 2,700",
    payment: "Paid",
    fit: null,
    source: "Website",
    stage: "Review",
    lastContacted: "2026-05-27",
    notes: "",
    assignedTo: "Alex Smith",
    contactName: "Emma Cole",
    priority: "Medium",
    priorityColor: "#F1DCFF",
    contractValue: "2700",
    projectedCloseDate: "2026-06-16",
    closeConfidence: 3,
    closeLostReason: "",
    createdAt: null,
  },
];

function formatDate(d: string | null) {
  if (!d) return null;

  return new Date(d).toLocaleDateString("en-GB", {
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
  const revenue = cleanText(lead.revenue);
  const contractValue = cleanText(lead.contractValue);

  if (revenue && revenue !== "Revenue") return revenue;
  if (!contractValue) return revenue || "Revenue";

  return contractValue.toLowerCase().startsWith("usd")
    ? contractValue
    : `USD ${contractValue}`;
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
  if (mode === "count") return "Count";
  if (mode === "sumContractValue") return "Total value";
  if (mode === "averageConfidence") return "Avg confidence";
  if (mode === "highestValue") return "Highest value";

  return "Add calculation";
}

function getCalculationResult(mode: CalculationMode, leads: OutreachLead[]) {
  if (mode === "count") return String(leads.length);

  if (mode === "sumContractValue") {
    const total = leads.reduce(
      (sum, lead) => sum + getLeadContractValueNumber(lead),
      0,
    );

    return formatMoneyValue(total);
  }

  if (mode === "averageConfidence") {
    const values = leads
      .map((lead) => Math.max(0, Math.min(5, Number(lead.closeConfidence || 0))))
      .filter((value) => value > 0);

    if (values.length === 0) return "0/5";

    const average = values.reduce((sum, value) => sum + value, 0) / values.length;

    return `${average.toFixed(1)}/5`;
  }

  if (mode === "highestValue") {
    const highest = Math.max(
      0,
      ...leads.map((lead) => getLeadContractValueNumber(lead)),
    );

    return formatMoneyValue(highest);
  }

  return "+ Add calculation";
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

function getLeadOwnerName(lead: OutreachLead) {
  return (
    cleanText(lead.assignedTo) ||
    cleanText(lead.contactName) ||
    "Unassigned"
  );
}

function getLeadConfidenceBand(value?: number | null): ConfidenceFilter {
  const confidence = Math.max(0, Math.min(5, Number(value || 0)));

  if (!confidence) return "None";
  if (confidence >= 4) return "High";
  if (confidence >= 2) return "Medium";
  return "Low";
}

function getPriorityStyle(lead: OutreachLead): React.CSSProperties {
  const priority = cleanText(lead.priority).toLowerCase();

  if (priority === "high") {
    return {
      backgroundColor: TAG_COLORS[4],
      color: TAG_TEXT_COLORS[4],
    };
  }

  if (priority === "medium") {
    return {
      backgroundColor: TAG_COLORS[6],
      color: TAG_TEXT_COLORS[6],
    };
  }

  if (priority === "low") {
    return {
      backgroundColor: TAG_COLORS[2],
      color: TAG_TEXT_COLORS[2],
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
                      className="mt-2 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium"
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
          <span className="flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-full border border-[#DADADA] text-[9px] text-[#777]">
            $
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
              className="inline-flex h-[20px] items-center rounded-[5px] px-2 text-[10.5px] font-semibold"
              style={SOURCE_TAG_STYLES[lead.source]}
            >
              {lead.source}
            </span>

            {lead.priority ? (
              <span
                className="inline-flex h-[20px] items-center rounded-[5px] px-2 text-[10.5px] font-semibold"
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
        "group relative select-none rounded-[10px] border border-[#E9E9E9] bg-white p-[10px] shadow-[0_1px_2px_rgba(24,25,37,0.04)] transition-[border-color,box-shadow,opacity] hover:border-[#D9D9D9] hover:shadow-[0_3px_10px_rgba(24,25,37,0.07)]",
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
        <span className="min-w-0 truncate text-[13px] font-medium leading-5 text-[#2F2F35] underline decoration-[#D8D8D8] underline-offset-[3px]">
          {lead.company || lead.name}
        </span>
      </div>

      <div className="mt-3 space-y-2 text-[12px] font-medium text-[#4B4B55]">
        <div className="flex items-center gap-2">
          <span className="flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-full border border-[#DADADA] text-[9px] text-[#777]">
            $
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
              className="inline-flex h-[20px] items-center rounded-[5px] px-2 text-[10.5px] font-semibold"
              style={SOURCE_TAG_STYLES[lead.source]}
            >
              {lead.source}
            </span>

            {lead.priority ? (
              <span
                className="inline-flex h-[20px] items-center rounded-[5px] px-2 text-[10.5px] font-semibold"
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
  const actionsDisabled = !listId || listId === "sales";

  return (
    <motion.div
      initial={{ opacity: 0, y: -6, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -6, scale: 0.98 }}
      transition={{ duration: 0.12 }}
      className="absolute right-0 top-[38px] z-[120] w-[260px] overflow-visible rounded-[12px] border border-[#E8E8E8] bg-white py-1.5 shadow-[0_14px_40px_rgba(24,25,37,0.12),0_1px_2px_rgba(24,25,37,0.06)]"
    >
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
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: stage.dot }}
                  />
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
                    <span className="rounded-[6px] bg-[#F3F3F3] px-2 py-1 text-[11px] font-semibold text-[#777]">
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
  activeSource,
  activePriority,
  activeConfidence,
  activeOwner,
  ownerOptions,
  activeCount,
  onSelectSource,
  onSelectPriority,
  onSelectConfidence,
  onSelectOwner,
  onClear,
  onClose,
}: {
  activeSource: Source | "All";
  activePriority: PriorityFilter;
  activeConfidence: ConfidenceFilter;
  activeOwner: OwnerFilter;
  ownerOptions: string[];
  activeCount: number;
  onSelectSource: (source: Source | "All") => void;
  onSelectPriority: (priority: PriorityFilter) => void;
  onSelectConfidence: (confidence: ConfidenceFilter) => void;
  onSelectOwner: (owner: OwnerFilter) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const sourceItems: Array<Source | "All"> = ["All", ...SOURCES];
  const ownerItems: OwnerFilter[] = ["All", ...ownerOptions];

  const activePillStyle: React.CSSProperties = {
    backgroundColor: "#FFFFFF",
    color: "#2F2F35",
    border: "1.5px solid #E5E5E5",
    boxShadow: "0 1px 0 rgba(24,25,37,0.015)",
  };

  const inactiveAllPillStyle: React.CSSProperties = {
    backgroundColor: "#F5F5F5",
    color: "#555",
    border: "1px solid transparent",
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: -6, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -6, scale: 0.98 }}
      transition={{ duration: 0.12 }}
      className="absolute right-0 top-[34px] z-[140] w-[286px] overflow-hidden rounded-[12px] border border-[#E8E8E8] bg-white py-1.5 shadow-[0_14px_40px_rgba(24,25,37,0.12),0_1px_2px_rgba(24,25,37,0.06)]"
    >
      <div className="flex items-center justify-between px-3 pb-1.5 pt-1">
        <div className="min-w-0">
          <p className="text-[12px] font-semibold text-[#2F2F35]">Filters</p>
          <p className="mt-0.5 text-[11px] font-medium text-[#999]">
            {activeCount > 0 ? `${activeCount} active` : "Show matching leads"}
          </p>
        </div>

        <div className="flex items-center gap-1">
          {activeCount > 0 ? (
            <button
              type="button"
              onClick={onClear}
              className="h-6 rounded-[6px] px-2 text-[11px] font-semibold text-[#8677FF] hover:bg-[#F5F3FF]"
            >
              Clear
            </button>
          ) : null}

          <button
            type="button"
            onClick={onClose}
            className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#999] hover:bg-[#F7F7F7] hover:text-[#111]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="my-1 h-px bg-[#EFEFEF]" />

      <div className="px-2 py-1">
        <p className="mb-1 px-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#B4B4B4]">
          Source
        </p>

        <div className="flex flex-wrap gap-1.5">
          {sourceItems.map((item) => {
            const active = activeSource === item;

            return (
              <button
                key={item}
                type="button"
                onClick={() => onSelectSource(item)}
                className="inline-flex h-[25px] items-center gap-1 rounded-[6px] px-2 text-[11px] font-semibold transition hover:opacity-90"
                style={
                  active
                    ? activePillStyle
                    : item === "All"
                      ? inactiveAllPillStyle
                      : SOURCE_TAG_STYLES[item]
                }
              >
                {item}
                {active ? <Check className="h-3 w-3" /> : null}
              </button>
            );
          })}
        </div>
      </div>

      <div className="my-1 h-px bg-[#EFEFEF]" />

      <div className="px-2 py-1">
        <p className="mb-1 px-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#B4B4B4]">
          Priority
        </p>

        <div className="grid grid-cols-4 gap-1">
          {PRIORITY_FILTERS.map((priority, index) => {
            const active = activePriority === priority;

            return (
              <button
                key={priority}
                type="button"
                onClick={() => onSelectPriority(priority)}
                className="flex h-[28px] items-center justify-center rounded-[7px] px-2 text-[11px] font-semibold transition hover:opacity-90"
                style={
                  active
                    ? activePillStyle
                    : priority === "All"
                      ? inactiveAllPillStyle
                      : getTagStyle(priority, index)
                }
              >
                {priority}
              </button>
            );
          })}
        </div>
      </div>

      <div className="my-1 h-px bg-[#EFEFEF]" />

      <div className="px-2 py-1">
        <p className="mb-1 px-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#B4B4B4]">
          Deal confidence
        </p>

        <div className="grid grid-cols-5 gap-1">
          {CONFIDENCE_FILTERS.map((confidence) => {
            const active = activeConfidence === confidence;

            return (
              <button
                key={confidence}
                type="button"
                onClick={() => onSelectConfidence(confidence)}
                className="flex h-[28px] items-center justify-center rounded-[7px] px-1.5 text-[11px] font-semibold transition hover:opacity-90"
                style={active ? activePillStyle : inactiveAllPillStyle}
              >
                {confidence}
              </button>
            );
          })}
        </div>
      </div>

      <div className="my-1 h-px bg-[#EFEFEF]" />

      <div className="px-2 py-1">
        <p className="mb-1 px-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#B4B4B4]">
          Owner
        </p>

        <div className="hide-scrollbar max-h-[128px] overflow-y-auto">
          {ownerItems.map((owner) => {
            const active = activeOwner === owner;

            return (
              <button
                key={owner}
                type="button"
                onClick={() => onSelectOwner(owner)}
                className="flex h-[32px] w-full items-center gap-2 rounded-[7px] px-2 text-left text-[12px] font-medium transition hover:bg-[#F7F7F7]"
                style={active ? activePillStyle : undefined}
              >
                <span
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold"
                  style={{
                    backgroundColor: "#F1F1F3",
                    color: "#777",
                  }}
                >
                  {owner === "All" ? "*" : owner.slice(0, 1).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1 truncate">{owner}</span>
                {active ? <Check className="h-3.5 w-3.5 text-[#999]" /> : null}
              </button>
            );
          })}
        </div>
      </div>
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
        "flex min-h-full min-w-0 flex-col border-r border-[#F2F2F2] px-3 py-3 transition-colors duration-150 last:border-r-0",
        isDragOver ? "bg-[#FAFAFF] ring-1 ring-inset ring-[#DAD7FF]" : "bg-white",
      ].join(" ")}
    >
      <div className="mb-3 flex h-[28px] items-center justify-between px-1">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="h-[9px] w-[9px] shrink-0 rounded-full"
            style={{ backgroundColor: stage.dot }}
          />
          <span className="truncate text-[13px] font-semibold text-[#2F2F35]">
            {stage.label}
          </span>
          <span className="flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-[#F2F2F2] px-1 text-[10px] font-semibold text-[#8A8A8F]">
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
        className="mb-3 flex h-[32px] items-center gap-2 rounded-[8px] px-1 text-left text-[13px] font-medium text-[#777] hover:bg-[#F7F7F7] hover:text-[#333]"
      >
        <Plus className="h-3.5 w-3.5 text-[#9A9AA3]" />
        Add to List
      </button>

      <div className="flex flex-col gap-2 pb-4">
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
        className="sticky bottom-0 mt-auto shrink-0 border-t border-[#F1F1F1] bg-white"
      >
        <div className="relative">
          <AnimatePresence>
            {calculationMenuOpen ? (
              <motion.div
                initial={{ opacity: 0, y: 6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 6, scale: 0.98 }}
                transition={{ duration: 0.12 }}
                className="absolute bottom-[38px] left-1/2 z-[80] w-[224px] -translate-x-1/2 overflow-hidden rounded-[12px] border border-[#E8E8E8] bg-white py-1.5 shadow-[0_14px_40px_rgba(24,25,37,0.12),0_1px_2px_rgba(24,25,37,0.06)]"
              >
                <div className="px-3 pb-1.5 pt-1 text-[12px] font-semibold text-[#2F2F35]">
                  Add calculation
                </div>

                {CALCULATION_OPTIONS.map((option) => {
                  const active = calculationMode === option.mode;

                  return (
                    <button
                      key={option.mode}
                      type="button"
                      onClick={() => {
                        onSelectCalculation(stage.id, option.mode);
                        setCalculationMenuOpen(false);
                      }}
                      className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-[#F7F7F7]"
                    >
                      <span
                        className={[
                          "flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border text-[10px]",
                          active
                            ? "border-[#8677FF] bg-[#8677FF] text-white"
                            : "border-[#E2E2E2] bg-white text-transparent",
                        ].join(" ")}
                      >
                        ✓
                      </span>

                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium text-[#2F2F35]">
                          {option.label}
                        </span>
                        <span className="block truncate text-[11px] font-medium text-[#999]">
                          {option.description}
                        </span>
                      </span>
                    </button>
                  );
                })}

                {hasCalculation ? (
                  <>
                    <div className="my-1 h-px bg-[#EFEFEF]" />
                    <button
                      type="button"
                      onClick={() => {
                        onSelectCalculation(stage.id, "none");
                        setCalculationMenuOpen(false);
                      }}
                      className="flex h-[34px] w-full items-center gap-2.5 px-3 text-left text-[13px] font-medium text-[#D04545] hover:bg-[#FFF5F5]"
                    >
                      Clear calculation
                    </button>
                  </>
                ) : null}
              </motion.div>
            ) : null}
          </AnimatePresence>

          <button
            type="button"
            onClick={() => setCalculationMenuOpen((open) => !open)}
            className={[
              "flex h-[36px] w-full items-center justify-center gap-2 px-2 text-[12px] font-medium transition-colors",
              hasCalculation
                ? "text-[#666] hover:bg-[#FAFAFA] hover:text-[#181925]"
                : "text-[#9A9AA3] hover:text-[#4F3BF4]",
            ].join(" ")}
          >
            {hasCalculation ? (
              <>
                <span className="truncate">{calculationLabel}</span>
                <span className="truncate font-semibold text-[#181925]">
                  {calculationResult}
                </span>
              </>
            ) : (
              "+ Add calculation"
            )}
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
    <div className="flex min-h-full min-w-0 flex-col border-r border-[#F2F2F2] bg-white px-3 py-3 last:border-r-0">
      <div className="mb-3 flex h-[28px] items-center justify-between px-1">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="h-[9px] w-[9px] shrink-0 rounded-full"
            style={{ backgroundColor: stage.dot }}
          />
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

      <div className="mb-3 flex h-[32px] items-center gap-2 rounded-[8px] px-1 text-[13px] font-medium text-[#B8B8BE]">
        <Plus className="h-3.5 w-3.5 text-[#C9C9CF]" />
        Add to List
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

      <div className="sticky bottom-0 mt-auto flex h-[36px] shrink-0 items-center justify-center border-t border-[#F1F1F1] bg-white text-[12px] font-medium text-[#C0C0C6]">
        + Add calculation
      </div>
    </div>
  );
}

const SETUP_KEY = "bantico:outreach:setup";

export default function OutreachPage() {
  const scope = useBanticoScope() as any;
  const searchParams = useSearchParams();
  const router = useRouter();

  const ownerUidForReads =
    scope?.ownerUidForReads ||
    scope?.ownerUid ||
    searchParams.get("ownerUidForReads") ||
    searchParams.get("ownerUid") ||
    "";

  const selectedOutreachListId =
    cleanText(searchParams.get("outreachListId") || searchParams.get("listId")) ||
    "sales";

  const projectId =
    cleanText(
      scope?.projectIdForReads ||
        scope?.projectId ||
        searchParams.get("projectIdForReads") ||
        searchParams.get("projectId"),
    ) || "";

  const [leads, setLeads] = useState<OutreachLead[]>([]);
  const [outreachList, setOutreachList] =
    useState<OutreachListDoc>(DEFAULT_OUTREACH_LIST);
  const [outreachListLoaded, setOutreachListLoaded] = useState(false);
  const [outreachListExists, setOutreachListExists] = useState(false);
  const [leadsLoaded, setLeadsLoaded] = useState(false);
  const [demoContacts, setDemoContacts] =
    useState<OutreachLead[]>(FAKE_CONTACTS);
  const [selectedLead, setSelectedLead] = useState<OutreachLead | null>(null);
  const [addLeadStage, setAddLeadStage] = useState<Stage | null>(null);
  const [showTemplates, setShowTemplates] = useState(false);
  const [activeDrag, setActiveDrag] = useState<ActiveLeadDrag | null>(null);
  const [dragOverColumn, setDragOverColumn] =
    useState<PipelineStageColumn | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [sourceFilter, setSourceFilter] = useState<Source | "All">("All");
  const [priorityFilter, setPriorityFilter] = useState<PriorityFilter>("All");
  const [confidenceFilter, setConfidenceFilter] =
    useState<ConfidenceFilter>("All");
  const [ownerFilter, setOwnerFilter] = useState<OwnerFilter>("All");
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

  const listSettingsRef = useRef<HTMLDivElement>(null);
  const stageComposerRef = useRef<HTMLDivElement>(null);
  const toolbarFilterRef = useRef<HTMLDivElement>(null);
  const sortMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const done =
      typeof window !== "undefined" && localStorage.getItem(SETUP_KEY);

    if (!done && selectedOutreachListId === "sales") {
      setShowTemplates(true);
      return;
    }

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
    setOutreachListLoaded(false);
    setOutreachListExists(false);

    if (!ownerUidForReads || !selectedOutreachListId) {
      setOutreachList(DEFAULT_OUTREACH_LIST);
      setOutreachListLoaded(true);
      return;
    }

    if (selectedOutreachListId === "sales") {
      setOutreachList(DEFAULT_OUTREACH_LIST);
      setOutreachListExists(false);
      setOutreachListLoaded(true);
      return;
    }

    if (!projectId) {
      setOutreachList({
        ...DEFAULT_OUTREACH_LIST,
        id: selectedOutreachListId,
        name: "Outreach",
      });
      setOutreachListLoaded(true);
      return;
    }

    const listRef = doc(
      db,
      "businesses",
      ownerUidForReads,
      "Projects",
      projectId,
      "OutreachLists",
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
            name: "Outreach",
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
          name: "Outreach",
        });
      },
    );

    return () => unsubscribe();
  }, [ownerUidForReads, projectId, selectedOutreachListId]);

  useEffect(() => {
    setIntegrations([]);

    if (
      !ownerUidForReads ||
      !projectId ||
      !selectedOutreachListId ||
      selectedOutreachListId === "sales"
    ) {
      return;
    }

    const integrationsRef = getListIntegrationsCollectionRef(
      ownerUidForReads,
      projectId,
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
  }, [ownerUidForReads, projectId, selectedOutreachListId]);

  const pipelineColumns = useMemo(() => {
    return buildPipelineColumnsFromList(outreachList);
  }, [outreachList]);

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

    if (!ownerUidForReads || !projectId || !selectedOutreachListId) {
      setLeads([]);
      setLeadsLoaded(true);
      return;
    }

    if (selectedOutreachListId === "sales") {
      setLeads([]);
      setLeadsLoaded(true);
      return;
    }

    const leadCollectionRef = getLeadCollectionRef(
      ownerUidForReads,
      projectId,
      selectedOutreachListId,
    );

    const q = query(leadCollectionRef, orderBy("createdAt", "desc"));

    const unsub = onSnapshot(
      q,
      (snap) => {
        setLeads(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<OutreachLead, "id">),
          }))
        );
        setLeadsLoaded(true);
      },
      () => {
        setLeads([]);
        setLeadsLoaded(true);
      }
    );

    return () => unsub();
  }, [ownerUidForReads, projectId, selectedOutreachListId]);

  function markSetupDone() {
    if (typeof window !== "undefined") {
      localStorage.setItem(SETUP_KEY, "1");
    }

    setShowTemplates(false);
  }

  const handleAddLead = useCallback(
    async (_stage: Stage, data: Omit<OutreachLead, "id" | "createdAt">) => {
      if (!ownerUidForReads || !projectId || !selectedOutreachListId) return;

      const leadCollectionRef = getLeadCollectionRef(
        ownerUidForReads,
        projectId,
        selectedOutreachListId,
      );

      await addDoc(leadCollectionRef, {
        ...data,
        outreachListId: selectedOutreachListId,
        ownerUid: ownerUidForReads,
        ownerUidForReads,
        projectId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    },
    [ownerUidForReads, projectId, selectedOutreachListId]
  );

  const openAddLeadModal = useCallback(
    (stage?: Stage) => {
      setAddLeadStage(stage || pipelineColumns[0]?.defaultStage || null);
    },
    [pipelineColumns],
  );

  useEffect(() => {
    if (!ownerUidForReads || !projectId || !selectedOutreachListId) return;
    if (selectedOutreachListId === "sales") return;
    if (!outreachListLoaded || !outreachListExists || !leadsLoaded) return;
    if (leads.length > 0 || addLeadStage) return;

    const autoOpenKey = `bantico:outreach:auto-add-lead:${ownerUidForReads}:${projectId}:${selectedOutreachListId}`;

    try {
      if (window.sessionStorage.getItem(autoOpenKey)) return;
      window.sessionStorage.setItem(autoOpenKey, "1");
    } catch {}

    openAddLeadModal(pipelineColumns[0]?.defaultStage);
  }, [
    addLeadStage,
    leads.length,
    leadsLoaded,
    openAddLeadModal,
    outreachListExists,
    outreachListLoaded,
    ownerUidForReads,
    pipelineColumns,
    projectId,
    selectedOutreachListId,
  ]);

  const handleUpdateLead = useCallback(
    async (id: string, data: Partial<OutreachLead>) => {
      if (id.startsWith("fake-")) {
        setDemoContacts((previous) =>
          previous.map((lead) => (lead.id === id ? { ...lead, ...data } : lead))
        );
        return;
      }

      if (!ownerUidForReads || !projectId || !selectedOutreachListId) return;

      const leadDocRef = getLeadDocRef(
        ownerUidForReads,
        projectId,
        selectedOutreachListId,
        id,
      );

      await updateDoc(leadDocRef, data);
    },
    [ownerUidForReads, projectId, selectedOutreachListId]
  );

  const handleDeleteLead = useCallback(
    async (id: string) => {
      if (id.startsWith("fake-")) {
        setDemoContacts((previous) => previous.filter((lead) => lead.id !== id));
        return;
      }

      if (!ownerUidForReads || !projectId || !selectedOutreachListId) return;

      const leadDocRef = getLeadDocRef(
        ownerUidForReads,
        projectId,
        selectedOutreachListId,
        id,
      );

      await deleteDoc(leadDocRef);
    },
    [ownerUidForReads, projectId, selectedOutreachListId]
  );

  const handleMoveLead = useCallback(
    async (id: string, stage: Stage) => {
      await handleUpdateLead(id, { stage });
    },
    [handleUpdateLead]
  );

  const pipelineDemoContacts = useMemo(() => {
    if (pipelineColumns.length === 0) return demoContacts;

    return demoContacts.map((lead, index) => {
      const existingColumn = pipelineColumns.find((column) =>
        column.stages.includes(lead.stage),
      );

      if (existingColumn) return lead;

      const targetColumn = pipelineColumns[index % pipelineColumns.length];

      return {
        ...lead,
        stage: targetColumn?.defaultStage || lead.stage,
      };
    });
  }, [demoContacts, pipelineColumns]);

  const boardIsLoading = !outreachListLoaded || !leadsLoaded;
  const hasRealLeads = !boardIsLoading && leads.length > 0;
  const displayContacts = boardIsLoading
    ? []
    : hasRealLeads
      ? leads
      : pipelineDemoContacts;

  const ownerOptions = useMemo(() => {
    return Array.from(
      new Set(
        displayContacts
          .map((lead) => getLeadOwnerName(lead))
          .filter((owner) => owner && owner !== "Unassigned"),
      ),
    ).sort((a, b) => a.localeCompare(b));
  }, [displayContacts]);

  useEffect(() => {
    if (ownerFilter === "All") return;

    if (!ownerOptions.includes(ownerFilter)) {
      setOwnerFilter("All");
    }
  }, [ownerFilter, ownerOptions]);

  const activeFilterCount = [
    sourceFilter !== "All",
    priorityFilter !== "All",
    confidenceFilter !== "All",
    ownerFilter !== "All",
  ].filter(Boolean).length;

  const filterButtonLabel =
    activeFilterCount === 0
      ? "Filter"
      : activeFilterCount === 1
        ? "1 filter"
        : `${activeFilterCount} filters`;

  function clearFilters() {
    setSourceFilter("All");
    setPriorityFilter("All");
    setConfidenceFilter("All");
    setOwnerFilter("All");
  }

  const filteredContacts = useMemo(() => {
    const q = search.trim().toLowerCase();

    const nextContacts = displayContacts.filter((lead) => {
      const matchesSource = sourceFilter === "All" || lead.source === sourceFilter;
      const matchesPriority =
        priorityFilter === "All" || cleanText(lead.priority) === priorityFilter;
      const matchesConfidence =
        confidenceFilter === "All" ||
        getLeadConfidenceBand(lead.closeConfidence) === confidenceFilter;
      const matchesOwner =
        ownerFilter === "All" || getLeadOwnerName(lead) === ownerFilter;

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
          lead.notes,
        ]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(q));

      return (
        matchesSource &&
        matchesPriority &&
        matchesConfidence &&
        matchesOwner &&
        matchesSearch
      );
    });

    return [...nextContacts].sort((a, b) => {
      if (sortMode === "Company") {
        return (a.company || a.name).localeCompare(b.company || b.name);
      }

      if (sortMode === "Contract value") {
        return getLeadContractValueNumber(b) - getLeadContractValueNumber(a);
      }

      if (sortMode === "Confidence") {
        return Number(b.closeConfidence || 0) - Number(a.closeConfidence || 0);
      }

      return getLeadLastContactedSortValue(b) - getLeadLastContactedSortValue(a);
    });
  }, [
    confidenceFilter,
    displayContacts,
    ownerFilter,
    priorityFilter,
    search,
    sortMode,
    sourceFilter,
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

      setSelectedLead(null);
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

      if (leads.length > 0) {
        setLeads((previous) => applyLocalUpdates(previous));
      } else {
        setDemoContacts((previous) => applyLocalUpdates(previous));
      }

      if (!ownerUidForReads || !projectId || draggedLead.id.startsWith("fake-")) return;

      const batch = writeBatch(db);

      updates.forEach((update, id) => {
        if (id.startsWith("fake-")) return;

        batch.update(
          getLeadDocRef(ownerUidForReads, projectId, selectedOutreachListId, id),
          {
            ...update,
            updatedAt: serverTimestamp(),
          },
        );
      });

      await batch.commit();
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

  function buildCurrentOutreachHref(nextOutreachListId?: string | null) {
    const params = new URLSearchParams(searchParams.toString());

    if (ownerUidForReads) {
      params.set("ownerUid", ownerUidForReads);
      params.set("ownerUidForReads", ownerUidForReads);
    }

    if (projectId) {
      params.set("projectId", projectId);
      params.set("projectIdForReads", projectId);
    }

    if (nextOutreachListId) {
      params.set("outreachListId", nextOutreachListId);
      params.set("view", "detail");
    } else {
      params.delete("outreachListId");
      params.delete("listId");
      params.delete("view");
    }

    const queryString = params.toString();

    return queryString ? `/outreach?${queryString}` : "/outreach";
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

    if (!name || !ownerUidForReads || !projectId || !selectedOutreachListId) return;
    if (selectedOutreachListId === "sales" || savingListSettings) return;

    setSavingListSettings(true);

    try {
      await setDoc(
        getOutreachListDocRef(ownerUidForReads, projectId, selectedOutreachListId),
        {
          name,
          title: name,
          listName: name,
          emoji,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      setListDialogMode(null);
    } catch (error) {
      console.error("Failed to save list settings:", error);
    } finally {
      setSavingListSettings(false);
    }
  }

  async function handleDuplicateList() {
    if (!ownerUidForReads || !projectId || !selectedOutreachListId) return;
    if (selectedOutreachListId === "sales" || duplicatingList) return;

    setDuplicatingList(true);
    setListSettingsOpen(false);

    try {
      const newListRef = doc(getOutreachListCollectionRef(ownerUidForReads, projectId));
      const now = serverTimestamp();
      const currentStages = normalizeStageDocs(outreachList);
      const duplicatedName = `${outreachListTitle} copy`;
      const batch = writeBatch(db);

      batch.set(newListRef, {
        id: newListRef.id,
        name: duplicatedName,
        title: duplicatedName,
        listName: duplicatedName,
        emoji: outreachListEmoji,
        type: "outreach_list",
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
        businessId: ownerUidForReads,
        workspaceId: ownerUidForReads,
        projectId,
        firestorePath: `businesses/${ownerUidForReads}/Projects/${projectId}/OutreachLists/${newListRef.id}`,
        active: true,
        archived: false,
        deleted: false,
        createdAt: now,
        updatedAt: now,
      });

      currentStages.forEach((stage) => {
        const stageRef = doc(
          db,
          "businesses",
          ownerUidForReads,
          "Projects",
          projectId,
          "OutreachLists",
          newListRef.id,
          "Stages",
          stage.id,
        );

        batch.set(stageRef, {
          ...stage,
          outreachListId: newListRef.id,
          ownerUid: ownerUidForReads,
          ownerUidForReads,
          projectId,
          createdAt: now,
          updatedAt: now,
        });
      });

      await batch.commit();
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
    if (!ownerUidForReads || !projectId || !selectedOutreachListId) return;
    if (selectedOutreachListId === "sales" || savingSlackIntegration) return;

    setSavingSlackIntegration(true);

    try {
      const cleanChannel = cleanText(values.channel) || "#sales";
      const cleanWebhookUrl = cleanText(values.webhookUrl);
      const integrationRef = getListIntegrationDocRef(
        ownerUidForReads,
        projectId,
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
          projectId,
          outreachListId: selectedOutreachListId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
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
    if (selectedOutreachListId === "sales" || deletingList) return;

    setDeletingList(true);

    try {
      await setDoc(
        getOutreachListDocRef(ownerUidForReads, projectId, selectedOutreachListId),
        {
          active: false,
          archived: true,
          deleted: true,
          deletedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      setListDialogMode(null);
      setListSettingsOpen(false);
      router.push(buildCurrentOutreachHref(null));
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

    if (!ownerUidForReads || !projectId || !selectedOutreachListId) return;
    if (selectedOutreachListId === "sales") return;

    try {
      await setDoc(
        getOutreachListDocRef(ownerUidForReads, projectId, selectedOutreachListId),
        {
          columnCalculations: nextCalculations,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    } catch (error) {
      console.error("Failed to save column calculation:", error);
    }
  }

  async function handleCreateStage() {
    const name = newStageName.trim();

    if (!name || !ownerUidForReads || !projectId || !selectedOutreachListId || creatingStage) return;

    setCreatingStage(true);

    try {
      const currentStages = normalizeStageDocs(outreachList);
      const nextStage = {
        id: slugifyStage(name),
        name,
        label: name,
        dot: STAGE_DOT_COLORS[currentStages.length % STAGE_DOT_COLORS.length],
        order: currentStages.length,
      };

      const listRef = doc(
        db,
        "businesses",
        ownerUidForReads,
        "Projects",
        projectId,
        "OutreachLists",
        selectedOutreachListId,
      );

      await setDoc(
        listRef,
        {
          name: outreachListTitle,
          emoji: outreachListEmoji,
          type: "outreach_list",
          active: true,
          archived: false,
          deleted: false,
          defaultView: "pipeline",
          stages: [...currentStages, nextStage],
          updatedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
        },
        { merge: true },
      );

      setNewStageName("");
      setStageComposerOpen(false);
    } catch (error) {
      console.error("Failed to create pipeline stage:", error);
    } finally {
      setCreatingStage(false);
    }
  }

  return (
    <div
      className={[
        "bantico-campaigns-shell relative h-full min-h-0 w-full overflow-hidden rounded-[18px] border border-[#F7F7F7] bg-white text-[var(--fg-3)] antialiased shadow-none",
        "[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
      ].join(" ")}
      style={
        {
          fontFamily:
            '"OpenRunde","Inter",ui-sans-serif,system-ui,sans-serif',
          letterSpacing: "-0.02em",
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
          --fg-a1: #0000004d;
          --fg-a2: #0006;
          --fg-a3: #0009;
          --fg-a4: #181925e0;
          --brand: #4f3bf4;
          --brand-soft: #e8e5ff;
          --brand-ring: #c9c2ff;
        }

        html,
        body {
          background: var(--background);
          color: var(--fg-3);
          font-family:
            OpenRunde, "Open Runde", Inter, ui-sans-serif, system-ui,
            sans-serif;
          letter-spacing: -0.02em;
        }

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
          title="Add lead"
          onClose={() => setAddLeadStage(null)}
          onSave={handleAddLead}
        />

        <div className="flex items-center justify-between border-b border-[#EBEBEB] bg-white px-6 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <GamepadDirectional
              className="h-[18px] w-[18px] text-[#111]"
              strokeWidth={2}
            />

            <div className="min-w-0">
              <h1 className="flex items-center gap-1.5 text-[15px] font-semibold tracking-[-0.01em] text-[#111]">
                <span>{outreachListEmoji}</span>
                <span>{outreachListTitle}</span>
              </h1>
              <p className="mt-0.5 text-[12px] font-medium text-[#999]">
                {filteredContacts.length} contacts
              </p>
            </div>

          </div>

          <div className="flex items-center gap-2">
            <div ref={stageComposerRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setFilterMenuOpen(null);
                  setSortMenuOpen(false);
                  setStageComposerOpen((open) => !open);
                }}
                className="flex items-center gap-1.5 rounded-[8px] border border-[#EBEBEB] bg-white px-3 py-1.5 text-[12px] font-medium text-[#666] hover:bg-[#F7F7F7]"
              >
                <Plus className="h-3.5 w-3.5" />
                Add stage
              </button>

              <AnimatePresence>
                {stageComposerOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: -6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.98 }}
                    transition={{ duration: 0.12 }}
                    className="absolute right-0 top-[38px] z-[130] w-[250px] rounded-[12px] border border-[#E8E8E8] bg-white p-3 shadow-[0_14px_40px_rgba(24,25,37,0.12),0_1px_2px_rgba(24,25,37,0.06)]"
                  >
                    <p className="mb-2 text-[12px] font-semibold text-[#2F2F35]">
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
                      className="h-9 w-full rounded-[9px] border border-[#E5E5E5] px-2.5 text-[13px] font-medium text-[#111] outline-none placeholder:text-[#A8A8A8] focus:border-[#8677FF] focus:ring-2 focus:ring-[#DAD9FC]"
                    />
                    <button
                      type="button"
                      disabled={!newStageName.trim() || creatingStage}
                      onClick={() => void handleCreateStage()}
                      className="mt-2 h-8 w-full rounded-[8px] bg-[#8677FF] px-3 text-[12px] font-semibold text-white hover:bg-[#5B48F5] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {creatingStage ? "Adding…" : "Add stage"}
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <button
              onClick={() => {
                setFilterMenuOpen(null);
                setSortMenuOpen(false);
                setStageComposerOpen(false);
                openAddLeadModal(pipelineColumns[0]?.defaultStage);
              }}
              className="flex items-center gap-1.5 rounded-[8px] bg-[#8677FF] px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-[#5B48F5] active:scale-[0.98]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Lead
            </button>

            <div ref={listSettingsRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setFilterMenuOpen(null);
                  setSortMenuOpen(false);
                  setStageComposerOpen(false);
                  setListSettingsOpen((open) => !open);
                }}
                className={[
                  "flex h-[30px] w-[30px] items-center justify-center rounded-[8px] text-[#777] hover:bg-[#F3F3F3] hover:text-[#181925]",
                  listSettingsOpen ? "bg-[#F3F3F3] text-[#181925]" : "",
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

        <div className="flex items-center justify-between border-b border-[#EBEBEB] bg-white px-6 py-2">
          <div className="flex h-[32px] w-[310px] items-center gap-2 rounded-[8px] bg-[#F7F7F7] px-3">
            <Search className="h-3.5 w-3.5 text-[#999]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search contacts..."
              className="h-full flex-1 bg-transparent text-[13px] font-medium text-[#111] outline-none placeholder:text-[#A8A8A8]"
            />
          </div>

          <div className="flex items-center gap-2">
            <div ref={sortMenuRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setFilterMenuOpen(null);
                  setSortMenuOpen((open) => !open);
                }}
                className={[
                  "flex items-center gap-1 rounded-[7px] px-2 py-1 text-[12px] font-medium text-[#666] hover:bg-[#F7F7F7]",
                  sortMenuOpen ? "bg-[#F5F3FF] text-[#181925]" : "",
                ].join(" ")}
              >
                <span className="text-[#999]">↕</span>
                Sorted by {sortMode}
                <ChevronDown className="h-3 w-3 text-[#999]" />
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

            <div ref={toolbarFilterRef} className="relative">
              <button
                type="button"
                onClick={() =>
                  setFilterMenuOpen((open) =>
                    open === "toolbar" ? null : "toolbar",
                  )
                }
                className={[
                  "flex items-center gap-1 rounded-[7px] px-2 py-1 text-[12px] font-medium text-[#666] hover:bg-[#F7F7F7]",
                  filterMenuOpen === "toolbar" || activeFilterCount > 0
                    ? "bg-[#F5F3FF] text-[#181925]"
                    : "",
                ].join(" ")}
              >
                <Filter className="h-3 w-3 text-[#999]" />
                {filterButtonLabel}
              </button>

              <AnimatePresence>
                {filterMenuOpen === "toolbar" ? (
                  <FilterMenu
                    activeSource={sourceFilter}
                    activePriority={priorityFilter}
                    activeConfidence={confidenceFilter}
                    activeOwner={ownerFilter}
                    ownerOptions={ownerOptions}
                    activeCount={activeFilterCount}
                    onSelectSource={setSourceFilter}
                    onSelectPriority={setPriorityFilter}
                    onSelectConfidence={setConfidenceFilter}
                    onSelectOwner={setOwnerFilter}
                    onClear={clearFilters}
                    onClose={() => setFilterMenuOpen(null)}
                  />
                ) : null}
              </AnimatePresence>
            </div>
          </div>
        </div>

        <div
          className="hide-scrollbar min-h-0 flex-1 overflow-x-auto overflow-y-auto bg-white px-3 py-0"
        >
          <div
            className="grid min-h-full"
            style={{
              gridTemplateColumns:
                pipelineColumns.length <= 4
                  ? `repeat(${pipelineColumns.length}, minmax(0, 1fr))`
                  : `repeat(${pipelineColumns.length}, minmax(280px, 1fr))`,
              minWidth:
                pipelineColumns.length <= 4
                  ? "100%"
                  : `${pipelineColumns.length * 280}px`,
            }}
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
                    onSelectLead={setSelectedLead}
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

        <OutreachCommentRightPanel
          open={Boolean(selectedLead)}
          lead={selectedLead}
          ownerUidForReads={ownerUidForReads}
          outreachListId={selectedOutreachListId}
          pipelineColumns={pipelineColumns}
          onClose={() => setSelectedLead(null)}
          onUpdate={(id, data) => void handleUpdateLead(id, data as Partial<OutreachLead>)}
          onDelete={(id) => void handleDeleteLead(id)}
        />
      </div>
    </div>
  );
}