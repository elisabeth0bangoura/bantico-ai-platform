"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useParams, useRouter, useSearchParams } from "next/navigation";

import { trackMixpanel } from "@/components/analytics/MixpanelAnalytics";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookmarkPlus,
  Building2,
  Calendar,
  Check,
  ChevronDown,
  Clock3,
  Download,
  Filter,
  ExternalLink,
  EyeOff,
  GripVertical,
  FileText,
  Globe2,
  Mail,
  MessageCircle,
  MoreHorizontal,
  PanelLeft,
  Plus,
  Rows3,
  Search,
  SlidersHorizontal,
  Star,
  Tag,
  UserRound,
  UsersRound,
  X,
  Zap,
} from "lucide-react";

type OpportunityIntent =
  | "High intent"
  | "Problem aware"
  | "Relevant"
  | "Unscored";

type Stage =
  | "New"
  | "Contacted"
  | "Replied"
  | "Interested"
  | "Qualified"
  | "Call booked"
  | "Customer"
  | "Unqualified";

type Person = {
  id: string;
  redditUsername: string;
  avatarUrl?: string;
  email?: string;
  whoTheyAre: string;
  stage: Stage;
  tags: string[];
  nextStep: string;
  lastInteraction: string;
  lastInteractionAtMs?: number;
  addedAtMs?: number;
  source: string;
  lastMessage: string;
  relationshipSummary?: string;
  aiMessageCount?: number;
  analysisLoading?: boolean;
  analysisError?: string;

  // Exact canonical workspace source IDs. These are carried into the detail
  // route so the detail page never has to guess which Firestore document
  // produced this visible row.
  relationshipDocumentId?: string;
  redditChatId?: string;

  // Opportunity Feed metadata. Relationships added from Opportunity Feed
  // keep this context so the exact same hover card can be rendered here.
  opportunityIntent?: OpportunityIntent;
  opportunityMatchScore?: number | null;
  opportunityReason?: string;
  latestEvidence?: string;
  latestEvidenceUrl?: string;
  evidenceCount?: number;
  trackedSearchNames?: string[];
  subreddit?: string;
  discoveredAtMs?: number;
};

type RelationshipCandidate = Person & {
  origin: "conversation" | "opportunity";
  sourceDocumentId: string;
  trackedSearchId?: string;
  discoveredAtMs?: number;
  contextLabel: string;
};

type ColumnKey =
  | "person"
  | "whoTheyAre"
  | "stage"
  | "tags"
  | "nextStep"
  | "lastInteraction"
  | "addedAt"
  | "source";

type EditableField =
  | "redditUsername"
  | "whoTheyAre"
  | "nextStep"
  | "lastInteraction"
  | "source";

type EditingCell = {
  id: string;
  field: EditableField | "stage" | "tags";
} | null;

type SortDirection = "asc" | "desc";

type ColumnSortState = {
  column: ColumnKey;
  direction: SortDirection;
} | null;

type ColumnMenuState = {
  column: ColumnKey;
  top: number;
  left: number;
} | null;

type AddColumnMenuState = {
  top: number;
  left: number;
} | null;

type PersonHoverCardState = {
  person: Person;
  top: number;
  left: number;
} | null;

type PersonDetailFocus = "notes" | "tasks" | "comments";


type RelationshipListView = "table" | "pipeline" | "watchlist";

type RelationshipListMeta = {
  id: string;
  name: string;
  view: RelationshipListView;
  type: string;
  recordType: string;
};

function cleanDemoListName(value: string) {
  const decoded = (() => {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  })();

  const cleaned = decoded
    .replace(/^demo[-_:]*/i, "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\d{10,}\b/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return "Relationship list";

  return cleaned
    .split(" ")
    .map((word) =>
      word.length > 0
        ? `${word[0].toUpperCase()}${word.slice(1)}`
        : word,
    )
    .join(" ");
}

function resolveDemoListView(
  listId: string,
  requested: RelationshipListView | null,
): RelationshipListView {
  if (requested) return requested;

  const normalized = listId.toLowerCase();

  if (normalized.includes("pipeline")) return "pipeline";
  if (normalized.includes("watchlist")) return "watchlist";

  return "table";
}

const COLUMN_STORAGE_KEY = "relationships-column-widths:v4";
const COLUMN_ORDER_STORAGE_KEY = "relationships-column-order:v2";
const HIDDEN_COLUMNS_STORAGE_KEY = "relationships-hidden-columns:v1";

function trackAppDemoRelationshipList(
  eventName: string,
  properties: Record<string, unknown> = {},
) {
  trackMixpanel(eventName, {
    surface: "demo",
    demo: true,
    demo_location: "app",
    demo_page: "relationships",
    ...properties,
  });
}

const DEFAULT_COLUMN_ORDER: ColumnKey[] = [
  "person",
  "whoTheyAre",
  "stage",
  "tags",
  "nextStep",
  "lastInteraction",
  "addedAt",
  "source",
];

const DEFAULT_HIDDEN_COLUMNS: ColumnKey[] = [];

const COLUMN_LABELS: Record<ColumnKey, string> = {
  person: "Person",
  whoTheyAre: "Who they are",
  stage: "Stage",
  tags: "Tags",
  nextStep: "Next step",
  lastInteraction: "Last interaction",
  addedAt: "Added",
  source: "Source",
};

const DEFAULT_COLUMN_WIDTHS: Record<ColumnKey, number> = {
  person: 250,
  whoTheyAre: 210,
  stage: 180,
  tags: 250,
  nextStep: 255,
  lastInteraction: 190,
  addedAt: 150,
  source: 170,
};

const MIN_COLUMN_WIDTHS: Record<ColumnKey, number> = {
  person: 190,
  whoTheyAre: 170,
  stage: 150,
  tags: 190,
  nextStep: 180,
  lastInteraction: 160,
  addedAt: 130,
  source: 140,
};

const STAGES: Stage[] = [
  "New",
  "Contacted",
  "Replied",
  "Interested",
  "Qualified",
  "Call booked",
  "Customer",
  "Unqualified",
];

const STAGE_RANK: Record<Stage, number> = {
  Unqualified: 0,
  New: 1,
  Contacted: 2,
  Replied: 3,
  Interested: 4,
  Qualified: 5,
  "Call booked": 6,
  Customer: 7,
};

const STAGE_PILL_STYLES: Record<Stage, string> = {
  New: "border-transparent bg-[#F1F1F3] text-[#66686C]",
  Contacted: "border-transparent bg-[#E2F4FB] text-[#176F91]",
  Replied: "border-transparent bg-[#E2F2FB] text-[#1768AE]",
  Interested: "border-transparent bg-[#FFF0D5] text-[#9A6200]",
  Qualified: "border-transparent bg-[#DDF7E7] text-[#18783A]",
  "Call booked": "border-transparent bg-[#D9F7F2] text-[#167A72]",
  Customer: "border-transparent bg-[#D9FAED] text-[#1E8262]",
  Unqualified: "border-transparent bg-[#FDE9E5] text-[#B04735]",
};

const INTENT_PILL_STYLES: Record<OpportunityIntent, string> = {
  "High intent": "border-transparent bg-[#F0E8FF] text-[#7B3FC3]",
  "Problem aware": "border-transparent bg-[#FFF0D5] text-[#9A6200]",
  Relevant: "border-transparent bg-[#E2F2FB] text-[#1768AE]",
  Unscored: "border-transparent bg-[#F1F1F3] text-[#66686C]",
};

const TAG_PILL_STYLES = [
  "border-transparent bg-[#F0E8FF] text-[#7B3FC3]",
  "border-transparent bg-[#FCE7F3] text-[#A33A78]",
  "border-transparent bg-[#FBE6EB] text-[#A33A59]",
  "border-transparent bg-[#FDE9E5] text-[#B04735]",
  "border-transparent bg-[#FCE9DF] text-[#B2552A]",
  "border-transparent bg-[#FCECDC] text-[#A45A08]",
  "border-transparent bg-[#FFF0D5] text-[#9A6200]",
  "border-transparent bg-[#FFF7C9] text-[#7B7100]",
  "border-transparent bg-[#EAF7CF] text-[#5F7F16]",
  "border-transparent bg-[#DFF6DE] text-[#2F7D3A]",
  "border-transparent bg-[#DDF7E7] text-[#18783A]",
  "border-transparent bg-[#D9F7F2] text-[#167A72]",
  "border-transparent bg-[#D9FAED] text-[#1E8262]",
  "border-transparent bg-[#DDF8FA] text-[#147C89]",
  "border-transparent bg-[#E2F4FB] text-[#176F91]",
  "border-transparent bg-[#E2F2FB] text-[#1768AE]",
  "border-transparent bg-[#E8F0FB] text-[#315FA8]",
  "border-transparent bg-[#E9F0FB] text-[#425DB7]",
  "border-transparent bg-[#EEEAFF] text-[#6652C7]",
  "border-transparent bg-[#F0EAFB] text-[#6546A8]",
] as const;

const NEUTRAL_TAG_PILL_STYLE =
  "border-transparent bg-[#F1F1F3] text-[#66686C]";

const DEMO_RELATIONSHIP_USERNAMES = [
  "saasoperator", "revopsfounder", "hrtechfounder", "cloudfounder_",
  "fintechbuilder", "productledceo", "securitysaas", "analyticsfounder",
  "legaltechceo", "workflowfounder", "aiopsfounder", "procurementceo",
  "crmfounderhq", "insurtechbuilder", "saasfinanceceo", "opsplatformfounder",
  "edtechoperator", "workflowai", "devopsceo", "verticalsaasowner",
  "dtcbrandowner", "skincareoperator", "homegoodsfounder", "petbrandco",
  "appareloperator", "supplementoperator", "coffeecommerce", "fashionbrandops",
  "furniturefounder", "beautybrandgrowth", "snackbrandowner", "travelgearco",
  "wellnesscommerce", "jewelryfounder", "fitnessbrandco", "homefitnessops",
  "kidsbrandowner", "outdoorbrandops", "b2bfounder", "devtoolfounder",
  "opssoftwareceo", "cybersecurityceo", "finopsfounder", "healthtechgrowth",
  "remoteworkceo", "paymentsfounder", "logisticsceo", "hrsoftwareceo",
  "recruitingtechfounder", "devsecopsfounder", "accountingsoftwareceo",
  "medtechgrowth", "marketplacesaas", "workflowopsceo",
] as const;

const DEMO_ROLES = [
  "Founder", "Marketer", "Business owner", "Founder", "Founder",
  "Founder", "Founder", "Marketer", "Founder", "Founder",
  "Founder", "Founder", "Founder", "Founder", "Founder",
  "Founder", "Founder", "Founder", "Founder", "Business owner",
] as const;

const DEMO_STAGE_SEQUENCE: Stage[] = [
  "New", "Contacted", "Replied", "Interested", "Qualified", "Call booked",
  "New", "Contacted", "Replied", "Interested", "Customer", "Qualified",
];

const DEMO_TAG_SETS = [
  ["SaaS", "B2B"], ["Paid acquisition", "Growth"], ["Demand gen", "B2B"],
  ["Cloud", "SaaS"], ["FinTech", "SaaS"], ["Product-led", "B2B"],
  ["Cybersecurity", "SaaS"], ["Analytics", "B2B"], ["LegalTech", "SaaS"],
  ["Automation", "SaaS"], ["AI", "B2B"], ["Procurement", "B2B"],
  ["CRM", "SaaS"], ["InsurTech", "B2B"], ["Finance", "SaaS"],
  ["Operations", "B2B"], ["EdTech", "SaaS"], ["AI", "Automation"],
  ["DevOps", "SaaS"], ["Vertical SaaS", "B2B"], ["E-commerce", "Beauty"],
  ["Skincare", "E-commerce"], ["Home goods", "E-commerce"], ["DTC", "Pet"],
  ["Fashion", "E-commerce"], ["Supplements", "DTC"], ["Coffee", "Subscriptions"],
  ["Fashion", "DTC"], ["Furniture", "E-commerce"], ["Beauty", "DTC"],
  ["Food & Beverage", "DTC"], ["Travel", "E-commerce"], ["Wellness", "DTC"],
  ["Jewelry", "E-commerce"], ["Fitness", "DTC"], ["Fitness", "E-commerce"],
  ["Kids", "DTC"], ["Outdoor", "E-commerce"], ["SEO", "B2B"],
  ["Developer tools", "Content"], ["Operations", "SaaS"], ["Cybersecurity", "SEO"],
  ["FinOps", "SEO"], ["HealthTech", "Content"], ["Remote work", "SaaS"],
  ["Payments", "FinTech"], ["Logistics", "B2B"], ["HR", "SaaS"],
  ["Recruiting", "SaaS"], ["DevSecOps", "Content"], ["Accounting", "SaaS"],
  ["MedTech", "B2B"], ["Marketplace", "SEO"], ["Workflow", "Content"],
] as const;

const DEMO_SEARCH_NAMES = [
  "SaaS founders looking for paid acquisition help",
  "Ecommerce brands looking for a Meta ads agency",
  "Founders looking for SEO or content partners",
] as const;

const DEMO_SUBREDDITS = [
  "r/SaaS", "r/PPC", "r/B2Bmarketing", "r/startups", "r/ecommerce", "r/DTC",
] as const;

function getRedditFallbackAvatar(username: string) {
  let hash = 0;

  for (const character of username) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  return `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${hash % 8}.png`;
}

function formatRelativeTime(timestamp: number, now = Date.now()) {
  if (!timestamp || !Number.isFinite(timestamp) || timestamp <= 0) return "—";

  const difference = Math.max(0, now - timestamp);
  const minutes = Math.floor(difference / 60_000);
  const hours = Math.floor(difference / 3_600_000);
  const days = Math.floor(difference / 86_400_000);

  if (minutes < 1) return "Now";
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days < 7) return `${days}d ago`;

  return `${Math.floor(days / 7)}w ago`;
}

function getLastInteractionDisplay(person: Person, now = Date.now()) {
  const timestamp = Number(person.lastInteractionAtMs || 0);
  return timestamp > 0 ? formatRelativeTime(timestamp, now) : "No interaction";
}

function getAddedDisplay(person: Person, now = Date.now()) {
  const timestamp = Number(person.addedAtMs || 0);
  return timestamp > 0 ? formatRelativeTime(timestamp, now) : "—";
}

function normalizeStage(value: unknown): Stage | undefined {
  const stored = readString(value).toLowerCase();

  const aliases: Record<string, Stage> = {
    new: "New",
    saved: "New",
    contacted: "Contacted",
    replied: "Replied",
    response: "Replied",
    "interested prospect": "Interested",
    interested: "Interested",
    "qualified lead": "Qualified",
    qualified: "Qualified",
    "call booked": "Call booked",
    "meeting booked": "Call booked",
    client: "Customer",
    customer: "Customer",
    unqualified: "Unqualified",
  };

  return aliases[stored];
}

function buildAllMockPeople(): Person[] {
  const now = Date.now();

  return DEMO_RELATIONSHIP_USERNAMES.map((redditUsername, index) => {
    const stage = DEMO_STAGE_SEQUENCE[index % DEMO_STAGE_SEQUENCE.length];
    const role = DEMO_ROLES[index % DEMO_ROLES.length];
    const tags = [...DEMO_TAG_SETS[index % DEMO_TAG_SETS.length]];
    const lastInteractionAtMs =
      now - ((index % 16) * 47 + 9) * 60_000;
    const addedAtMs = now - ((index % 23) + 1) * 86_400_000;
    const intent: OpportunityIntent =
      index % 9 < 5
        ? "High intent"
        : index % 9 < 7
          ? "Problem aware"
          : "Relevant";

    return {
      id: `demo-relationship-${redditUsername}`,
      relationshipDocumentId: encodeURIComponent(
        `reddit:${redditUsername.toLowerCase()}`,
      ),
      redditChatId: `demo-chat-${redditUsername}`,
      redditUsername,
      avatarUrl: getRedditFallbackAvatar(redditUsername),
      email:
        index % 3 === 0
          ? `${redditUsername}@example.com`
          : undefined,
      whoTheyAre: role,
      stage,
      tags,
      nextStep:
        stage === "Customer"
          ? "Maintain relationship"
          : stage === "Call booked"
            ? "Prepare for the call"
            : stage === "Qualified"
              ? "Send proposal and confirm scope"
              : stage === "Interested"
                ? "Reply with details and book a call"
                : stage === "Replied"
                  ? "Reply with a tailored recommendation"
                  : stage === "Contacted"
                    ? "Follow up in 2 days"
                    : "Review relationship",
      lastInteraction: formatRelativeTime(lastInteractionAtMs, now),
      lastInteractionAtMs,
      addedAtMs,
      source: "Reddit",
      lastMessage:
        index % 3 === 0
          ? "This is exactly the kind of help we're looking for. Can you send more details?"
          : index % 3 === 1
            ? "We're comparing a few options this week. What would the first step look like?"
            : "Thanks — happy to take a look. Could you send the audit outline?",
      relationshipSummary:
        `${role} with an active growth need discovered through Reddit. Recent activity shows a concrete buying or evaluation signal.`,
      aiMessageCount: 4 + (index % 9),
      analysisLoading: false,
      opportunityIntent: intent,
      opportunityMatchScore: Math.max(82, 99 - (index % 16)),
      opportunityReason:
        "The person is actively discussing a relevant business problem and has shown evidence of evaluating outside help.",
      latestEvidence:
        index % 2 === 0
          ? "Asked for recommendations and outside help"
          : "Replied positively and requested next steps",
      latestEvidenceUrl:
        `https://www.reddit.com/user/${encodeURIComponent(redditUsername)}/`,
      evidenceCount: 2 + (index % 4),
      trackedSearchNames: [
        DEMO_SEARCH_NAMES[index % DEMO_SEARCH_NAMES.length],
      ],
      subreddit: DEMO_SUBREDDITS[index % DEMO_SUBREDDITS.length],
      discoveredAtMs: addedAtMs - 2 * 60 * 60 * 1000,
    };
  });
}

const INITIAL_PEOPLE: Person[] = buildAllMockPeople();

function getDemoListStorageKey(listId: string) {
  return `bantico:demo-relationship-list:${listId || "default"}`;
}

function buildMockListPeople(listId: string): Person[] {
  const allPeople = buildAllMockPeople();
  const normalized = listId.toLowerCase();

  if (normalized.includes("high") && normalized.includes("intent")) {
    return allPeople.filter(
      (person) => person.opportunityIntent === "High intent",
    ).slice(0, 24);
  }

  if (normalized.includes("founder")) {
    return allPeople.filter((person) => person.whoTheyAre === "Founder").slice(0, 24);
  }

  if (normalized.includes("follow")) {
    return allPeople.filter((person) =>
      ["Contacted", "Replied", "Interested"].includes(person.stage),
    ).slice(0, 22);
  }

  if (normalized.includes("agency") || normalized.includes("prospect")) {
    return allPeople.filter((person) =>
      ["High intent", "Problem aware"].includes(
        person.opportunityIntent || "Unscored",
      ),
    ).slice(0, 22);
  }

  let hash = 0;
  for (const character of listId || "relationship-list") {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  const count = 18 + (hash % 7);
  const start = hash % allPeople.length;

  return Array.from({ length: count }, (_, offset) =>
    allPeople[(start + offset) % allPeople.length],
  );
}

function readMockListPeople(listId: string): Person[] {
  if (typeof window === "undefined") return buildMockListPeople(listId);

  try {
    const raw = window.sessionStorage.getItem(getDemoListStorageKey(listId));
    if (!raw) return buildMockListPeople(listId);

    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Person[]) : buildMockListPeople(listId);
  } catch {
    return buildMockListPeople(listId);
  }
}

function writeMockListPeople(listId: string, people: Person[]) {
  if (typeof window === "undefined" || !listId) return;

  try {
    window.sessionStorage.setItem(
      getDemoListStorageKey(listId),
      JSON.stringify(people),
    );
  } catch {
    // Demo persistence is optional.
  }
}

const MOCK_RELATIONSHIP_LISTS: RelationshipListMeta[] = [
  {
    id: "demo-high-intent",
    name: "High intent",
    view: "table",
    type: "relationships",
    recordType: "relationships",
  },
  {
    id: "demo-agency-prospects",
    name: "Agency prospects",
    view: "table",
    type: "relationships",
    recordType: "relationships",
  },
  {
    id: "demo-follow-up",
    name: "Follow-up",
    view: "table",
    type: "relationships",
    recordType: "relationships",
  },
  {
    id: "demo-founders",
    name: "Founders",
    view: "table",
    type: "relationships",
    recordType: "relationships",
  },
];

const MOCK_CANDIDATE_USERNAMES = [
  "growthfounderpro", "brandoperator", "saasmarketerhq", "communitybuilder",
  "recruitingfounder", "contentceo", "agencyownerpro", "founderops",
  "dtcgrowthlead", "salesledceo", "productmarketingpro", "startupoperator",
] as const;

function buildMockCandidates(): {
  conversations: RelationshipCandidate[];
  opportunities: RelationshipCandidate[];
} {
  const now = Date.now();

  const all = MOCK_CANDIDATE_USERNAMES.map((redditUsername, index) => {
    const origin = index % 2 === 0 ? "conversation" : "opportunity";
    const role =
      index % 4 === 0
        ? "Founder"
        : index % 4 === 1
          ? "Marketer"
          : index % 4 === 2
            ? "Business owner"
            : "Recruiter";

    return {
      id: `demo-candidate-${redditUsername}`,
      redditUsername,
      avatarUrl: getRedditFallbackAvatar(redditUsername),
      whoTheyAre: role,
      stage: "New" as Stage,
      tags:
        index % 3 === 0
          ? ["SaaS", "B2B"]
          : index % 3 === 1
            ? ["E-commerce", "Growth"]
            : ["Content", "Marketing"],
      nextStep: "Review relationship",
      lastInteraction:
        origin === "conversation" ? "1h ago" : "No interaction",
      lastInteractionAtMs:
        origin === "conversation" ? now - 60 * 60 * 1000 : 0,
      addedAtMs: 0,
      source: "Reddit",
      lastMessage:
        origin === "conversation"
          ? "Hey, I saw your post and wanted to ask a couple of questions."
          : "Looking for recommendations for outside help with growth.",
      origin,
      sourceDocumentId: `demo-source-${redditUsername}`,
      trackedSearchId:
        origin === "opportunity" ? `demo-search-${index % 3}` : undefined,
      discoveredAtMs: now - (index + 2) * 60 * 60 * 1000,
      contextLabel:
        origin === "conversation"
          ? "Reddit conversation"
          : DEMO_SEARCH_NAMES[index % DEMO_SEARCH_NAMES.length],
    } satisfies RelationshipCandidate;
  });

  return {
    conversations: all.filter(
      (candidate) => candidate.origin === "conversation",
    ),
    opportunities: all.filter(
      (candidate) => candidate.origin === "opportunity",
    ),
  };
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
  const firstNonEmptyLine = value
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

function readString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function readNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function normalizeOpportunityIntent(value: unknown): OpportunityIntent {
  const normalized = readString(value).toLowerCase();

  if (normalized === "high intent" || normalized === "high_intent") {
    return "High intent";
  }

  if (normalized === "problem aware" || normalized === "problem_aware") {
    return "Problem aware";
  }

  if (normalized === "relevant") return "Relevant";
  return "Unscored";
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  return Array.from(
    new Set(value.map((item) => readString(item)).filter(Boolean)),
  );
}

function normalizeRedditUsername(value: string) {
  return value.replace(/^u\//i, "").trim();
}


function normalizeIdentityValue(value: unknown) {
  return readString(value).replace(/\s+/g, " ");
}

function isPlaceholderWhoTheyAre(value: unknown) {
  const normalized = normalizeIdentityValue(value).toLowerCase();

  return (
    !normalized ||
    normalized === "—" ||
    normalized === "unknown" ||
    normalized === "unknown reddit user" ||
    normalized === "reddit user" ||
    normalized.startsWith("reddit user ") ||
    normalized === "not identified yet" ||
    normalized === "profile not analyzed yet" ||
    normalized === "analyzing profile..." ||
    normalized === "analyzing profile…" ||
    normalized === "no public role found"
  );
}

function toShortRoleLabel(value: unknown) {
  const identity = normalizeIdentityValue(value);
  const text = identity.toLowerCase();

  if (isPlaceholderWhoTheyAre(identity)) return "—";

  if (/potential customer|prospect|interested buyer|evaluating (?:the )?(?:offer|product|service)|asking about pricing|asking for pricing/.test(text)) return "Potential customer";
  if (/beta tester|early tester|agreed to test|wants to test/.test(text)) return "Beta tester";
  if (/research contact|research participant|user interview|giving feedback/.test(text)) return "Research contact";
  if (/potential partner|partnership|collaborator|collaboration/.test(text)) return "Potential partner";
  if (/community member/.test(text)) return "Community member";
  if (/agency|studio|growth shop|marketing shop/.test(text)) return "Agency owner";
  if (/founder|co[- ]?founder|startup|saas|building|builder|bootstrapped/.test(text)) return "Founder";
  if (/business owner|small business|ecommerce|e-commerce|shopify|store owner/.test(text)) return "Business owner";
  if (/developer|engineer|programmer|software|full[- ]?stack|frontend|backend/.test(text)) return "Developer";
  if (/designer|ux|ui|product design|graphic/.test(text)) return "Designer";
  if (/freelancer|independent consultant|contractor/.test(text)) return "Freelancer";
  if (/marketer|marketing|growth|seo|content strategist/.test(text)) return "Marketer";
  if (/investor|angel|vc|venture capitalist/.test(text)) return "Investor";
  if (/sales|sdr|bdr|account executive|business development/.test(text)) return "Sales";
  if (/recruiter|talent|hiring manager/.test(text)) return "Recruiter";
  if (/product manager|product lead|head of product/.test(text)) return "Product manager";
  if (/consultant|advisor/.test(text)) return "Consultant";
  if (/creator|youtube|tiktok|newsletter|community/.test(text)) return "Creator";
  if (/student|studying|university|college/.test(text)) return "Student";

  return "—";
}

function resolveWhoTheyAreDisplay(value: unknown, _loading = false) {
  const identity = normalizeIdentityValue(value);
  const normalized = identity.toLowerCase();

  if (normalized === "profile unavailable") {
    return "Profile unavailable";
  }

  if (normalized === "analysis unavailable") {
    return "Analysis unavailable";
  }

  return toShortRoleLabel(value);
}

function readNestedString(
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

    const result = readString(current);
    if (result) return result;
  }

  return "";
}

function normalizeAvatarUrl(value: string) {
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

function loadColumnWidths(): Record<ColumnKey, number> {
  if (typeof window === "undefined") return DEFAULT_COLUMN_WIDTHS;

  try {
    const value = window.localStorage.getItem(COLUMN_STORAGE_KEY);
    if (!value) return DEFAULT_COLUMN_WIDTHS;

    return {
      ...DEFAULT_COLUMN_WIDTHS,
      ...(JSON.parse(value) as Partial<Record<ColumnKey, number>>),
    };
  } catch {
    return DEFAULT_COLUMN_WIDTHS;
  }
}


function loadColumnOrder(): ColumnKey[] {
  if (typeof window === "undefined") return DEFAULT_COLUMN_ORDER;

  try {
    const value = window.localStorage.getItem(COLUMN_ORDER_STORAGE_KEY);
    if (!value) return DEFAULT_COLUMN_ORDER;

    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return DEFAULT_COLUMN_ORDER;

    const validColumns = parsed.filter(
      (column): column is ColumnKey =>
        typeof column === "string" &&
        DEFAULT_COLUMN_ORDER.includes(column as ColumnKey),
    );
    const uniqueColumns = Array.from(new Set(validColumns));

    return [
      ...uniqueColumns,
      ...DEFAULT_COLUMN_ORDER.filter(
        (column) => !uniqueColumns.includes(column),
      ),
    ];
  } catch {
    return DEFAULT_COLUMN_ORDER;
  }
}

function loadHiddenColumns(): ColumnKey[] {
  if (typeof window === "undefined") return DEFAULT_HIDDEN_COLUMNS;

  try {
    const value = window.localStorage.getItem(HIDDEN_COLUMNS_STORAGE_KEY);
    if (!value) return DEFAULT_HIDDEN_COLUMNS;

    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return DEFAULT_HIDDEN_COLUMNS;

    return Array.from(
      new Set(
        parsed.filter(
          (column): column is ColumnKey =>
            typeof column === "string" &&
            DEFAULT_COLUMN_ORDER.includes(column as ColumnKey) &&
            column !== "person",
        ),
      ),
    );
  } catch {
    return DEFAULT_HIDDEN_COLUMNS;
  }
}

function reorderColumns(
  currentOrder: ColumnKey[],
  draggedColumn: ColumnKey,
  targetColumn: ColumnKey,
  side: "before" | "after",
) {
  const nextOrder = currentOrder.filter(
    (column) => column !== draggedColumn,
  );
  const targetIndex = nextOrder.indexOf(targetColumn);

  if (targetIndex === -1) return currentOrder;

  nextOrder.splice(
    side === "after" ? targetIndex + 1 : targetIndex,
    0,
    draggedColumn,
  );

  return nextOrder;
}

function getColumnIcon(column: ColumnKey) {
  switch (column) {
    case "person":
      return <UserRound className="h-[14px] w-[14px]" />;
    case "whoTheyAre":
      return <UserRound className="h-[14px] w-[14px]" />;
    case "stage":
      return <Zap className="h-[14px] w-[14px]" />;
    case "tags":
      return <Tag className="h-[14px] w-[14px]" />;
    case "nextStep":
      return <Clock3 className="h-[14px] w-[14px]" />;
    case "lastInteraction":
      return <Mail className="h-[14px] w-[14px]" />;
    case "addedAt":
      return <Plus className="h-[14px] w-[14px]" />;
    case "source":
      return <Building2 className="h-[14px] w-[14px]" />;
  }
}

function Checkbox({
  checked,
  indeterminate = false,
  label,
  onChange,
}: {
  checked: boolean;
  indeterminate?: boolean;
  label: string;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-label={label}
      aria-checked={indeterminate ? "mixed" : checked}
      onClick={(event) => {
        event.stopPropagation();
        onChange();
      }}
      className={[
        "flex h-[16px] w-[16px] shrink-0 items-center justify-center border transition-colors",
        checked || indeterminate
          ? "border-[#8677ff] bg-[#8677ff] text-white"
          : "border-[#d9dade] bg-[#FAFAFA] text-transparent hover:border-[#a2a4a7]",
      ].join(" ")}
      style={{ borderRadius: 5 }}
    >
      {indeterminate ? (
        <span className="h-[1.5px] w-[7px] rounded-full bg-[#FAFAFA]" />
      ) : (
        <Check className="h-[10px] w-[10px]" strokeWidth={2.6} />
      )}
    </button>
  );
}

function ToolbarButton({
  children,
  active = false,
  onClick,
}: {
  children: React.ReactNode;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "inline-flex h-[30px] shrink-0 items-center gap-[6px] border px-[9px] text-[13px] font-[500] text-[#303236] shadow-[0_1px_2px_rgba(16,17,18,0.03)] transition-colors",
        active
          ? "border-[#d8d3ff] bg-[#f7f5ff]"
          : "border-[#e2e3e6] bg-[#FAFAFA] hover:bg-[#f8f8f8]",
      ].join(" ")}
      style={{ borderRadius: 7 }}
    >
      {children}
    </button>
  );
}

function forceRounded(
  node: HTMLElement | null,
  radius = "8px",
) {
  if (!node) return;
  node.style.setProperty("border-radius", radius, "important");
}

function NeutralPersonAvatar({
  username,
  avatarUrl,
  size = 16,
}: {
  username: string;
  avatarUrl?: string;
  size?: number;
}) {
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [avatarUrl]);

  const resolvedAvatarUrl =
    avatarUrl && !imageFailed
      ? avatarUrl
      : getRedditFallbackAvatar(username || "reddit");

  return (
    <span
      className="flex shrink-0 items-center justify-center overflow-hidden bg-[#f0f1f2] text-[#8e9094]"
      style={{ borderRadius: "50%", width: size, height: size }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={resolvedAvatarUrl}
        alt={`u/${username} avatar`}
        className="h-full w-full object-cover"
        referrerPolicy="no-referrer"
        loading="lazy"
        decoding="async"
        onError={() => setImageFailed(true)}
      />
    </span>
  );
}

function ResizeHandle({
  column,
  onResize,
  onReset,
}: {
  column: ColumnKey;
  onResize: (column: ColumnKey, delta: number) => void;
  onReset: (column: ColumnKey) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const startXRef = useRef(0);
  const appliedDeltaRef = useRef(0);

  useEffect(() => {
    if (!dragging) return;

    const handleMove = (event: MouseEvent) => {
      const totalDelta = event.clientX - startXRef.current;
      const incrementalDelta = totalDelta - appliedDeltaRef.current;
      appliedDeltaRef.current = totalDelta;
      onResize(column, incrementalDelta);
    };

    const handleUp = () => {
      setDragging(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);

    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
  }, [column, dragging, onResize]);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      onDoubleClick={() => onReset(column)}
      onMouseDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
        startXRef.current = event.clientX;
        appliedDeltaRef.current = 0;
        setDragging(true);
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
      }}
      className="absolute -right-[5px] top-0 z-30 h-full w-[10px] cursor-col-resize"
    >
      <span
        className={[
          "absolute bottom-0 left-[4px] top-0 w-px transition-colors",
          dragging ? "bg-[#8677ff]" : "bg-transparent hover:bg-[#80acff]",
        ].join(" ")}
      />
    </div>
  );
}

function HeaderCell({
  column,
  children,
  isFirst,
  isDragging,
  sortDirection,
  headerRef,
  onPointerDown,
  onOpenMenu,
  onResize,
  onReset,
}: {
  column: ColumnKey;
  children: React.ReactNode;
  isFirst: boolean;
  isDragging: boolean;
  sortDirection?: SortDirection;
  headerRef: (node: HTMLTableCellElement | null) => void;
  onPointerDown: (
    column: ColumnKey,
    event: React.PointerEvent<HTMLTableCellElement>,
  ) => void;
  onOpenMenu: (column: ColumnKey, anchor: HTMLButtonElement) => void;
  onResize: (column: ColumnKey, delta: number) => void;
  onReset: (column: ColumnKey) => void;
}) {
  return (
    <th
      ref={headerRef}
      data-column-key={column}
      onPointerDown={(event) => onPointerDown(column, event)}
      className={[
        "group/header relative h-[40px] border-b border-r border-[#ececef] bg-[#FAFAFA] px-[10px] text-left text-[13px] font-[450] text-[#77797d] select-none transition-[opacity,background-color] duration-150",
        isFirst ? "sticky left-0 z-50 shadow-[1px_0_0_#ececef]" : "z-40",
        isDragging ? "bg-[#f4f2ff] opacity-35" : "",
      ].join(" ")}
      style={{
        cursor: isDragging ? "grabbing" : "grab",
        touchAction: "none",
      }}
    >
      <div className="flex min-w-0 items-center gap-[7px]">
        {children}

        {sortDirection === "asc" ? (
          <ArrowUp
            className="h-[13px] w-[13px] shrink-0 text-[#686a6f]"
            strokeWidth={1.8}
          />
        ) : sortDirection === "desc" ? (
          <ArrowDown
            className="h-[13px] w-[13px] shrink-0 text-[#686a6f]"
            strokeWidth={1.8}
          />
        ) : null}

        <GripVertical
          className="ml-auto h-[14px] w-[14px] shrink-0 text-[#92949a] opacity-0 transition-opacity duration-150 group-hover/header:opacity-100"
          strokeWidth={1.8}
        />

        <button
          type="button"
          data-column-menu-trigger="true"
          aria-label={`Open ${COLUMN_LABELS[column]} column menu`}
          onPointerDown={(event) => {
            if (event.button !== 0) return;

            event.preventDefault();
            event.stopPropagation();
            onOpenMenu(column, event.currentTarget);
          }}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();

            if (event.detail === 0) {
              onOpenMenu(column, event.currentTarget);
            }
          }}
          className="relative z-[70] flex h-[24px] w-[24px] shrink-0 cursor-pointer touch-manipulation items-center justify-center rounded-[6px] text-[#a2a4a7] hover:bg-black/[0.045] hover:text-[#55575b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#80acff]"
          style={{ pointerEvents: "auto" }}
        >
          <MoreHorizontal className="pointer-events-none h-[14px] w-[14px]" />
        </button>
      </div>

      <ResizeHandle column={column} onResize={onResize} onReset={onReset} />
    </th>
  );
}

function getTagPillStyle(tag: string) {
  let hash = 0;

  for (const character of tag) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  return TAG_PILL_STYLES[hash % TAG_PILL_STYLES.length];
}

function StagePill({ stage }: { stage: Stage }) {
  return (
    <span
      className={[
        "inline-flex h-[20px] max-w-full min-w-0 items-center justify-center gap-[3px] truncate border-[0.5px] px-[6px] py-0 text-[11px] font-[500] leading-[16px] outline-none",
        STAGE_PILL_STYLES[stage],
      ].join(" ")}
      style={{ borderRadius: 5 }}
      title={stage}
    >
      <span className="min-w-0 truncate leading-[16px]">{stage}</span>
    </span>
  );
}

function TagPill({
  tag,
  neutral = false,
}: {
  tag: string;
  neutral?: boolean;
}) {
  return (
    <span
      className={[
        "inline-flex h-[20px] max-w-none min-w-max shrink-0 items-center justify-center gap-[3px] whitespace-nowrap px-[6px] py-0 text-[11px] font-[500] leading-[16px] outline-none",
        neutral ? NEUTRAL_TAG_PILL_STYLE : getTagPillStyle(tag),
      ].join(" ")}
      style={{ borderRadius: 5 }}
      title={tag}
    >
      <span className="whitespace-nowrap leading-[16px]">{tag}</span>
    </span>
  );
}

function IntentPill({ intent }: { intent: OpportunityIntent }) {
  return (
    <span
      className={[
        "inline-flex h-[20px] max-w-full min-w-0 items-center justify-center gap-[3px] truncate rounded-[5px] border-[0.5px] px-[6px] py-0 text-[11px] font-[500] leading-[16px] outline-none",
        INTENT_PILL_STYLES[intent],
      ].join(" ")}
      title={intent}
    >
      <span className="min-w-0 truncate leading-[16px]">{intent}</span>
    </span>
  );
}

function MatchScoreIndicator({
  score,
  reason,
  showTooltip = true,
}: {
  score: number;
  reason: string;
  showTooltip?: boolean;
}) {
  const normalizedScore = Math.max(0, Math.min(100, Math.round(score)));
  const activeLineCount = Math.max(
    0,
    Math.min(10, Math.floor(normalizedScore / 10)),
  );
  const tooltipReason =
    reason.trim() ||
    "This match is based on how closely the Reddit conversation aligns with your tracked search.";
  const tooltipRows = tooltipReason
    .split(/\n+|\s*[•]\s*|\s*;\s*|\s+[—–]\s+/)
    .map((item) => item.trim())
    .filter(Boolean);

  return (
    <div className="group/match relative inline-flex shrink-0">
      <div
        tabIndex={0}
        aria-label={`Relevance score. ${tooltipReason}`}
        className="inline-flex cursor-help items-center gap-[2px] rounded-[5px] outline-none focus-visible:ring-2 focus-visible:ring-[#9a8cff]/40"
      >
        {Array.from({ length: 10 }).map((_, index) => (
          <span
            key={index}
            aria-hidden="true"
            className={[
              "h-[13px] w-[2px] rounded-full",
              index < activeLineCount ? "bg-[#67C467]" : "bg-[#D9D9DC]",
            ].join(" ")}
          />
        ))}
      </div>

      {showTooltip ? (
        <div
          role="tooltip"
          className="pointer-events-none absolute left-0 top-[calc(100%+7px)] z-[280] w-[300px] translate-y-1 overflow-hidden rounded-[10px] border border-black/[0.08] bg-white text-left opacity-0 shadow-[0_10px_28px_rgba(0,0,0,0.11)] transition-all duration-150 group-hover/match:translate-y-0 group-hover/match:opacity-100 group-focus-within/match:translate-y-0 group-focus-within/match:opacity-100"
        >
          <div className="px-[12px] py-[10px] text-[11px] font-semibold leading-[16px] text-[#303236]">
            Why this may be relevant
          </div>

          <div className="border-t border-black/[0.06]">
            {tooltipRows.map((row, index) => {
              const labelledRow = row.match(/^([^:]{2,34}):\s*(.+)$/);

              return (
                <div
                  key={`${row}-${index}`}
                  className={[
                    "px-[12px] py-[9px]",
                    index > 0 ? "border-t border-black/[0.06]" : "",
                  ].join(" ")}
                >
                  {labelledRow ? (
                    <>
                      <div className="text-[10px] font-semibold uppercase tracking-[0.035em] text-[#8a8c90]">
                        {labelledRow[1]}
                      </div>
                      <div className="mt-[3px] text-[11px] leading-[16px] text-[#56585d]">
                        {labelledRow[2]}
                      </div>
                    </>
                  ) : (
                    <div className="text-[11px] leading-[16px] text-[#56585d]">
                      {row}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function TextEditor({
  value,
  onSave,
  type = "text",
}: {
  value: string;
  onSave: (value: string) => void;
  type?: "text";
}) {
  const [draft, setDraft] = useState(value);

  return (
    <input
      autoFocus
      type={type}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => onSave(draft)}
      onKeyDown={(event) => {
        if (event.key === "Enter") onSave(draft);
        if (event.key === "Escape") onSave(value);
      }}
      className="h-[28px] w-full border border-[#80acff] bg-[#FAFAFA] px-[6px] text-[13px] text-[#26272a] outline-none ring-2 ring-[#266df01a]"
      style={{ borderRadius: 6 }}
    />
  );
}

function PersonHoverCard({
  card,
  onMouseEnter,
  onMouseLeave,
  onOpenPerson,
  onOpenEvidence,
  onPrepareListMenu,
  onAddToList,
  onAddWatchlist,
  relationshipLists,
  listMembershipIds,
  listMembershipLoading,
  listActionLoadingId,
  isWatchlisted,
}: {
  card: NonNullable<PersonHoverCardState>;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onOpenPerson: (person: Person) => void;
  onOpenEvidence: (person: Person) => void;
  onPrepareListMenu: (person: Person) => void | Promise<void>;
  onAddToList: (person: Person, targetListId: string) => void | Promise<void>;
  onAddWatchlist: (person: Person) => void | Promise<void>;
  relationshipLists: RelationshipListMeta[];
  listMembershipIds: Set<string>;
  listMembershipLoading: boolean;
  listActionLoadingId: string | null;
  isWatchlisted: boolean;
}) {
  const { person } = card;
  const [listMenuOpen, setListMenuOpen] = useState(false);

  useEffect(() => {
    setListMenuOpen(false);
  }, [person.id]);
  const searchNames = person.trackedSearchNames || [];
  const intent = person.opportunityIntent || "Unscored";
  const reason =
    person.opportunityReason ||
    person.relationshipSummary ||
    (person.lastMessage &&
    !/^(no messages yet|added from discover|found in opportunity feed)$/i.test(
      person.lastMessage.trim(),
    )
      ? person.lastMessage
      : "") ||
    "Saved relationship.";
  const latestEvidence =
    person.latestEvidence ||
    (person.lastMessage &&
    !/^(no messages yet|added from discover|found in opportunity feed)$/i.test(
      person.lastMessage.trim(),
    )
      ? person.lastMessage
      : "Open Reddit profile");
  const subredditLabel = person.subreddit
    ? `r/${person.subreddit.replace(/^r\//i, "")}`
    : "Reddit";
  const evidenceMeta = [
    subredditLabel,
    person.discoveredAtMs ? formatRelativeTime(person.discoveredAtMs) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const interactionLabel =
    person.lastInteractionAtMs && person.lastInteractionAtMs > 0
      ? formatRelativeTime(person.lastInteractionAtMs)
      : "No previous interaction recorded";
  const nextAction = person.latestEvidenceUrl
    ? "Reply to this post"
    : person.nextStep || "Review opportunity";

  return (
    <div
      role="dialog"
      aria-label={`${person.redditUsername} opportunity preview`}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className="fixed z-[200] w-[356px] bg-transparent text-[#303236]"
      style={{
        top: card.top,
        left: card.left,
        filter:
          "drop-shadow(0 10px 26px rgba(28, 40, 64, 0.11)) drop-shadow(0 2px 5px rgba(28, 40, 64, 0.05))",
      }}
    >
      <div
        className="overflow-hidden border border-[#e1e2e5] bg-[#FAFAFA]"
        style={{ borderRadius: 14 }}
      >
        <div className="flex min-h-[62px] items-center gap-[10px] px-[12px] py-[10px]">
          <NeutralPersonAvatar
            username={person.redditUsername}
            avatarUrl={person.avatarUrl}
            size={32}
          />

          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => onOpenPerson(person)}
              className="block w-full truncate text-left text-[14px] font-[600] leading-[18px] text-[#242528] hover:underline"
            >
              u/{person.redditUsername}
            </button>
            <div className="mt-[2px] truncate text-[12px] leading-[16px] text-[#85878b]">
              {searchNames.join(", ") || "Tracked opportunity"}
            </div>
          </div>
        </div>

        <div className="border-y border-[#ececef] bg-[#FAFAFA] px-[12px] py-[9px]">
          <div className="flex flex-wrap items-center gap-[8px]">
            <IntentPill intent={intent} />
            {person.opportunityMatchScore !== null &&
            person.opportunityMatchScore !== undefined ? (
              <MatchScoreIndicator
                score={person.opportunityMatchScore}
                reason={reason}
                showTooltip={false}
              />
            ) : null}
          </div>
          <p className="mt-[8px] line-clamp-3 text-[12px] leading-[18px] text-[#55575b]">
            {reason}
          </p>
        </div>

        <div className="px-[12px] py-[10px]">
          <div className="mb-[5px] text-[10.5px] font-[600] uppercase tracking-[0.035em] text-[#9a9ca0]">
            Latest evidence
          </div>
          <button
            type="button"
            onClick={() => onOpenEvidence(person)}
            className="flex min-h-[30px] w-full items-center gap-[7px] text-left text-[13px] font-[500] text-[#266df0] transition-colors hover:text-[#1d5fd8]"
          >
            <ExternalLink
              className="h-[13px] w-[13px] shrink-0 text-[#77797d]"
              strokeWidth={1.8}
            />
            <span className="min-w-0 flex-1 truncate">{latestEvidence}</span>
          </button>
          <div className="mt-[2px] flex items-center gap-[5px] pl-[20px] text-[11px] leading-[16px] text-[#96989c]">
            <span>{evidenceMeta}</span>
            {(person.evidenceCount || 0) > 1 ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{(person.evidenceCount || 0) - 1} more evidence</span>
              </>
            ) : null}
          </div>
        </div>

        <div className="border-t border-[#ececef] bg-[#fcfcfc] px-[12px] py-[4px]">
          <div className="grid min-h-[38px] grid-cols-[116px_minmax(0,1fr)] items-center gap-[10px]">
            <div className="flex items-center gap-[7px] text-[11.5px] text-[#8a8c90]">
              <Clock3 className="h-[13px] w-[13px] shrink-0" strokeWidth={1.75} />
              <span>Last interaction</span>
            </div>
            <div className="truncate text-[12px] font-[500] text-[#4b4d51]">
              {interactionLabel}
            </div>
          </div>

          <div className="grid min-h-[38px] grid-cols-[116px_minmax(0,1fr)] items-center gap-[10px] border-t border-[#f0f0f1]">
            <div className="flex items-center gap-[7px] text-[11.5px] text-[#8a8c90]">
              <MessageCircle className="h-[13px] w-[13px] shrink-0" strokeWidth={1.75} />
              <span>Next action</span>
            </div>
            <div className="truncate text-[12px] font-[500] text-[#303236]">
              {nextAction}
            </div>
          </div>
        </div>

        <div className="flex h-[48px] items-center gap-[7px] border-t border-[#ececef] px-[10px]">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={listMenuOpen}
            onClick={() => {
              const nextOpen = !listMenuOpen;
              setListMenuOpen(nextOpen);

              if (nextOpen) {
                void onPrepareListMenu(person);
              }
            }}
            className={[
              "inline-flex h-[30px] items-center gap-[6px] border px-[9px] text-[12px] font-[500]",
              listMenuOpen
                ? "border-[#cfd1d5] bg-[#f3f3f4] text-[#303236]"
                : "border-[#dfe0e3] bg-[#FAFAFA] text-[#44464a] hover:bg-[#f6f6f6]",
            ].join(" ")}
            style={{ borderRadius: 8 }}
          >
            <Plus className="h-[14px] w-[14px]" strokeWidth={1.8} />
            Add to list
            <ChevronDown
              className={[
                "h-[12px] w-[12px] transition-transform",
                listMenuOpen ? "rotate-180" : "",
              ].join(" ")}
              strokeWidth={1.8}
            />
          </button>

          <button
            type="button"
            disabled={isWatchlisted}
            onClick={() => {
              if (!isWatchlisted) void onAddWatchlist(person);
            }}
            className={[
              "inline-flex h-[30px] items-center gap-[6px] border px-[9px] text-[12px] font-[500]",
              isWatchlisted
                ? "cursor-default border-[#dfe0e3] bg-[#f5f5f6] text-[#8a8c90]"
                : "border-[#dfe0e3] bg-[#FAFAFA] text-[#44464a] hover:bg-[#f6f6f6]",
            ].join(" ")}
            style={{ borderRadius: 8 }}
          >
            {isWatchlisted ? (
              <Check className="h-[14px] w-[14px]" strokeWidth={1.9} />
            ) : (
              <BookmarkPlus className="h-[14px] w-[14px]" strokeWidth={1.8} />
            )}
            {isWatchlisted ? "In watchlist" : "Add to watchlist"}
          </button>
        </div>
      </div>

      {listMenuOpen ? (
        <div
          role="menu"
          aria-label={`Add u/${person.redditUsername} to list`}
          onMouseEnter={onMouseEnter}
          onMouseLeave={onMouseLeave}
          className="absolute left-[10px] top-[calc(100%+4px)] z-[230] w-[260px] overflow-hidden border border-[#dedfe2] bg-[#FAFAFA] shadow-[0_12px_34px_rgba(28,40,64,0.16)]"
          style={{ borderRadius: 10 }}
        >
          <div className="border-b border-[#ececef] px-[10px] py-[8px]">
            <div className="text-[11px] font-[600] uppercase tracking-[0.035em] text-[#9a9ca0]">
              Add to list
            </div>
          </div>

          <div className="max-h-[220px] overflow-y-auto p-[5px]">
            {listMembershipLoading ? (
              <div className="px-[9px] py-[12px] text-[12px] text-[#8a8c90]">
                Checking lists…
              </div>
            ) : relationshipLists.length === 0 ? (
              <div className="px-[9px] py-[12px] text-[12px] text-[#8a8c90]">
                No relationship lists yet.
              </div>
            ) : (
              relationshipLists.map((list) => {
                const alreadyAdded = listMembershipIds.has(list.id);
                const adding = listActionLoadingId === list.id;

                return (
                  <button
                    key={list.id}
                    type="button"
                    role="menuitem"
                    disabled={alreadyAdded || adding}
                    onClick={() => {
                      if (!alreadyAdded && !adding) {
                        void onAddToList(person, list.id);
                      }
                    }}
                    className={[
                      "flex min-h-[36px] w-full items-center gap-[8px] px-[8px] text-left",
                      alreadyAdded
                        ? "cursor-default bg-[#f5f5f6]"
                        : "hover:bg-black/[0.04]",
                    ].join(" ")}
                    style={{ borderRadius: 7 }}
                  >
                    <Rows3
                      className="h-[14px] w-[14px] shrink-0 text-[#77797d]"
                      strokeWidth={1.8}
                    />

                    <span className="min-w-0 flex-1 truncate text-[12px] font-[500] text-[#303236]">
                      {list.name}
                    </span>

                    {alreadyAdded ? (
                      <span className="inline-flex shrink-0 items-center gap-[4px] text-[11px] font-[500] text-[#7f8185]">
                        <Check className="h-[12px] w-[12px]" strokeWidth={2} />
                        Added
                      </span>
                    ) : adding ? (
                      <span className="shrink-0 text-[11px] text-[#8a8c90]">
                        Adding…
                      </span>
                    ) : (
                      <Plus
                        className="h-[13px] w-[13px] shrink-0 text-[#8a8c90]"
                        strokeWidth={1.9}
                      />
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function PeoplePage() {
  const router = useRouter();
  const params = useParams<Record<string, string | string[]>>();
  const searchParams = useSearchParams();
  const mockCandidates = useMemo(() => buildMockCandidates(), []);

  const listId = useMemo(() => {
    const raw = params?.id;
    const value = Array.isArray(raw) ? raw[0] : raw;

    if (!value) return "demo-relationship-list";

    try {
      return decodeURIComponent(value).trim();
    } catch {
      return String(value).trim();
    }
  }, [params]);

  const requestedListView = useMemo<RelationshipListView | null>(() => {
    const value = (searchParams.get("view") || "").trim().toLowerCase();

    if (value === "pipeline") return "pipeline";
    if (value === "watchlist") return "watchlist";
    if (value === "table" || value === "relationships") return "table";

    return null;
  }, [searchParams]);

  const [listMeta, setListMeta] = useState<RelationshipListMeta>(() => ({
    id: listId,
    name: cleanDemoListName(listId),
    view: resolveDemoListView(listId, requestedListView),
    type:
      resolveDemoListView(listId, requestedListView) === "table"
        ? "relationships"
        : resolveDemoListView(listId, requestedListView),
    recordType:
      resolveDemoListView(listId, requestedListView) === "table"
        ? "relationships"
        : resolveDemoListView(listId, requestedListView),
  }));
  const [listMetadataLoading] = useState(false);

  const [people, setPeople] = useState<Person[]>(() =>
    readMockListPeople(listId),
  );
  const [workspaceLoadError, setWorkspaceLoadError] = useState("");
  const [relationshipsLoading] = useState(false);
  const [bulkProfileAnalysisRunning, setBulkProfileAnalysisRunning] =
    useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [relativeTimeNow, setRelativeTimeNow] = useState(() => Date.now());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [stageFilters, setStageFilters] = useState<Stage[]>([]);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [draggingPipelinePersonId, setDraggingPipelinePersonId] =
    useState<string | null>(null);
  const [dragOverPipelineStage, setDragOverPipelineStage] =
    useState<Stage | null>(null);
  const [pipelineMoveError, setPipelineMoveError] = useState("");
  const [openMenu, setOpenMenu] = useState<
    "view" | "filter" | "import" | null
  >(null);
  const [columnWidths, setColumnWidths] =
    useState<Record<ColumnKey, number>>(DEFAULT_COLUMN_WIDTHS);
  const [columnOrder, setColumnOrder] =
    useState<ColumnKey[]>(DEFAULT_COLUMN_ORDER);
  const [hiddenColumns, setHiddenColumns] = useState<ColumnKey[]>([]);
  const [sortState, setSortState] = useState<ColumnSortState>(null);
  const [columnMenu, setColumnMenu] = useState<ColumnMenuState>(null);
  const [addColumnMenu, setAddColumnMenu] =
    useState<AddColumnMenuState>(null);
  const [draggingColumn, setDraggingColumn] = useState<ColumnKey | null>(null);
  const [columnDragMoved, setColumnDragMoved] = useState(false);
  const [editingCell, setEditingCell] = useState<EditingCell>(null);
  const [showNewPersonModal, setShowNewPersonModal] = useState(false);
  const [conversationCandidates, setConversationCandidates] = useState<
    RelationshipCandidate[]
  >(() => mockCandidates.conversations);
  const [opportunityCandidates, setOpportunityCandidates] = useState<
    RelationshipCandidate[]
  >(() => mockCandidates.opportunities);
  const [savedRelationshipUsernames, setSavedRelationshipUsernames] =
    useState<Set<string>>(
      () =>
        new Set(
          readMockListPeople(listId).map((person) =>
            normalizeRedditUsername(person.redditUsername).toLowerCase(),
          ),
        ),
    );

  const [relationshipLists] = useState<RelationshipListMeta[]>(() => [
    {
      id: listId,
      name: cleanDemoListName(listId),
      view: resolveDemoListView(listId, requestedListView),
      type: "relationships",
      recordType: "relationships",
    },
    ...MOCK_RELATIONSHIP_LISTS.filter((list) => list.id !== listId),
  ]);
  const [listMenuPerson, setListMenuPerson] = useState<Person | null>(null);
  const [listMenuMembershipIds, setListMenuMembershipIds] =
    useState<Set<string>>(new Set());
  const [listMenuLoading, setListMenuLoading] = useState(false);
  const [listActionLoadingId, setListActionLoadingId] =
    useState<string | null>(null);
  const [watchlistedUsernames, setWatchlistedUsernames] =
    useState<Set<string>>(
      () =>
        new Set(
          readMockListPeople(listId)
            .slice(0, 5)
            .map((person) =>
              normalizeRedditUsername(person.redditUsername).toLowerCase(),
            ),
        ),
    );

  const [relationshipCandidateQuery, setRelationshipCandidateQuery] =
    useState("");
  const [relationshipCandidateSource, setRelationshipCandidateSource] =
    useState<"all" | "conversation" | "opportunity">("all");
  const [selectedRelationshipCandidate, setSelectedRelationshipCandidate] =
    useState<RelationshipCandidate | null>(null);
  const [relationshipCandidatesLoading, setRelationshipCandidatesLoading] =
    useState(false);
  const [relationshipCreating, setRelationshipCreating] = useState(false);
  const [relationshipCandidateError, setRelationshipCandidateError] =
    useState("");

  const visiblePeopleRef = useRef<Person[]>(people);
  const listMembershipsRef = useRef<Map<string, Set<string>>>(new Map());
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const importFileInputRef = useRef<HTMLInputElement | null>(null);
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const footerTrackRef = useRef<HTMLDivElement | null>(null);
  const headerCellRefs = useRef<
    Partial<Record<ColumnKey, HTMLTableCellElement | null>>
  >({});
  const dragPreviewRef = useRef<HTMLDivElement | null>(null);
  const dropIndicatorRef = useRef<HTMLDivElement | null>(null);
  const dragAnimationFrameRef = useRef<number | null>(null);
  const columnOrderRef = useRef<ColumnKey[]>(DEFAULT_COLUMN_ORDER);
  const latestPointerRef = useRef({ x: 0, y: 0 });
  const columnDragRef = useRef<{
    column: ColumnKey;
    pointerId: number;
    startX: number;
    startY: number;
    pointerOffsetX: number;
    headerTop: number;
    headerWidth: number;
    moved: boolean;
  } | null>(null);
  const dropTargetRef = useRef<{
    column: ColumnKey;
    side: "before" | "after";
  } | null>(null);
  const [personHoverCard, setPersonHoverCard] =
    useState<PersonHoverCardState>(null);
  const hoverOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isAnalyzingProfilesRef = useRef(false);
  const lastTrackedListViewKeyRef = useRef<string | null>(null);

  useEffect(() => {
    setColumnWidths(loadColumnWidths());
    setColumnOrder(loadColumnOrder());
    setHiddenColumns(loadHiddenColumns());
    setHydrated(true);
  }, []);

  useEffect(() => {
    const nextView = resolveDemoListView(listId, requestedListView);
    const nextPeople = readMockListPeople(listId);

    setListMeta({
      id: listId,
      name: cleanDemoListName(listId),
      view: nextView,
      type: nextView === "table" ? "relationships" : nextView,
      recordType: nextView === "table" ? "relationships" : nextView,
    });

    const listViewKey = `${listId}:${nextView}`;

    if (lastTrackedListViewKeyRef.current !== listViewKey) {
      lastTrackedListViewKeyRef.current = listViewKey;

      trackAppDemoRelationshipList("Demo Relationship List Viewed", {
        list_scope: "custom",
        list_view: nextView,
        row_count: nextPeople.length,
      });
    }

    setPeople(nextPeople);
    visiblePeopleRef.current = nextPeople;
    setSavedRelationshipUsernames(
      new Set(
        nextPeople.map((person) =>
          normalizeRedditUsername(person.redditUsername).toLowerCase(),
        ),
      ),
    );
    setSelectedIds(new Set());
    setWorkspaceLoadError("");
  }, [listId, requestedListView]);

  useEffect(() => {
    visiblePeopleRef.current = people;
    writeMockListPeople(listId, people);
  }, [listId, people]);

  useEffect(() => {
    const refreshRelativeTimes = () => setRelativeTimeNow(Date.now());
    const intervalId = window.setInterval(refreshRelativeTimes, 30_000);
    const handleVisibilityChange = () => {
      if (!document.hidden) refreshRelativeTimes();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(
      COLUMN_STORAGE_KEY,
      JSON.stringify(columnWidths),
    );
  }, [columnWidths, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(
      COLUMN_ORDER_STORAGE_KEY,
      JSON.stringify(columnOrder),
    );
  }, [columnOrder, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(
      HIDDEN_COLUMNS_STORAGE_KEY,
      JSON.stringify(hiddenColumns),
    );
  }, [hiddenColumns, hydrated]);

  useEffect(() => {
    columnOrderRef.current = columnOrder.filter(
      (column) => !hiddenColumns.includes(column),
    );
  }, [columnOrder, hiddenColumns]);

  const rows = useMemo(() => {
    const normalizedSearchQuery = normalizeRedditUsername(searchQuery)
      .toLowerCase();

    const filtered = people.filter((person) => {
      const matchesStage =
        stageFilters.length === 0 ||
        stageFilters.includes(person.stage);

      if (!matchesStage) return false;
      if (!normalizedSearchQuery) return true;

      const searchableText = [
        person.redditUsername,
        `u/${person.redditUsername}`,
        person.email || "",
        person.whoTheyAre,
        person.stage,
        person.tags.join(" "),
        person.nextStep,
        getLastInteractionDisplay(person, relativeTimeNow),
        getAddedDisplay(person, relativeTimeNow),
        person.source,
        person.lastMessage,
      ]
        .join(" ")
        .toLowerCase();

      return searchableText.includes(normalizedSearchQuery);
    });

    // Without an explicit column sort, preserve the current visible order.
    // Automatically sorting by stage made rows jump whenever async message
    // summaries updated a person's stage.
    if (!sortState) return filtered;

    return [...filtered].sort((first, second) => {

      const readSortValue = (person: Person) => {
        switch (sortState.column) {
          case "person":
            return person.redditUsername;
          case "whoTheyAre":
            return resolveWhoTheyAreDisplay(person.whoTheyAre);
          case "stage":
            return STAGE_RANK[person.stage];
          case "tags":
            return person.tags.join(", ");
          case "nextStep":
            return person.nextStep;
          case "lastInteraction":
            return person.lastInteractionAtMs || 0;
          case "addedAt":
            return person.addedAtMs || 0;
          case "source":
            return person.source;
        }
      };

      const firstValue = readSortValue(first);
      const secondValue = readSortValue(second);
      const direction = sortState.direction === "asc" ? 1 : -1;

      if (typeof firstValue === "number" && typeof secondValue === "number") {
        return (firstValue - secondValue) * direction;
      }

      return String(firstValue).localeCompare(String(secondValue), undefined, {
        numeric: true,
        sensitivity: "base",
      }) * direction;
    });
  }, [people, relativeTimeNow, searchQuery, sortState, stageFilters]);

  const availableRelationshipCandidates = useMemo(() => {
    const candidatesByUsername = new Map<string, RelationshipCandidate>();

    for (const candidate of opportunityCandidates) {
      const key = normalizeRedditUsername(candidate.redditUsername).toLowerCase();
      if (!key || savedRelationshipUsernames.has(key)) continue;
      candidatesByUsername.set(key, candidate);
    }

    for (const candidate of conversationCandidates) {
      const key = normalizeRedditUsername(candidate.redditUsername).toLowerCase();
      if (!key || savedRelationshipUsernames.has(key)) continue;

      const opportunityCandidate = candidatesByUsername.get(key);
      candidatesByUsername.set(key, {
        ...candidate,
        contextLabel: opportunityCandidate
          ? "Conversation · Also found in opportunity feed"
          : candidate.contextLabel,
      });
    }

    const normalizedQuery = relationshipCandidateQuery.trim().toLowerCase();

    return [...candidatesByUsername.values()]
      .filter((candidate) => {
        if (
          relationshipCandidateSource !== "all" &&
          candidate.origin !== relationshipCandidateSource
        ) {
          return false;
        }

        if (!normalizedQuery) return true;

        return [
          candidate.redditUsername,
          candidate.whoTheyAre,
          candidate.tags.join(" "),
          candidate.contextLabel,
          candidate.lastMessage,
        ]
          .join(" ")
          .toLowerCase()
          .includes(normalizedQuery);
      })
      .sort((first, second) => {
        if (first.origin !== second.origin) {
          return first.origin === "conversation" ? -1 : 1;
        }

        return first.redditUsername.localeCompare(second.redditUsername, undefined, {
          sensitivity: "base",
          numeric: true,
        });
      });
  }, [
    conversationCandidates,
    opportunityCandidates,
    relationshipCandidateQuery,
    relationshipCandidateSource,
    savedRelationshipUsernames,
  ]);

  const visibleColumnOrder = useMemo<ColumnKey[]>(() => {
    const visibleColumns = columnOrder.filter(
      (column) => !hiddenColumns.includes(column),
    );

    return visibleColumns.length > 0 ? visibleColumns : ["person"];
  }, [columnOrder, hiddenColumns]);

  const allVisibleSelected =
    rows.length > 0 && rows.every((person) => selectedIds.has(person.id));
  const someVisibleSelected =
    !allVisibleSelected && rows.some((person) => selectedIds.has(person.id));

  const totalTableWidth =
    visibleColumnOrder.reduce(
      (sum, column) => sum + columnWidths[column],
      0,
    ) + 340;

  const activeColumnMenuIndex = columnMenu
    ? visibleColumnOrder.indexOf(columnMenu.column)
    : -1;
  const hiddenColumnItems = columnOrder.filter((column) =>
    hiddenColumns.includes(column),
  );

  function syncStickyFooter() {
    const scrollLeft = tableScrollRef.current?.scrollLeft ?? 0;

    if (footerTrackRef.current) {
      footerTrackRef.current.style.transform = `translate3d(${-scrollLeft}px, 0, 0)`;
    }
  }

  useEffect(() => {
    syncStickyFooter();
  }, [columnWidths, visibleColumnOrder]);

  useEffect(() => {
    return () => {
      if (hoverOpenTimerRef.current) clearTimeout(hoverOpenTimerRef.current);
      if (hoverCloseTimerRef.current) clearTimeout(hoverCloseTimerRef.current);
    };
  }, []);

  function cancelHoverClose() {
    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }

  function schedulePersonHoverCard(
    person: Person,
    anchor: HTMLElement,
  ) {
    cancelHoverClose();

    if (hoverOpenTimerRef.current) {
      clearTimeout(hoverOpenTimerRef.current);
    }

    const rect = anchor.getBoundingClientRect();

    hoverOpenTimerRef.current = setTimeout(() => {
      const cardWidth = 340;
      const estimatedCardHeight = 240;
      const viewportPadding = 12;
      const gap = 4;

      let left = rect.left - 6;
      left = Math.max(
        viewportPadding,
        Math.min(left, window.innerWidth - cardWidth - viewportPadding),
      );

      let top = rect.bottom + gap;
      if (top + estimatedCardHeight > window.innerHeight - viewportPadding) {
        top = rect.top - estimatedCardHeight - gap;
      }

      top = Math.max(
        viewportPadding,
        Math.min(top, window.innerHeight - estimatedCardHeight - viewportPadding),
      );

      setPersonHoverCard({ person, top, left });
    }, 230);
  }

  function scheduleHoverClose() {
    if (hoverOpenTimerRef.current) {
      clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }

    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
    }

    hoverCloseTimerRef.current = setTimeout(() => {
      setPersonHoverCard(null);
    }, 150);
  }

function getCanonicalRelationshipDocumentId(person: Person) {
  const redditUsername = normalizeRedditUsername(person.redditUsername)
    .trim()
    .toLowerCase();

  return (
    person.relationshipDocumentId ||
    encodeURIComponent(`reddit:${redditUsername}`)
  );
}

async function preparePersonListMenu(person: Person) {
  const redditUsername = normalizeRedditUsername(person.redditUsername)
    .trim()
    .toLowerCase();

  if (!redditUsername) return;

  setListMenuPerson(person);
  setListMenuLoading(true);
  setWorkspaceLoadError("");

  await new Promise((resolve) => window.setTimeout(resolve, 100));

  const stored =
    listMembershipsRef.current.get(redditUsername) ||
    new Set<string>(listId ? [listId] : []);

  setListMenuMembershipIds(new Set(stored));
  setListMenuLoading(false);
}

async function addPersonToList(person: Person, targetListId: string) {
  if (!targetListId || listActionLoadingId) return;
  if (listMenuMembershipIds.has(targetListId)) return;

  const redditUsername = normalizeRedditUsername(person.redditUsername)
    .trim()
    .toLowerCase();

  if (!redditUsername) {
    setWorkspaceLoadError("This relationship cannot be added to a list.");
    return;
  }

  setListActionLoadingId(targetListId);
  setWorkspaceLoadError("");

  await new Promise((resolve) => window.setTimeout(resolve, 110));

  const currentMembership =
    listMembershipsRef.current.get(redditUsername) ||
    new Set<string>(listId ? [listId] : []);
  const nextMembership = new Set(currentMembership);
  nextMembership.add(targetListId);
  listMembershipsRef.current.set(redditUsername, nextMembership);

  setListMenuMembershipIds(new Set(nextMembership));

  trackAppDemoRelationshipList("Demo Relationship List Updated", {
    action: "added",
    method: "existing_list",
    source: "custom_relationship_list",
    list_view: listMeta?.view || "table",
  });

  setListActionLoadingId(null);
}

function openPersonEvidence(person: Person) {
  const profileUrl = `https://www.reddit.com/user/${encodeURIComponent(
    normalizeRedditUsername(person.redditUsername),
  )}`;
  const url = person.latestEvidenceUrl || profileUrl;

  trackAppDemoRelationshipList("Demo Evidence Opened", {
    source: "custom_relationship_list",
    list_view: listMeta?.view || "table",
    intent: person.opportunityIntent || "Unscored",
    has_specific_evidence: Boolean(person.latestEvidenceUrl),
  });

  window.open(url, "_blank", "noopener,noreferrer");
}

async function addPersonToWatchlist(person: Person) {
  const redditUsername = normalizeRedditUsername(
    person.redditUsername,
  ).trim();
  const normalizedUsername = redditUsername.toLowerCase();

  if (!redditUsername || watchlistedUsernames.has(normalizedUsername)) {
    setPersonHoverCard(null);
    return;
  }

  await new Promise((resolve) => window.setTimeout(resolve, 100));

  setWatchlistedUsernames((current) => {
    const next = new Set(current);
    next.add(normalizedUsername);
    return next;
  });

  trackAppDemoRelationshipList("Demo Watchlist Updated", {
    action: "added",
    method: "relationship_action",
    source: "custom_relationship_list",
    list_view: listMeta?.view || "table",
  });

  setWorkspaceLoadError("");
  setPersonHoverCard(null);
}

function openPersonDetails(
  person: Person,
  focus?: PersonDetailFocus,
) {
  if (hoverOpenTimerRef.current) {
    clearTimeout(hoverOpenTimerRef.current);
    hoverOpenTimerRef.current = null;
  }

  if (hoverCloseTimerRef.current) {
    clearTimeout(hoverCloseTimerRef.current);
    hoverCloseTimerRef.current = null;
  }

  setPersonHoverCard(null);

  const redditUsername = normalizeRedditUsername(
    person.redditUsername,
  )
    .trim()
    .toLowerCase();

  if (!redditUsername) return;

  trackAppDemoRelationshipList("Demo Relationship Viewed", {
    source: "custom_relationship_list",
    list_view: listMeta?.view || "table",
    stage: person.stage,
    focus: focus || "detail",
    intent: person.opportunityIntent || "Unscored",
  });

  const detailParams = new URLSearchParams();
  detailParams.set("demo", "1");
  detailParams.set("redditUsername", redditUsername);

  if (focus) {
    detailParams.set("focus", focus);
  }

  router.push(
    `/demo-workspace/records/All-Relationships/${encodeURIComponent(
      `reddit:${redditUsername}`,
    )}?${detailParams.toString()}`,
  );
}


  async function analyzeAllProfiles(_forceRefresh = false) {
    if (isAnalyzingProfilesRef.current) return;

    isAnalyzingProfilesRef.current = true;
    setBulkProfileAnalysisRunning(true);

    await new Promise((resolve) => window.setTimeout(resolve, 280));

    setPeople((current) =>
      current.map((person, index) => ({
        ...person,
        whoTheyAre:
          isPlaceholderWhoTheyAre(person.whoTheyAre)
            ? DEMO_ROLES[index % DEMO_ROLES.length]
            : person.whoTheyAre,
        tags:
          person.tags.length > 0
            ? person.tags
            : [...DEMO_TAG_SETS[index % DEMO_TAG_SETS.length]],
        analysisLoading: false,
        analysisError: "",
      })),
    );

    isAnalyzingProfilesRef.current = false;
    setBulkProfileAnalysisRunning(false);
  }

  async function analyzeProfile(
    requestedUsername: string,
    _forceRefresh = false,
  ) {
    const username = normalizeRedditUsername(requestedUsername).toLowerCase();
    if (!username) return;

    setPeople((current) =>
      current.map((person, index) =>
        normalizeRedditUsername(person.redditUsername).toLowerCase() === username
          ? {
              ...person,
              whoTheyAre:
                isPlaceholderWhoTheyAre(person.whoTheyAre)
                  ? DEMO_ROLES[index % DEMO_ROLES.length]
                  : person.whoTheyAre,
              tags:
                person.tags.length > 0
                  ? person.tags
                  : [...DEMO_TAG_SETS[index % DEMO_TAG_SETS.length]],
              analysisLoading: false,
              analysisError: "",
            }
          : person,
      ),
    );
  }

  function updatePerson(id: string, patch: Partial<Person>) {
    setPeople((current) => {
      const next = current.map((person) =>
        person.id === id ? { ...person, ...patch } : person,
      );

      visiblePeopleRef.current = next;
      return next;
    });
  }


  async function movePipelinePersonToStage(
    person: Person,
    nextStage: Stage,
  ) {
    if (person.stage === nextStage) {
      setDraggingPipelinePersonId(null);
      setDragOverPipelineStage(null);
      return;
    }

    updatePerson(person.id, { stage: nextStage });

    trackAppDemoRelationshipList("Demo Relationship Stage Changed", {
      from_stage: person.stage,
      to_stage: nextStage,
      method: "pipeline",
      source: "custom_relationship_list",
      list_view: "pipeline",
    });

    setDraggingPipelinePersonId(null);
    setDragOverPipelineStage(null);
    setPipelineMoveError("");

    await Promise.resolve();
  }

  function toggleRow(id: string) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAllVisible() {
    setSelectedIds((current) => {
      const next = new Set(current);

      if (allVisibleSelected) {
        rows.forEach((person) => next.delete(person.id));
      } else {
        rows.forEach((person) => next.add(person.id));
      }

      return next;
    });
  }

  function resizeColumn(column: ColumnKey, delta: number) {
    setColumnWidths((current) => ({
      ...current,
      [column]: Math.max(
        MIN_COLUMN_WIDTHS[column],
        Math.min(650, current[column] + delta),
      ),
    }));
  }

  function resetColumn(column: ColumnKey) {
    setColumnWidths((current) => ({
      ...current,
      [column]: DEFAULT_COLUMN_WIDTHS[column],
    }));
  }

  function openColumnActionsMenu(
    column: ColumnKey,
    anchor: HTMLButtonElement,
  ) {
    const rectangle = anchor.getBoundingClientRect();
    const menuWidth = 194;
    const menuHeight = 238;
    const viewportPadding = 8;
    const gap = 5;

    let left = rectangle.right - menuWidth;
    left = Math.max(
      viewportPadding,
      Math.min(left, window.innerWidth - menuWidth - viewportPadding),
    );

    let top = rectangle.bottom + gap;

    if (top + menuHeight > window.innerHeight - viewportPadding) {
      top = rectangle.top - menuHeight - gap;
    }

    top = Math.max(
      viewportPadding,
      Math.min(top, window.innerHeight - menuHeight - viewportPadding),
    );

    setOpenMenu(null);
    setAddColumnMenu(null);
    setColumnMenu({ column, top, left });
  }

  function openAddColumnPicker(anchor: HTMLButtonElement) {
    const rectangle = anchor.getBoundingClientRect();
    const menuWidth = 220;
    const menuHeight = Math.max(70, hiddenColumns.length * 34 + 46);
    const viewportPadding = 8;
    const gap = 5;

    let left = rectangle.left;
    left = Math.max(
      viewportPadding,
      Math.min(left, window.innerWidth - menuWidth - viewportPadding),
    );

    let top = rectangle.bottom + gap;

    if (top + menuHeight > window.innerHeight - viewportPadding) {
      top = rectangle.top - menuHeight - gap;
    }

    top = Math.max(
      viewportPadding,
      Math.min(top, window.innerHeight - menuHeight - viewportPadding),
    );

    setOpenMenu(null);
    setColumnMenu(null);
    setAddColumnMenu({ top, left });
  }

  function moveColumnOneStep(
    column: ColumnKey,
    direction: "left" | "right",
  ) {
    const currentIndex = visibleColumnOrder.indexOf(column);
    const targetIndex =
      direction === "left" ? currentIndex - 1 : currentIndex + 1;
    const targetColumn = visibleColumnOrder[targetIndex];

    if (!targetColumn) return;

    setColumnOrder((currentOrder) => {
      const nextOrder = [...currentOrder];
      const columnIndex = nextOrder.indexOf(column);
      const adjacentIndex = nextOrder.indexOf(targetColumn);

      if (columnIndex === -1 || adjacentIndex === -1) return currentOrder;

      [nextOrder[columnIndex], nextOrder[adjacentIndex]] = [
        nextOrder[adjacentIndex],
        nextOrder[columnIndex],
      ];

      return nextOrder;
    });

    setColumnMenu(null);
  }

  function hideColumn(column: ColumnKey) {
    if (column === "person" || visibleColumnOrder.length <= 1) return;

    setHiddenColumns((current) =>
      current.includes(column) ? current : [...current, column],
    );
    setSortState((current) =>
      current?.column === column ? null : current,
    );
    setColumnMenu(null);
  }

  function showColumn(column: ColumnKey) {
    setHiddenColumns((current) =>
      current.filter((hiddenColumn) => hiddenColumn !== column),
    );
    setAddColumnMenu(null);
  }

  function hideColumnDragVisuals() {
    if (dragPreviewRef.current) {
      dragPreviewRef.current.style.opacity = "0";
      dragPreviewRef.current.style.transform =
        "translate3d(-10000px, -10000px, 0)";
    }

    if (dropIndicatorRef.current) {
      dropIndicatorRef.current.style.opacity = "0";
      dropIndicatorRef.current.style.transform =
        "translate3d(-10000px, -10000px, 0)";
    }
  }

  function beginColumnDrag(
    column: ColumnKey,
    event: React.PointerEvent<HTMLTableCellElement>,
  ) {
    if (event.button !== 0) return;

    const target = event.target as HTMLElement;
    const interactiveTarget = target.closest(
      "button, a, input, textarea, select, [role='separator']",
    );

    if (interactiveTarget) return;

    event.preventDefault();
    window.getSelection()?.removeAllRanges();

    const rectangle = event.currentTarget.getBoundingClientRect();

    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Window-level pointer listeners still keep the drag active.
    }

    latestPointerRef.current = {
      x: event.clientX,
      y: event.clientY,
    };
    columnDragRef.current = {
      column,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      pointerOffsetX: event.clientX - rectangle.left,
      headerTop: rectangle.top,
      headerWidth: rectangle.width,
      moved: false,
    };
    dropTargetRef.current = null;

    hideColumnDragVisuals();
    setDraggingColumn(column);
    setColumnDragMoved(false);
    setPersonHoverCard(null);
    setOpenMenu(null);
    setColumnMenu(null);
    setAddColumnMenu(null);

    document.body.style.userSelect = "none";
    document.body.style.cursor = "grabbing";
  }

  useEffect(() => {
    const scheduleDragFrame = () => {
      if (dragAnimationFrameRef.current !== null) return;

      dragAnimationFrameRef.current = window.requestAnimationFrame(runDragFrame);
    };

    const runDragFrame = () => {
      dragAnimationFrameRef.current = null;

      const dragState = columnDragRef.current;
      if (!dragState?.moved) return;

      const pointer = latestPointerRef.current;
      const scrollContainer = tableScrollRef.current;
      let scrollVelocity = 0;

      if (scrollContainer) {
        const scrollRectangle = scrollContainer.getBoundingClientRect();
        const edgeSize = 72;
        const maximumSpeed = 24;

        if (pointer.x < scrollRectangle.left + edgeSize) {
          const intensity = Math.min(
            1,
            (scrollRectangle.left + edgeSize - pointer.x) / edgeSize,
          );
          scrollVelocity = -Math.ceil(maximumSpeed * intensity);
        } else if (pointer.x > scrollRectangle.right - edgeSize) {
          const intensity = Math.min(
            1,
            (pointer.x - (scrollRectangle.right - edgeSize)) / edgeSize,
          );
          scrollVelocity = Math.ceil(maximumSpeed * intensity);
        }

        if (scrollVelocity !== 0) {
          const previousScrollLeft = scrollContainer.scrollLeft;
          scrollContainer.scrollLeft += scrollVelocity;

          if (scrollContainer.scrollLeft !== previousScrollLeft) {
            const scrollLeft = scrollContainer.scrollLeft;
            if (footerTrackRef.current) {
              footerTrackRef.current.style.transform =
                `translate3d(${-scrollLeft}px, 0, 0)`;
            }
          }
        }
      }

      if (dragPreviewRef.current) {
        const viewportPadding = 8;
        const previewLeft = Math.max(
          viewportPadding,
          Math.min(
            pointer.x - dragState.pointerOffsetX,
            window.innerWidth - dragState.headerWidth - viewportPadding,
          ),
        );

        dragPreviewRef.current.style.width = `${dragState.headerWidth}px`;
        dragPreviewRef.current.style.opacity = "0.96";
        dragPreviewRef.current.style.transform = `translate3d(${Math.round(
          previewLeft,
        )}px, ${Math.round(dragState.headerTop)}px, 0)`;
      }

      const candidates = columnOrderRef.current
        .filter((column) => column !== dragState.column)
        .map((column) => {
          const element = headerCellRefs.current[column];
          return element
            ? { column, rectangle: element.getBoundingClientRect() }
            : null;
        })
        .filter(
          (
            item,
          ): item is {
            column: ColumnKey;
            rectangle: DOMRect;
          } => Boolean(item),
        )
        .sort((first, second) => first.rectangle.left - second.rectangle.left);

      let nextTarget: {
        column: ColumnKey;
        side: "before" | "after";
      } | null = null;

      if (candidates.length > 0) {
        const firstCandidateAfterPointer = candidates.find(
          (candidate) =>
            pointer.x <
            candidate.rectangle.left + candidate.rectangle.width / 2,
        );

        if (firstCandidateAfterPointer) {
          nextTarget = {
            column: firstCandidateAfterPointer.column,
            side: "before",
          };
        } else {
          nextTarget = {
            column: candidates[candidates.length - 1].column,
            side: "after",
          };
        }
      }

      dropTargetRef.current = nextTarget;

      if (dropIndicatorRef.current && nextTarget) {
        const targetElement = headerCellRefs.current[nextTarget.column];
        const targetRectangle = targetElement?.getBoundingClientRect();

        if (targetRectangle) {
          const indicatorLeft =
            nextTarget.side === "before"
              ? targetRectangle.left
              : targetRectangle.right;

          dropIndicatorRef.current.style.height = `${targetRectangle.height}px`;
          dropIndicatorRef.current.style.opacity = "1";
          dropIndicatorRef.current.style.transform = `translate3d(${Math.round(
            indicatorLeft - 1,
          )}px, ${Math.round(targetRectangle.top)}px, 0)`;
        }
      } else if (dropIndicatorRef.current) {
        dropIndicatorRef.current.style.opacity = "0";
      }

      if (scrollVelocity !== 0 && columnDragRef.current?.moved) {
        scheduleDragFrame();
      }
    };

    const handlePointerMove = (event: PointerEvent) => {
      const dragState = columnDragRef.current;
      if (!dragState || event.pointerId !== dragState.pointerId) return;

      latestPointerRef.current = {
        x: event.clientX,
        y: event.clientY,
      };

      const movement = Math.hypot(
        event.clientX - dragState.startX,
        event.clientY - dragState.startY,
      );

      if (!dragState.moved && movement < 6) return;

      if (!dragState.moved) {
        dragState.moved = true;
        setColumnDragMoved(true);
      }

      event.preventDefault();
      scheduleDragFrame();
    };

    const finishColumnDrag = (commit: boolean) => {
      const dragState = columnDragRef.current;
      if (!dragState) return;

      if (dragState.moved) {
        runDragFrame();
      }

      const finalDropTarget = dropTargetRef.current;

      if (commit && dragState.moved && finalDropTarget) {
        setColumnOrder((currentOrder) =>
          reorderColumns(
            currentOrder,
            dragState.column,
            finalDropTarget.column,
            finalDropTarget.side,
          ),
        );
      }

      if (dragAnimationFrameRef.current !== null) {
        window.cancelAnimationFrame(dragAnimationFrameRef.current);
        dragAnimationFrameRef.current = null;
      }

      columnDragRef.current = null;
      dropTargetRef.current = null;
      hideColumnDragVisuals();
      setDraggingColumn(null);
      setColumnDragMoved(false);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    };

    const handlePointerUp = (event: PointerEvent) => {
      const dragState = columnDragRef.current;
      if (!dragState || event.pointerId !== dragState.pointerId) return;
      finishColumnDrag(true);
    };

    const handlePointerCancel = (event: PointerEvent) => {
      const dragState = columnDragRef.current;
      if (!dragState || event.pointerId !== dragState.pointerId) return;
      finishColumnDrag(false);
    };

    const handleWindowBlur = () => finishColumnDrag(false);

    window.addEventListener("pointermove", handlePointerMove, {
      passive: false,
    });
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerCancel);
    window.addEventListener("blur", handleWindowBlur);

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerCancel);
      window.removeEventListener("blur", handleWindowBlur);

      if (dragAnimationFrameRef.current !== null) {
        window.cancelAnimationFrame(dragAnimationFrameRef.current);
      }

      columnDragRef.current = null;
      hideColumnDragVisuals();
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    };
  }, []);

  function toggleStageFilter(stage: Stage) {
    setStageFilters((current) =>
      current.includes(stage)
        ? current.filter((item) => item !== stage)
        : [...current, stage],
    );
  }

  function closeRelationshipPicker() {
    if (relationshipCreating) return;
    setShowNewPersonModal(false);
    setSelectedRelationshipCandidate(null);
    setRelationshipCandidateQuery("");
    setRelationshipCandidateSource("all");
    setRelationshipCandidateError("");
  }

  async function loadOpportunityRelationshipCandidates() {
    setRelationshipCandidatesLoading(true);
    setRelationshipCandidateError("");

    await new Promise((resolve) => window.setTimeout(resolve, 120));

    const nextCandidates = buildMockCandidates();
    setConversationCandidates(nextCandidates.conversations);
    setOpportunityCandidates(nextCandidates.opportunities);
    setRelationshipCandidatesLoading(false);
  }

  function openRelationshipPicker() {
    trackAppDemoRelationshipList("Demo Relationship Create Opened", {
      source: "custom_relationship_list",
      list_view: listMeta?.view || "table",
    });

    setSelectedRelationshipCandidate(null);
    setRelationshipCandidateQuery("");
    setRelationshipCandidateSource("all");
    setRelationshipCandidateError("");
    setShowNewPersonModal(true);
    void loadOpportunityRelationshipCandidates();
  }

  async function createRelationshipFromCandidate() {
    if (!selectedRelationshipCandidate || relationshipCreating) return;

    const candidate = selectedRelationshipCandidate;
    const redditUsername = normalizeRedditUsername(
      candidate.redditUsername,
    ).toLowerCase();

    setRelationshipCreating(true);
    setRelationshipCandidateError("");

    await new Promise((resolve) => window.setTimeout(resolve, 140));

    const nextPerson: Person = {
      ...candidate,
      id: `demo-relationship-${redditUsername}`,
      relationshipDocumentId: encodeURIComponent(`reddit:${redditUsername}`),
      redditChatId:
        candidate.origin === "conversation"
          ? candidate.sourceDocumentId
          : undefined,
      addedAtMs: Date.now(),
      lastInteraction:
        candidate.lastInteractionAtMs && candidate.lastInteractionAtMs > 0
          ? formatRelativeTime(candidate.lastInteractionAtMs)
          : "No interaction",
      opportunityIntent:
        candidate.origin === "opportunity" ? "High intent" : "Relevant",
      opportunityMatchScore:
        candidate.origin === "opportunity" ? 94 : 88,
      opportunityReason:
        "Demo relationship created from an existing Reddit signal.",
      latestEvidence: candidate.lastMessage,
      latestEvidenceUrl:
        `https://www.reddit.com/user/${encodeURIComponent(redditUsername)}/`,
      evidenceCount: 1,
      trackedSearchNames:
        candidate.origin === "opportunity"
          ? [candidate.contextLabel]
          : [],
      discoveredAtMs: candidate.discoveredAtMs,
    };

    setPeople((current) => [nextPerson, ...current]);
    setSavedRelationshipUsernames((current) => {
      const next = new Set(current);
      next.add(redditUsername);
      return next;
    });

    const membership = new Set<string>(listId ? [listId] : []);
    listMembershipsRef.current.set(redditUsername, membership);

    trackAppDemoRelationshipList("Demo Relationship Added", {
      method: "picker",
      source: candidate.origin,
      list_view: listMeta?.view || "table",
      intent:
        candidate.origin === "opportunity"
          ? "High intent"
          : "Relevant",
    });

    setShowNewPersonModal(false);
    setSelectedRelationshipCandidate(null);
    setRelationshipCandidateQuery("");
    setRelationshipCandidateSource("all");
    setRelationshipCreating(false);
  }


  function getExportValue(person: Person, column: ColumnKey) {
    switch (column) {
      case "person":
        return person.redditUsername;
      case "whoTheyAre":
        return person.whoTheyAre;
      case "stage":
        return person.stage;
      case "tags":
        return person.tags.join("; ");
      case "nextStep":
        return person.nextStep;
      case "lastInteraction":
        return getLastInteractionDisplay(person, relativeTimeNow);
      case "addedAt":
        return getAddedDisplay(person, relativeTimeNow);
      case "source":
        return person.source;
    }
  }

  function exportCurrentView() {
    downloadCsvFile("relationships-current-view.csv", [
      visibleColumnOrder.map((column) => COLUMN_LABELS[column]),
      ...rows.map((person) =>
        visibleColumnOrder.map((column) => getExportValue(person, column)),
      ),
    ]);

    trackAppDemoRelationshipList("Demo Relationship Exported", {
      format: "csv",
      scope: "current_view",
      row_count: rows.length,
      list_view: listMeta?.view || "table",
      visible_column_count: visibleColumnOrder.length,
    });

    setOpenMenu(null);
  }

  function downloadImportTemplate() {
    const importTemplateColumns = DEFAULT_COLUMN_ORDER.filter(
      (column) => column !== "addedAt",
    );

    downloadCsvFile("relationships-import-template.csv", [
      importTemplateColumns.map((column) => COLUMN_LABELS[column]),
      [
        "example_user",
        "Founder",
        "New",
        "SaaS; B2B",
        "Review relationship",
        "No interaction",
        "Reddit",
      ],
    ]);
    setOpenMenu(null);
  }

  async function persistImportedPeople(_importedPeople: Person[]) {
    await Promise.resolve();
  }

  async function importCsvFile(file: File) {
    try {
      const csvRows = parseCsv(await file.text());

      if (csvRows.length < 2) {
        window.alert("This CSV does not contain any relationship rows.");
        return;
      }

      const headerIndexes = new Map(
        csvRows[0].map((header, index) => [normalizeCsvHeader(header), index]),
      );
      const importedPeople = csvRows
        .slice(1)
        .map((row, index): Person | null => {
          const redditUsername = normalizeRedditUsername(
            readCsvField(row, headerIndexes, [
              "Person",
              "Reddit username",
              "Reddit user",
              "Username",
              "Name",
            ]),
          );

          if (!redditUsername) return null;

          const importedStage = normalizeStage(
            readCsvField(row, headerIndexes, ["Stage", "Status"]),
          );
          const tags = readCsvField(row, headerIndexes, ["Tags", "Labels"])
            .split(/[;|,]/)
            .map((tag) => tag.trim())
            .filter(Boolean);

          return {
            id: `import-${Date.now()}-${index}-${redditUsername.toLowerCase()}`,
            redditUsername,
            whoTheyAre:
              readCsvField(row, headerIndexes, [
                "Who they are",
                "Role",
                "Job title",
                "Person type",
              ]) || "Profile not analyzed yet",
            stage: importedStage || "New",
            tags: Array.from(new Set(tags)),
            nextStep:
              readCsvField(row, headerIndexes, [
                "Next step",
                "Next action",
                "Recommended action",
              ]) || "Review relationship",
            lastInteraction: "No interaction",
            lastInteractionAtMs: 0,
            addedAtMs: 0,
            source:
              readCsvField(row, headerIndexes, [
                "Source",
                "Platform",
                "Channel",
              ]) || "Reddit",
            lastMessage:
              readCsvField(row, headerIndexes, [
                "Last message",
                "Message",
                "Notes",
              ]) || "Imported from CSV",
          };
        })
        .filter((person): person is Person => person !== null);

      if (importedPeople.length === 0) {
        window.alert(
          'No relationships were imported. Add a "Person" or "Reddit username" column.',
        );
        return;
      }

      setPeople((current) => {
        const byUsername = new Map<string, Person>(
          current.map(
            (person): [string, Person] => [
              normalizeRedditUsername(person.redditUsername).toLowerCase(),
              person,
            ],
          ),
        );

        for (const importedPerson of importedPeople) {
          const key = importedPerson.redditUsername.toLowerCase();
          const existing = byUsername.get(key);

          byUsername.set(
            key,
            existing
              ? {
                  ...existing,
                  ...importedPerson,
                  id: existing.id,
                  avatarUrl: existing.avatarUrl,
                  relationshipSummary: existing.relationshipSummary,
                  aiMessageCount: existing.aiMessageCount,
                }
              : importedPerson,
          );
        }

        const importedKeys = new Set(
          importedPeople.map((person) => person.redditUsername.toLowerCase()),
        );
        const next: Person[] = [
          ...Array.from(byUsername.values()).filter((person) =>
            importedKeys.has(person.redditUsername.toLowerCase()),
          ),
          ...Array.from(byUsername.values()).filter(
            (person) => !importedKeys.has(person.redditUsername.toLowerCase()),
          ),
        ];

        visiblePeopleRef.current = next;
        return next;
      });

      await persistImportedPeople(importedPeople);

      trackAppDemoRelationshipList("Demo Relationship Imported", {
        format: "csv",
        row_count: importedPeople.length,
        list_view: listMeta?.view || "table",
      });

      window.alert(
        `${importedPeople.length} relationship${importedPeople.length === 1 ? "" : "s"} imported successfully.`,
      );
    } catch (error) {
      console.error("Relationships CSV could not be imported", error);
      window.alert("The CSV could not be imported. Check the file and try again.");
    } finally {
      if (importFileInputRef.current) importFileInputRef.current.value = "";
      setOpenMenu(null);
    }
  }

  function renderEditableText(
    person: Person,
    field: EditableField,
    value: string,
    options?: { muted?: boolean },
  ) {
    const editing =
      editingCell?.id === person.id && editingCell.field === field;

    if (editing) {
      return (
        <TextEditor
          value={value}
          onSave={(nextValue) => {
            updatePerson(
              person.id,
              field === "lastInteraction"
                ? { lastInteraction: nextValue, lastInteractionAtMs: 0 }
                : { [field]: nextValue },
            );
            setEditingCell(null);
          }}
        />
      );
    }

    return (
      <button
        type="button"
        onDoubleClick={() => setEditingCell({ id: person.id, field })}
        className={[
          "w-full truncate text-left text-[13px]",
          options?.muted ? "text-[#929498]" : "text-[#303236]",
        ].join(" ")}
        title={
          field === "redditUsername"
            ? undefined
            : `${value || "Empty"} — double-click to edit`
        }
      >
        {value || "—"}
      </button>
    );
  }

  function renderHeader(column: ColumnKey, isFirst: boolean) {
    return (
      <HeaderCell
        key={column}
        column={column}
        isFirst={isFirst}
        isDragging={draggingColumn === column && columnDragMoved}
        headerRef={(node) => {
          headerCellRefs.current[column] = node;
        }}
        onPointerDown={beginColumnDrag}
        onOpenMenu={openColumnActionsMenu}
        sortDirection={
          sortState?.column === column ? sortState.direction : undefined
        }
        onResize={resizeColumn}
        onReset={resetColumn}
      >
        {column === "person" ? (
          <>
            <Checkbox
              checked={allVisibleSelected}
              indeterminate={someVisibleSelected}
              label="Select all relationships"
              onChange={toggleAllVisible}
            />
            <span className="min-w-0 flex-1 truncate">Person</span>
            <button
              type="button"
              aria-label="Add relationship"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                setShowNewPersonModal(true);
              }}
              className="flex h-[22px] w-[22px] shrink-0 items-center justify-center text-[#a2a4a7] hover:bg-black/[0.04] hover:text-[#55575b]"
              style={{ borderRadius: 6 }}
            >
              <Plus className="h-[13px] w-[13px]" strokeWidth={1.8} />
            </button>
          </>
        ) : (
          <>
            <span className="shrink-0 text-[#8b8d91]">
              {getColumnIcon(column)}
            </span>
            <span className="min-w-0 flex-1 truncate">
              {COLUMN_LABELS[column]}
            </span>
          </>
        )}
      </HeaderCell>
    );
  }

  function renderDataCell(
    person: Person,
    column: ColumnKey,
    rowBackground: string,
    isFirst: boolean,
  ) {
    if (column === "person") {
      const selected = selectedIds.has(person.id);

      return (
        <td
          key={column}
          className={[
            "h-[36px] border-b border-r border-[#ececef] px-[10px]",
            isFirst ? "sticky left-0 z-20 shadow-[1px_0_0_#ececef]" : "",
            rowBackground,
          ].join(" ")}
        >
          <div className="flex min-w-0 items-center gap-[9px]">
            <Checkbox
              checked={selected}
              label={`Select ${person.redditUsername}`}
              onChange={() => toggleRow(person.id)}
            />
            <button
              type="button"
              onClick={() => openPersonDetails(person)}
              className="flex min-w-0 flex-1 items-center gap-[9px] text-left"
              onMouseEnter={(event) =>
                schedulePersonHoverCard(person, event.currentTarget)
              }
              onMouseLeave={scheduleHoverClose}
            >
              <NeutralPersonAvatar
                username={person.redditUsername}
                avatarUrl={person.avatarUrl}
              />
              <span className="min-w-0 flex-1 truncate text-[13px] font-[500] text-[#303236] hover:underline">
                {person.redditUsername}
              </span>
            </button>
            <button
              type="button"
              aria-label={`Open comments for ${person.redditUsername}`}
              title="Open comments"
              onClick={() => openPersonDetails(person, "comments")}
              className="flex h-[22px] w-[22px] shrink-0 items-center justify-center text-[#9da0a5] opacity-0 transition-opacity hover:bg-black/[0.04] group-hover:opacity-100"
              style={{ borderRadius: 6 }}
            >
              <MessageCircle
                className="h-[12px] w-[12px]"
                strokeWidth={1.8}
              />
            </button>
          </div>
        </td>
      );
    }

    if (column === "whoTheyAre") {
      return (
        <td
          key={column}
          className={[
            "h-[36px] border-b border-r border-[#ececef] px-[10px]",
            isFirst ? "sticky left-0 z-20 shadow-[1px_0_0_#ececef]" : "",
            rowBackground,
          ].join(" ")}
        >
          {bulkProfileAnalysisRunning &&
          isPlaceholderWhoTheyAre(person.whoTheyAre) ? (
            <div
              className="h-[10px] w-[92px] animate-pulse rounded-[4px] bg-[#ececef]"
              aria-label="Loading relationship profile"
            />
          ) : resolveWhoTheyAreDisplay(person.whoTheyAre) ===
            "Profile unavailable" ? (
            <span
              className="text-[12.5px] text-[#9a9ca0]"
              title="Reddit profile is unavailable or no usable public profile evidence was found."
            >
              Profile unavailable
            </span>
          ) : resolveWhoTheyAreDisplay(person.whoTheyAre) ===
            "Analysis unavailable" ? (
            <span
              className="text-[12.5px] text-[#9a9ca0]"
              title="Bantico could not complete profile analysis for this Reddit user."
            >
              Analysis unavailable
            </span>
          ) : (
            renderEditableText(
              person,
              "whoTheyAre",
              resolveWhoTheyAreDisplay(person.whoTheyAre),
              { muted: isPlaceholderWhoTheyAre(person.whoTheyAre) },
            )
          )}
        </td>
      );
    }

    if (column === "stage") {
      return (
        <td
          key={column}
          className={[
            "h-[36px] overflow-hidden border-b border-r border-[#ececef] px-[10px]",
            isFirst ? "sticky left-0 z-20 shadow-[1px_0_0_#ececef]" : "",
            rowBackground,
          ].join(" ")}
        >
          {editingCell?.id === person.id && editingCell.field === "stage" ? (
            <select
              autoFocus
              value={person.stage}
              onChange={(event) => {
                const nextStage = event.target.value as Stage;

                updatePerson(person.id, {
                  stage: nextStage,
                });

                if (nextStage !== person.stage) {
                  trackAppDemoRelationshipList("Demo Relationship Stage Changed", {
                    from_stage: person.stage,
                    to_stage: nextStage,
                    method: "inline_edit",
                    source: "custom_relationship_list",
                    list_view: listMeta?.view || "table",
                  });
                }

                setEditingCell(null);
              }}
              onBlur={() => setEditingCell(null)}
              className="h-[28px] w-full border border-[#80acff] bg-[#FAFAFA] px-[6px] text-[13px] outline-none ring-2 ring-[#266df01a]"
              style={{ borderRadius: 6 }}
            >
              {STAGES.map((stage) => (
                <option key={stage} value={stage}>
                  {stage}
                </option>
              ))}
            </select>
          ) : (
            <button
              type="button"
              onDoubleClick={() =>
                setEditingCell({ id: person.id, field: "stage" })
              }
              className="flex w-full items-center truncate border-0 bg-transparent p-0 text-left shadow-none ring-0 outline-none"
              title="Double-click to edit"
            >
              <StagePill stage={person.stage} />
            </button>
          )}
        </td>
      );
    }

    if (column === "tags") {
      return (
        <td
          key={column}
          className={[
            "h-[36px] border-b border-r border-[#ececef] px-[10px]",
            isFirst ? "sticky left-0 z-20 shadow-[1px_0_0_#ececef]" : "",
            rowBackground,
          ].join(" ")}
        >
          {editingCell?.id === person.id && editingCell.field === "tags" ? (
            <TextEditor
              value={person.tags.join(", ")}
              onSave={(value) => {
                updatePerson(person.id, {
                  tags: Array.from(
                    new Set(
                      value
                        .split(",")
                        .map((tag) => tag.trim())
                        .filter(Boolean),
                    ),
                  ),
                });
                setEditingCell(null);
              }}
            />
          ) : (
            <button
              type="button"
              onDoubleClick={() =>
                setEditingCell({ id: person.id, field: "tags" })
              }
              className="flex h-full w-full min-w-0 flex-nowrap items-center gap-[5px] overflow-hidden whitespace-nowrap text-left"
              title="Double-click to edit tags"
            >
              {person.tags.length ? (
                person.tags.map((tag) => <TagPill key={tag} tag={tag} />)
              ) : bulkProfileAnalysisRunning &&
                isPlaceholderWhoTheyAre(person.whoTheyAre) ? (
                <div className="flex items-center gap-[5px]">
                  <div className="h-[18px] w-[76px] animate-pulse rounded-[6px] bg-[#ececef]" />
                  <div className="h-[18px] w-[58px] animate-pulse rounded-[6px] bg-[#ececef]" />
                </div>
              ) : (
                <span className="text-[13px] text-[#9a9ca0]">—</span>
              )}
            </button>
          )}
        </td>
      );
    }

    if (column === "nextStep") {
      return (
        <td
          key={column}
          className={[
            "h-[36px] border-b border-r border-[#ececef] px-[10px]",
            isFirst ? "sticky left-0 z-20 shadow-[1px_0_0_#ececef]" : "",
            rowBackground,
          ].join(" ")}
        >
          {renderEditableText(person, "nextStep", person.nextStep, {
            muted: person.nextStep === "Review relationship",
          })}
        </td>
      );
    }

    if (column === "lastInteraction") {
      return (
        <td
          key={column}
          className={[
            "h-[36px] border-b border-r border-[#ececef] px-[10px]",
            isFirst ? "sticky left-0 z-20 shadow-[1px_0_0_#ececef]" : "",
            rowBackground,
          ].join(" ")}
        >
          <span
            className={[
              "block truncate text-[13px]",
              getLastInteractionDisplay(person, relativeTimeNow) ===
              "No interaction"
                ? "text-[#9a9ca0]"
                : "text-[#24262b]",
            ].join(" ")}
          >
            {getLastInteractionDisplay(person, relativeTimeNow)}
          </span>
        </td>
      );
    }

    if (column === "addedAt") {
      return (
        <td
          key={column}
          className={[
            "h-[36px] border-b border-r border-[#ececef] px-[10px]",
            isFirst ? "sticky left-0 z-20 shadow-[1px_0_0_#ececef]" : "",
            rowBackground,
          ].join(" ")}
        >
          <span
            className={[
              "block truncate text-[13px]",
              person.addedAtMs ? "text-[#24262b]" : "text-[#9a9ca0]",
            ].join(" ")}
            title={
              person.addedAtMs
                ? new Date(person.addedAtMs).toLocaleString()
                : "Added time was not recorded"
            }
          >
            {getAddedDisplay(person, relativeTimeNow)}
          </span>
        </td>
      );
    }

    return (
      <td
        key={column}
        className={[
          "h-[36px] border-b border-r border-[#ececef] px-[10px]",
          isFirst ? "sticky left-0 z-20 shadow-[1px_0_0_#ececef]" : "",
          rowBackground,
        ].join(" ")}
      >
        {renderEditableText(person, "source", person.source, {
          muted: !person.source,
        })}
      </td>
    );
  }

  const pipelineGroups = useMemo(
    () =>
      STAGES.map((stage) => ({
        stage,
        people: rows.filter((person) => person.stage === stage),
      })),
    [rows],
  );

  const PIPELINE_STAGE_DOTS: Record<string, string> = {
    New: "#D4D4D8",
    Contacted: "#8B9CF6",
    Replied: "#D89A4A",
    Interested: "#F2B51D",
    Qualified: "#34B75B",
    "Call booked": "#C084FC",
    Customer: "#4593E6",
    Unqualified: "#E65036",
  };

  const renderPipelineCard = (person: Person) => {
    const isDragging = draggingPipelinePersonId === person.id;
    const redditUsername = normalizeRedditUsername(
      person.redditUsername,
    );
    const redditLabel = `u/${redditUsername}`;
    const redditProfileUrl =
      `https://www.reddit.com/user/${encodeURIComponent(redditUsername)}`;
    const roleLabel = resolveWhoTheyAreDisplay(person.whoTheyAre);
    const addedLabel = getAddedDisplay(person, relativeTimeNow);

    return (
      <article
        key={person.id}
        draggable
        onDragStart={(event) => {
          setDraggingPipelinePersonId(person.id);
          setPipelineMoveError("");
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", person.id);
        }}
        onDragEnd={() => {
          setDraggingPipelinePersonId(null);
          setDragOverPipelineStage(null);
        }}
        onClick={() => openPersonDetails(person)}
        className={[
          "group relative select-none rounded-[8px] border border-[#E2E2E2] bg-white p-[8px]",
          "shadow-[0_1px_2px_rgba(0,0,0,0.035)] transition-[border-color,box-shadow,opacity]",
          "hover:border-[#D5D5D5] hover:shadow-[0_2px_6px_rgba(0,0,0,0.055)]",
          isDragging ? "cursor-grabbing opacity-20" : "cursor-grab opacity-100",
        ].join(" ")}
      >
        <div
          className="absolute right-2 top-2 flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100"
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();

              const currentIndex = STAGES.indexOf(person.stage);
              const nextStage =
                STAGES[Math.min(currentIndex + 1, STAGES.length - 1)];

              if (nextStage && nextStage !== person.stage) {
                void movePipelinePersonToStage(person, nextStage);
              }
            }}
            className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#A1A1AA] hover:bg-[#F5F5F5] hover:text-[#181925]"
            aria-label="Move to next stage"
          >
            <ArrowRight className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              openPersonDetails(person);
            }}
            className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#A1A1AA] hover:bg-[#F5F5F5] hover:text-[#181925]"
            aria-label="Open relationship"
          >
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex min-w-0 items-center gap-2 pr-14">
          <NeutralPersonAvatar
            username={person.redditUsername}
            avatarUrl={person.avatarUrl}
            size={18}
          />

          <button
            type="button"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              openPersonDetails(person);
            }}
            className="min-w-0 truncate text-left text-[13px] font-medium leading-5 text-[#2F2F35] underline decoration-[#D8D8D8] underline-offset-[3px] hover:text-[#4F3BF4]"
            title={`Open ${redditLabel}`}
          >
            {redditLabel}
          </button>
        </div>

        <div className="mt-3 space-y-2 text-[12px] font-medium text-[#4B4B55]">
          <div className="flex items-center gap-2">
            <span className="flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-full border border-[#DADADA] text-[#777]">
              <ArrowRight className="h-2.5 w-2.5" />
            </span>
            <span className="truncate">
              {person.nextStep || "Review opportunity"}
            </span>
          </div>

          <div className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#666]">
            <UserRound className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
            <span className="truncate">{redditLabel}</span>
          </div>

          <a
            href={redditProfileUrl}
            target="_blank"
            rel="noreferrer"
            onClick={(event) => event.stopPropagation()}
            className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#666] hover:text-[#4F3BF4]"
          >
            <Globe2 className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
            <span className="truncate">{redditProfileUrl}</span>
          </a>

          {roleLabel && roleLabel !== "—" ? (
            <div className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#777]">
              <FileText className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
              <span className="truncate">{roleLabel}</span>
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="inline-flex h-[20px] items-center rounded-[5px] border-0 bg-[#FCE9DF] px-[6px] text-[11px] font-[500] leading-[16px] text-[#B2552A]">
                {person.source || "Reddit"}
              </span>
            </div>

            <span className="flex shrink-0 items-center gap-1 text-[11px] text-[#9A9AA3]">
              <Calendar className="h-3 w-3 shrink-0" />
              <span className="truncate">
                {addedLabel === "—" ? "No activity" : addedLabel}
              </span>
            </span>
          </div>
        </div>
      </article>
    );
  };

  const renderPipelineBoard = () => (
    <div className="hide-scrollbar relative h-full min-h-0 flex-1 overflow-auto bg-[#FAFAFA] [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
      {workspaceLoadError && rows.length === 0 ? (
        <div className="mx-6 mt-3 rounded-[8px] border border-[#f0d6d2] bg-[#fff8f7] px-3 py-2 text-[12px] font-medium text-[#9a4f46]">
          {workspaceLoadError}
        </div>
      ) : null}

      {pipelineMoveError ? (
        <div className="mx-6 mt-3 rounded-[8px] border border-[#f0d6d2] bg-[#fff8f7] px-3 py-2 text-[12px] font-medium text-[#9a4f46]">
          {pipelineMoveError}
        </div>
      ) : null}

      <div
        className="inline-flex h-full min-h-full space-x-0 px-[4px] pb-0 pt-[6px] align-top md:pl-[24px] md:pr-[8px]"
        style={{ minWidth: `${Math.max(1, STAGES.length) * 246 + 32}px` }}
      >
        {relationshipsLoading || listMetadataLoading
          ? STAGES.map((stage, index) => (
              <div
                key={`${stage}-loading`}
                className="flex h-full w-[246px] shrink-0 flex-col bg-[#FAFAFA] px-1.5"
              >
                <div className="mb-[3px] flex h-[34px] items-center justify-between rounded-[8px] px-1.5 py-1.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-[9px] w-[9px] shrink-0 rounded-full"
                      style={{
                        backgroundColor:
                          PIPELINE_STAGE_DOTS[stage] || "#94A3B8",
                      }}
                    />
                    <span className="truncate text-[13px] font-semibold text-[#2F2F35]">
                      {stage}
                    </span>
                    <span className="flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-[#F2F2F2] px-1 text-[10px] font-semibold text-[#8A8A8F]">
                      0
                    </span>
                  </div>
                </div>

                <div className="mb-[7px] flex h-[32px] items-center gap-2 rounded-[6px] border border-[#ECECEC] bg-white px-3 text-[12px] font-medium text-[#B8B8BE]">
                  <Plus className="h-3.5 w-3.5 text-[#C9C9CF]" />
                  Create opportunity
                </div>

                <div className="flex flex-col gap-2 pb-4">
                  {Array.from({
                    length: index === 0 ? 3 : index === 1 ? 2 : 1,
                  }).map((_, cardIndex) => (
                    <div
                      key={`${stage}-shimmer-${cardIndex}`}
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
                      </div>
                    </div>
                  ))}
                </div>

                <div className="sticky bottom-0 mt-auto flex h-[36px] shrink-0 items-center justify-center bg-[#FAFAFA] px-2 text-[12px] font-medium text-[#C0C0C6]">
                  <span>+ Add summary</span>
                </div>
              </div>
            ))
          : pipelineGroups.map(({ stage, people: stagePeople }) => {
              const isDropTarget =
                dragOverPipelineStage === stage &&
                Boolean(draggingPipelinePersonId);

              return (
                <section
                  key={stage}
                  onDragOver={(event) => {
                    if (!draggingPipelinePersonId) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    setDragOverPipelineStage(stage);
                  }}
                  onDragEnter={(event) => {
                    if (!draggingPipelinePersonId) return;
                    event.preventDefault();
                    setDragOverPipelineStage(stage);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();

                    const draggedId =
                      draggingPipelinePersonId ||
                      event.dataTransfer.getData("text/plain");

                    const person = rows.find(
                      (item) => item.id === draggedId,
                    );

                    if (person) {
                      void movePipelinePersonToStage(person, stage);
                    } else {
                      setDraggingPipelinePersonId(null);
                      setDragOverPipelineStage(null);
                    }
                  }}
                  className={[
                    "relative flex h-full w-[246px] shrink-0 flex-col overflow-x-hidden px-1.5 transition-colors duration-150",
                    isDropTarget
                      ? "bg-[#F7F7FF] ring-1 ring-inset ring-[#DAD7FF]"
                      : "bg-[#FAFAFA]",
                  ].join(" ")}
                >
                  <div className="mb-[3px] flex h-[34px] items-center justify-between rounded-[8px] px-1.5 py-1.5 hover:bg-[#F5F5F5]">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-[12px] w-[12px] shrink-0 rounded-full border border-white shadow-[0_0_0_1px_rgba(0,0,0,0.10)]"
                        style={{
                          backgroundColor:
                            PIPELINE_STAGE_DOTS[stage] || "#94A3B8",
                        }}
                      />
                      <span className="truncate text-[12px] font-semibold text-[#343434]">
                        {stage}
                      </span>
                      <span className="flex h-[17px] min-w-[17px] items-center justify-center rounded-[5px] bg-[#F2F2F2] px-1 text-[10px] font-semibold text-[#777]">
                        {stagePeople.length}
                      </span>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={openRelationshipPicker}
                        className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#8A8A8F] hover:bg-[#F5F5F5] hover:text-[#181925]"
                        aria-label={`Add relationship to ${stage}`}
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#B1B1B7] hover:bg-[#F5F5F5] hover:text-[#181925]"
                        aria-label={`${stage} column actions`}
                      >
                        <GripVertical className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={openRelationshipPicker}
                    className="mb-[7px] flex h-[32px] w-full items-center gap-2 rounded-[6px] border border-[#E2E2E2] bg-white px-3 text-left text-[12px] font-medium text-[#777] shadow-[0_1px_2px_rgba(0,0,0,0.02)] hover:border-[#D8D8D8] hover:bg-[#F8F8F8] hover:text-[#333]"
                  >
                    <Plus className="h-3.5 w-3.5 text-[#999]" />
                    Create opportunity
                  </button>

                  <div className="flex flex-col gap-[7px] pb-4">
                    {stagePeople.map(renderPipelineCard)}
                  </div>

                  <div className="sticky bottom-0 mt-auto shrink-0 bg-[#FAFAFA]">
                    <button
                      type="button"
                      className="flex h-[36px] w-full items-center justify-center rounded-[6px] px-2 text-[12px] font-medium text-[#8A8A8A] transition-colors hover:bg-[#F2F2F2] hover:text-[#343434]"
                    >
                      <span>+ Add summary</span>
                    </button>
                  </div>
                </section>
              );
            })}
      </div>
    </div>
  );

  return (
    <main
      className="relative flex h-[100dvh] min-h-0 w-full min-w-0 flex-col overflow-hidden bg-[#FAFAFA] text-[#101112]"
      style={{
        fontFamily:
          "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      }}
      onClick={() => {
        setOpenMenu(null);
        setColumnMenu(null);
        setAddColumnMenu(null);
      }}
    >
      <header className="flex h-[48px] shrink-0 items-center justify-between border-b border-[#ececef] bg-[#FAFAFA] px-[12px]">
        <div className="flex min-w-0 items-center gap-[8px]">
          <button
            type="button"
            aria-label="Toggle sidebar"
            className="flex h-[28px] w-[28px] shrink-0 items-center justify-center text-[#4f5155] hover:bg-black/[0.04]"
            style={{ borderRadius: 7 }}
          >
            <PanelLeft className="h-[15px] w-[15px]" strokeWidth={1.8} />
          </button>

          <div className="flex min-w-0 items-center gap-[7px]">
            <UsersRound className="h-[15px] w-[15px] shrink-0 text-[#55575b]" strokeWidth={1.8} />
            <h1 className="truncate text-[14px] font-[500] text-[#26272a]">
              {listMeta?.name || (listMetadataLoading ? "Loading…" : "Relationships")}
            </h1>
          </div>

          <button
            type="button"
            className="inline-flex h-[30px] items-center gap-[6px] border border-[#DEDFE1] bg-[#F2F2F2] px-[9px] text-[13px] font-[500] text-[#303236] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-colors hover:bg-[#ECECEC]"
            style={{ borderRadius: 8 }}
          >
            <Rows3 className="h-[14px] w-[14px]" strokeWidth={1.8} />
            {listMeta?.view === "pipeline"
              ? "Pipeline"
              : listMeta?.view === "watchlist"
                ? "Watchlist"
                : "Table"}
          </button>

          <button
            type="button"
            aria-label="Add view"
            className="flex h-[28px] w-[28px] shrink-0 items-center justify-center text-[#77797d] hover:bg-black/[0.04]"
            style={{ borderRadius: 7 }}
          >
            <Plus className="h-[15px] w-[15px]" strokeWidth={1.8} />
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-[10px]">
          <div className="relative" onClick={(event) => event.stopPropagation()}>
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
              onClick={() =>
                setOpenMenu((current) =>
                  current === "import" ? null : "import",
                )
              }
              className="inline-flex h-[32px] items-center gap-[6px] bg-transparent px-[9px] text-[13px] font-[500] text-[#2F3033] transition-colors hover:bg-black/[0.035]"
              style={{ borderRadius: 8 }}
            >
              <Download className="h-[14px] w-[14px]" strokeWidth={1.8} />
              Import / Export
              <ChevronDown className="h-[13px] w-[13px] text-[#7b7d81]" />
            </button>

            {openMenu === "import" ? (
              <div
                className="absolute right-0 top-[35px] z-50 w-[190px] border border-[#dedfe2] bg-white p-[5px] shadow-[0_10px_26px_rgba(16,17,18,0.12)]"
                style={{ borderRadius: 8 }}
              >
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    importFileInputRef.current?.click();
                  }}
                  className="flex h-[34px] w-full items-center px-[8px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04]"
                  style={{ borderRadius: 7 }}
                >
                  Import CSV
                </button>
                <button
                  type="button"
                  onClick={exportCurrentView}
                  className="flex h-[34px] w-full items-center px-[8px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04]"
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
            onClick={openRelationshipPicker}
            className="inline-flex h-[32px] items-center gap-[6px] border border-[#DEDFE1] bg-white px-[11px] text-[13px] font-[500] text-[#252629] shadow-[0_1px_2px_rgba(0,0,0,0.06)] transition-[background-color,border-color,box-shadow] hover:border-[#D5D6D8] hover:bg-[#F8F8F8] hover:shadow-[0_1px_3px_rgba(0,0,0,0.08)]"
            style={{ borderRadius: 8 }}
          >
            <Plus className="h-[14px] w-[14px]" strokeWidth={1.8} />
            Create relationship
          </button>
        </div>
      </header>

      <div className="relative flex h-[48px] shrink-0 items-center justify-between border-b border-[#ececef] bg-[#FAFAFA] px-[12px]">
        <div className="flex items-center gap-[8px]">
          <div className="relative" onClick={(event) => event.stopPropagation()}>
            <button
              type="button"
              onClick={() =>
                setOpenMenu((current) =>
                  current === "filter" ? null : "filter",
                )
              }
              className={[
                "inline-flex h-[30px] items-center gap-[6px] border px-[10px] text-[13px] font-[500] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-[background-color,border-color,box-shadow]",
                stageFilters.length > 0 || openMenu === "filter"
                  ? "border-[#D5D6D8] bg-[#F2F2F2] text-[#252629]"
                  : "border-[#DEDFE1] bg-white text-[#303236] hover:border-[#D5D6D8] hover:bg-[#F8F8F8]",
              ].join(" ")}
              style={{ borderRadius: 8 }}
            >
              <Filter className="h-[14px] w-[14px]" strokeWidth={1.8} />
              Filter
            </button>

            {openMenu === "filter" ? (
              <div
                className="absolute left-0 top-[35px] z-50 w-[220px] border border-[#dedfe2] bg-white p-[6px] shadow-[0_10px_26px_rgba(16,17,18,0.12)]"
                style={{ borderRadius: 8 }}
              >
                <div className="flex items-center justify-between px-[7px] py-[5px]">
                  <span className="text-[12px] font-[550] text-[#8a8c90]">
                    Stage
                  </span>
                  {stageFilters.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setStageFilters([])}
                      className="text-[12px] font-[500] text-[#266df0]"
                    >
                      Clear
                    </button>
                  ) : null}
                </div>

                {STAGES.map((stage) => (
                  <button
                    key={stage}
                    type="button"
                    onClick={() => toggleStageFilter(stage)}
                    className="flex h-[34px] w-full items-center gap-[8px] px-[7px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04]"
                    style={{ borderRadius: 7 }}
                  >
                    <span
                      className={[
                        "flex h-[16px] w-[16px] items-center justify-center border",
                        stageFilters.includes(stage)
                          ? "border-[#3f4145] bg-[#3f4145] text-white"
                          : "border-[#d8d9dc] bg-white text-transparent",
                      ].join(" ")}
                      style={{ borderRadius: 5 }}
                    >
                      <Check className="h-[10px] w-[10px]" strokeWidth={2.5} />
                    </span>
                    {stage}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div
            className="flex items-center"
            onClick={(event) => event.stopPropagation()}
          >
            {isSearchOpen ? (
              <div
                className="flex h-[30px] w-[250px] items-center gap-[7px] border border-[#DEDFE1] bg-white px-[8px] shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                style={{ borderRadius: 8 }}
              >
                <Search
                  className="h-[14px] w-[14px] shrink-0 text-[#73767b]"
                  strokeWidth={1.8}
                />

                <input
                  ref={searchInputRef}
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      setSearchQuery("");
                      setIsSearchOpen(false);
                    }
                  }}
                  placeholder="Search relationships..."
                  aria-label="Search relationships"
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-[#303236] outline-none placeholder:text-[#9a9ca0]"
                />

                <button
                  type="button"
                  aria-label="Close relationship search"
                  onClick={() => {
                    setSearchQuery("");
                    setIsSearchOpen(false);
                  }}
                  className="flex h-[20px] w-[20px] shrink-0 items-center justify-center text-[#8a8c90] hover:bg-black/[0.04] hover:text-[#303236]"
                  style={{ borderRadius: 5 }}
                >
                  <X className="h-[12px] w-[12px]" strokeWidth={1.8} />
                </button>
              </div>
            ) : (
              <button
                type="button"
                aria-label="Search relationships"
                onClick={() => {
                  setOpenMenu(null);
                  setIsSearchOpen(true);

                  window.requestAnimationFrame(() => {
                    searchInputRef.current?.focus();
                  });
                }}
                className="flex h-[30px] w-[30px] items-center justify-center border border-[#DEDFE1] bg-white text-[#303236] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-[background-color,border-color,box-shadow] hover:border-[#D5D6D8] hover:bg-[#F8F8F8]"
                style={{ borderRadius: 8 }}
              >
                <Search className="h-[14px] w-[14px]" strokeWidth={1.8} />
              </button>
            )}
          </div>
        </div>

        <div className="relative" onClick={(event) => event.stopPropagation()}>
          <button
            type="button"
            onClick={() =>
              setOpenMenu((current) => (current === "view" ? null : "view"))
            }
            className="inline-flex h-[30px] items-center gap-[6px] border border-[#DEDFE1] bg-white px-[10px] text-[13px] font-[500] text-[#303236] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-[background-color,border-color,box-shadow] hover:border-[#D5D6D8] hover:bg-[#F8F8F8]"
            style={{ borderRadius: 8 }}
          >
            <SlidersHorizontal className="h-[14px] w-[14px]" strokeWidth={1.8} />
            Display
          </button>

          {openMenu === "view" ? (
            <div
              className="absolute right-0 top-[35px] z-50 w-[230px] border border-[#dedfe2] bg-white p-[6px] shadow-[0_10px_26px_rgba(16,17,18,0.12)]"
              style={{ borderRadius: 8 }}
            >
              <div className="px-[7px] py-[6px] text-[12px] font-[550] text-[#8a8c90]">
                {listMeta?.view === "pipeline"
                  ? "Pipeline settings"
                  : "Table settings"}
              </div>
              <button
                type="button"
                onClick={() => setColumnWidths(DEFAULT_COLUMN_WIDTHS)}
                className="flex h-[34px] w-full items-center px-[7px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04]"
                style={{ borderRadius: 7 }}
              >
                Reset column widths
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="flex h-[34px] w-full items-center px-[7px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04]"
                style={{ borderRadius: 7 }}
              >
                Refresh relationships
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-[#FAFAFA]">
        {listMetadataLoading ? (
          <div className="flex h-full w-full items-center justify-center bg-[#FAFAFA] text-[13px] text-[#8a8c90]">
            Loading list view…
          </div>
        ) : listMeta?.view === "pipeline" ? (
          renderPipelineBoard()
        ) : listMeta ? (
        <>
        <div
          ref={tableScrollRef}
          onScroll={() => {
            syncStickyFooter();
            setPersonHoverCard(null);
          }}
          className={[
            "h-full w-full bg-[#FAFAFA] [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden",
            !relationshipsLoading &&
            !listMetadataLoading &&
            !workspaceLoadError &&
            rows.length === 0
              ? "overflow-hidden"
              : "overflow-auto",
          ].join(" ")}
          style={{ paddingBottom: 36 }}
        >
          <table
          className="table-fixed border-separate border-spacing-0 text-[13px]"
          style={{ width: totalTableWidth, minWidth: "100%" }}
        >
          <colgroup>
            {visibleColumnOrder.map((column) => (
              <col key={column} style={{ width: columnWidths[column] }} />
            ))}
            <col style={{ width: 340 }} />
          </colgroup>

          <thead className="sticky top-0 z-40 bg-[#FAFAFA]">
            <tr>
              {visibleColumnOrder.map((column, index) =>
                renderHeader(column, index === 0),
              )}
              <th className="h-[40px] border-b border-[#ececef] bg-[#FAFAFA] px-[12px] text-left font-[450] text-[#77797d]">
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    openAddColumnPicker(event.currentTarget);
                  }}
                  className="inline-flex items-center gap-[7px] text-[13px] hover:text-[#303236]"
                >
                  <Plus className="h-[14px] w-[14px]" strokeWidth={1.8} />
                  Add column
                </button>
              </th>
            </tr>
          </thead>

          <tbody>
            {workspaceLoadError && rows.length === 0 ? (
              <tr>
                <td
                  colSpan={visibleColumnOrder.length + 1}
                  className="h-[90px] border-b border-[#ececef] bg-[#FAFAFA] px-[18px] text-[13px] text-[#b42318]"
                >
                  {workspaceLoadError}
                </td>
              </tr>
            ) : relationshipsLoading
              ? Array.from({ length: 12 }).map((_, index) => (
                  <tr key={`relationship-skeleton-${index}`}>
                    {visibleColumnOrder.map((column, cellIndex) => {
                      const width = columnWidths[column];
                      return (
                        <td
                          key={column}
                          className="h-[36px] border-b border-r border-[#ececef] bg-[#FAFAFA] px-[10px]"
                          style={{ width }}
                        >
                          <div
                            className="h-[10px] animate-pulse rounded-[4px] bg-[#ececef]"
                            style={{
                              width: `${Math.max(42, Math.min(130, width * (0.28 + ((index + cellIndex) % 4) * 0.08)))}px`,
                            }}
                          />
                        </td>
                      );
                    })}
                    <td className="h-[36px] border-b border-[#ececef] bg-[#FAFAFA]" />
                  </tr>
                ))
              : rows.length === 0
                ? null
                : rows.map((person) => {
                  const selected = selectedIds.has(person.id);
                  const rowBackground = selected
                    ? "bg-[#f3f1ff]"
                    : "bg-[#FAFAFA]";

                  return (
                    <tr
                      key={person.id}
                      className={[
                        "group",
                        selected ? "bg-[#f3f1ff]" : "hover:bg-[#FAFAFA]",
                      ].join(" ")}
                    >
                      {visibleColumnOrder.map((column, index) =>
                        renderDataCell(
                          person,
                          column,
                          rowBackground,
                          index === 0,
                        ),
                      )}

                      <td
                        className={[
                          "h-[36px] border-b border-[#ececef]",
                          selected ? "bg-[#f3f1ff]" : "bg-[#FAFAFA]",
                        ].join(" ")}
                      />
                    </tr>
                  );
                })}
          </tbody>
        </table>
        </div>

        {!relationshipsLoading &&
        !listMetadataLoading &&
        !workspaceLoadError &&
        rows.length === 0 ? (
          <div className="absolute inset-x-0 top-[40px] z-30 flex justify-center bg-[#FAFAFA] pt-[28px]">
            <div className="w-full max-w-[420px] px-4 text-center">
              <div className="text-[14px] font-[550] text-[#303236]">
                This list is empty
              </div>
              <div className="mt-1 text-[12.5px] leading-5 text-[#8a8c90]">
                Add only the relationships you want in{" "}
                {listMeta?.name || "this list"}.
              </div>
              <button
                type="button"
                onClick={openRelationshipPicker}
                className="mt-4 inline-flex h-[30px] items-center gap-[6px] rounded-[6px] border border-[#dedfe2] bg-white px-[10px] text-[13px] font-[500] text-[#303236] hover:bg-[#f6f6f6]"
              >
                <Plus className="h-[14px] w-[14px]" strokeWidth={1.8} />
                Add relationship
              </button>
            </div>
          </div>
        ) : null}

        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 z-50 h-[36px] overflow-hidden border-t border-[#ececef] bg-[#FAFAFA]"
          aria-label="Table calculations"
        >
          <div
            ref={footerTrackRef}
            className="grid h-[36px] will-change-transform"
            style={{
              width: totalTableWidth,
              gridTemplateColumns: `${visibleColumnOrder
                .map((column) => `${columnWidths[column]}px`)
                .join(" ")} 340px`,
            }}
          >
            {visibleColumnOrder.map((column, index) => (
              <div
                key={column}
                className={[
                  "flex h-[36px] items-center border-r border-[#ececef] bg-[#FAFAFA] px-[10px] text-[13px]",
                  index === 0
                    ? "justify-end text-right font-[500] text-[#4e5054]"
                    : "justify-center text-center text-[#8a8c90]",
                ].join(" ")}
              >
                {index === 0
                  ? workspaceLoadError && rows.length === 0
                    ? "Load error"
                    : relationshipsLoading || listMetadataLoading
                      ? "Loading…"
                      : `${rows.length} count`
                  : "+ Add calculation"}
              </div>
            ))}

            <div className="h-[36px] bg-[#FAFAFA]" />
          </div>
        </div>
        </>
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-[#FAFAFA] text-[13px] text-[#8a8c90]">
            This list could not be loaded.
          </div>
        )}
      </div>

      {selectedIds.size > 0 && listMeta?.view !== "pipeline" ? (
        <div
          className="pointer-events-auto absolute bottom-[62px] left-1/2 z-50 flex -translate-x-1/2 items-center border border-black/[0.08] bg-[#FAFAFA] p-[5px] shadow-[0_4px_12px_-2px_rgba(24,41,75,0.16),0_4px_8px_-4px_rgba(28,40,64,0.12)]"
          style={{ borderRadius: 14 }}
        >
          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            className="flex h-[30px] items-center gap-[6px] px-[7px] text-[13px] text-[#55575b] hover:bg-[#FAFAFA]"
            style={{ borderRadius: 7 }}
          >
            <span
              className="bg-[#8677ff] px-[5px] py-[1px] text-[12px] font-[600] text-white"
              style={{ borderRadius: 5 }}
            >
              {selectedIds.size}
            </span>
            Selected
            <X className="h-[13px] w-[13px]" />
          </button>
          <span className="mx-[3px] h-[18px] w-px bg-[#e4e5e7]" />
          {["Add to list", "Prepare outreach", "Run workflow"].map((label) => (
            <button
              key={label}
              type="button"
              className="h-[30px] px-[9px] text-[13px] font-[500] text-[#303236] hover:bg-[#FAFAFA]"
              style={{ borderRadius: 7 }}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            className="flex h-[30px] items-center gap-[5px] px-[9px] text-[13px] font-[500] text-[#303236] hover:bg-[#FAFAFA]"
            style={{ borderRadius: 7 }}
          >
            More
            <ChevronDown className="h-[13px] w-[13px]" />
          </button>
        </div>
      ) : null}

      <div
        ref={dropIndicatorRef}
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-[310] w-[2px] bg-[#8677ff] opacity-0 shadow-[0_0_0_1px_rgba(134,119,255,0.18)]"
        style={{
          transform: "translate3d(-10000px, -10000px, 0)",
          willChange: "transform",
        }}
      />

      <div
        ref={dragPreviewRef}
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-[300] flex h-[40px] items-center gap-[7px] overflow-hidden rounded-[8px] border border-[#d9d2ff] bg-[#FAFAFA]/95 px-[10px] text-[13px] font-[500] text-[#4f3fa4] opacity-0 shadow-[0_10px_24px_rgba(28,40,64,0.18)] backdrop-blur-sm"
        style={{
          transform: "translate3d(-10000px, -10000px, 0)",
          transition: "opacity 80ms ease",
          willChange: "transform",
        }}
      >
        <GripVertical className="h-[14px] w-[14px] shrink-0" strokeWidth={1.8} />
        <span className="min-w-0 flex-1 truncate">
          {draggingColumn ? COLUMN_LABELS[draggingColumn] : ""}
        </span>
      </div>

      {columnMenu && typeof document !== "undefined"
        ? createPortal(
            <div
              role="menu"
              aria-label={`${COLUMN_LABELS[columnMenu.column]} column actions`}
              onClick={(event) => event.stopPropagation()}
              className="fixed z-[400] w-[194px] rounded-[10px] border border-black/[0.08] bg-[#FAFAFA] p-[5px] text-[#4f5155] shadow-[0_12px_34px_rgba(28,40,64,0.16)]"
              style={{
                top: columnMenu.top,
                left: columnMenu.left,
              }}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setSortState({
                    column: columnMenu.column,
                    direction: "asc",
                  });
                  setColumnMenu(null);
                }}
                className={[
                  "flex h-[32px] w-full items-center gap-[8px] rounded-[7px] px-[8px] text-left text-[13px] hover:bg-black/[0.04]",
                  sortState?.column === columnMenu.column &&
                  sortState.direction === "asc"
                    ? "bg-black/[0.035] text-[#303236]"
                    : "",
                ].join(" ")}
              >
                <ArrowUp className="h-[15px] w-[15px] shrink-0" strokeWidth={1.8} />
                <span className="min-w-0 flex-1 truncate">Sort ascending</span>
                {sortState?.column === columnMenu.column &&
                sortState.direction === "asc" ? (
                  <Check className="h-[13px] w-[13px] shrink-0" strokeWidth={2} />
                ) : null}
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setSortState({
                    column: columnMenu.column,
                    direction: "desc",
                  });
                  setColumnMenu(null);
                }}
                className={[
                  "flex h-[32px] w-full items-center gap-[8px] rounded-[7px] px-[8px] text-left text-[13px] hover:bg-black/[0.04]",
                  sortState?.column === columnMenu.column &&
                  sortState.direction === "desc"
                    ? "bg-black/[0.035] text-[#303236]"
                    : "",
                ].join(" ")}
              >
                <ArrowDown className="h-[15px] w-[15px] shrink-0" strokeWidth={1.8} />
                <span className="min-w-0 flex-1 truncate">Sort descending</span>
                {sortState?.column === columnMenu.column &&
                sortState.direction === "desc" ? (
                  <Check className="h-[13px] w-[13px] shrink-0" strokeWidth={2} />
                ) : null}
              </button>

              <div className="my-[4px] h-px bg-[#e5e6e8]" />

              <button
                type="button"
                role="menuitem"
                disabled={activeColumnMenuIndex <= 0}
                onClick={() => moveColumnOneStep(columnMenu.column, "left")}
                className="flex h-[32px] w-full items-center gap-[8px] rounded-[7px] px-[8px] text-left text-[13px] hover:bg-black/[0.04] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <ArrowLeft className="h-[15px] w-[15px] shrink-0" strokeWidth={1.8} />
                <span className="min-w-0 flex-1 truncate">Move left</span>
              </button>

              <button
                type="button"
                role="menuitem"
                disabled={
                  activeColumnMenuIndex === -1 ||
                  activeColumnMenuIndex >= visibleColumnOrder.length - 1
                }
                onClick={() => moveColumnOneStep(columnMenu.column, "right")}
                className="flex h-[32px] w-full items-center gap-[8px] rounded-[7px] px-[8px] text-left text-[13px] hover:bg-black/[0.04] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <ArrowRight className="h-[15px] w-[15px] shrink-0" strokeWidth={1.8} />
                <span className="min-w-0 flex-1 truncate">Move right</span>
              </button>

              <div className="my-[4px] h-px bg-[#e5e6e8]" />

              <button
                type="button"
                role="menuitem"
                disabled={
                  columnMenu.column === "person" ||
                  visibleColumnOrder.length <= 1
                }
                onClick={() => hideColumn(columnMenu.column)}
                className="flex h-[32px] w-full items-center gap-[8px] rounded-[7px] px-[8px] text-left text-[13px] hover:bg-black/[0.04] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <EyeOff className="h-[15px] w-[15px] shrink-0" strokeWidth={1.8} />
                <span className="min-w-0 flex-1 truncate">Hide column</span>
              </button>
            </div>,
            document.body,
          )
        : null}

      {addColumnMenu && typeof document !== "undefined"
        ? createPortal(
            <div
              role="menu"
              aria-label="Add column"
              onClick={(event) => event.stopPropagation()}
              className="fixed z-[400] w-[220px] rounded-[10px] border border-black/[0.08] bg-[#FAFAFA] p-[5px] text-[#4f5155] shadow-[0_12px_34px_rgba(28,40,64,0.16)]"
              style={{
                top: addColumnMenu.top,
                left: addColumnMenu.left,
              }}
            >
              {hiddenColumnItems.length > 0 ? (
                hiddenColumnItems.map((column) => (
                  <button
                    key={column}
                    type="button"
                    role="menuitem"
                    onClick={() => showColumn(column)}
                    className="flex h-[32px] w-full items-center gap-[8px] rounded-[7px] px-[8px] text-left text-[13px] hover:bg-black/[0.04]"
                  >
                    <span className="shrink-0 text-[#77797d]">
                      {getColumnIcon(column)}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {COLUMN_LABELS[column]}
                    </span>
                  </button>
                ))
              ) : (
                <div className="px-[8px] py-[9px] text-[12px] text-[#8a8c90]">
                  All People columns are visible.
                </div>
              )}
            </div>,
            document.body,
          )
        : null}

      {personHoverCard && typeof document !== "undefined"
        ? createPortal(
            <PersonHoverCard
              card={personHoverCard}
              onMouseEnter={cancelHoverClose}
              onMouseLeave={scheduleHoverClose}
              onOpenPerson={openPersonDetails}
              onOpenEvidence={openPersonEvidence}
              onPrepareListMenu={preparePersonListMenu}
              onAddToList={addPersonToList}
              onAddWatchlist={addPersonToWatchlist}
              relationshipLists={relationshipLists}
              listMembershipIds={
                listMenuPerson &&
                normalizeRedditUsername(
                  listMenuPerson.redditUsername,
                ).toLowerCase() ===
                  normalizeRedditUsername(
                    personHoverCard.person.redditUsername,
                  ).toLowerCase()
                  ? listMenuMembershipIds
                  : new Set<string>(listId ? [listId] : [])
              }
              listMembershipLoading={
                Boolean(listMenuLoading) &&
                Boolean(listMenuPerson) &&
                normalizeRedditUsername(
                  listMenuPerson?.redditUsername || "",
                ).toLowerCase() ===
                  normalizeRedditUsername(
                    personHoverCard.person.redditUsername,
                  ).toLowerCase()
              }
              listActionLoadingId={listActionLoadingId}
              isWatchlisted={watchlistedUsernames.has(
                normalizeRedditUsername(
                  personHoverCard.person.redditUsername,
                ).toLowerCase(),
              )}
            />,
            document.body,
          )
        : null}

      {showNewPersonModal ? (
        <div
          role="presentation"
          onMouseDown={closeRelationshipPicker}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/[0.16] p-[20px]"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-person-title"
            onMouseDown={(event) => event.stopPropagation()}
            className="w-full max-w-[560px] overflow-hidden border border-[#dddddf] bg-white shadow-[0_18px_60px_rgba(16,17,18,0.18)]"
            style={{ borderRadius: 8 }}
          >
            <div className="flex h-[48px] items-center justify-between border-b border-[#ececef] px-[14px]">
              <div className="flex items-center gap-[8px]">
                <span className="flex h-[20px] w-[20px] items-center justify-center text-[#6f7175]">
                  <UserRound className="h-[14px] w-[14px]" strokeWidth={2} />
                </span>
                <h2
                  id="new-person-title"
                  className="text-[14px] font-[600] text-[#26272a]"
                >
                  Add relationship
                </h2>
              </div>
              <button
                type="button"
                onClick={closeRelationshipPicker}
                disabled={relationshipCreating}
                className="flex h-[24px] w-[24px] items-center justify-center text-[#6f7175] hover:bg-black/[0.04] disabled:opacity-50"
                style={{ borderRadius: 5 }}
              >
                <X className="h-[15px] w-[15px]" />
              </button>
            </div>

            <div className="border-b border-[#ececef] px-[14px] pb-[12px] pt-[13px]">
              <p className="mb-[10px] text-[12px] leading-[18px] text-[#77797d]">
                Choose someone from an existing conversation or your opportunity
                feed. New relationships cannot be created from a random username.
              </p>

              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-[10px] top-1/2 h-[14px] w-[14px] -translate-y-1/2 text-[#9a9ca0]"
                  strokeWidth={1.8}
                />
                <input
                  autoFocus
                  value={relationshipCandidateQuery}
                  onChange={(event) =>
                    setRelationshipCandidateQuery(event.target.value)
                  }
                  placeholder="Search people from conversations and opportunities"
                  className="h-[34px] w-full border border-[#dcdde0] bg-white pl-[32px] pr-[9px] text-[13px] text-[#26272a] outline-none placeholder:text-[#9a9ca0] focus:border-[#b9bbbf]"
                  style={{ borderRadius: 6 }}
                />
              </div>

              <div className="mt-[9px] flex items-center gap-[6px]">
                {([
                  ["all", "All"],
                  ["conversation", "Conversations"],
                  ["opportunity", "Opportunity feed"],
                ] as const).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setRelationshipCandidateSource(value)}
                    className={[
                      "h-[28px] px-[9px] text-[12px] font-[500]",
                      relationshipCandidateSource === value
                        ? "bg-[#f1f1f1] text-[#252629]"
                        : "bg-transparent text-[#67696d] hover:bg-[#f6f6f6]",
                    ].join(" ")}
                    style={{ borderRadius: 6 }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="max-h-[360px] min-h-[250px] overflow-y-auto p-[7px]">
              {relationshipCandidateError ? (
                <div className="m-[7px] rounded-[8px] border border-[#efd7d2] bg-[#fff7f5] px-[10px] py-[9px] text-[12px] text-[#8b3b2e]">
                  {relationshipCandidateError}
                </div>
              ) : null}

              {relationshipCandidatesLoading &&
              availableRelationshipCandidates.length === 0 ? (
                <div className="flex min-h-[220px] items-center justify-center text-[13px] text-[#8a8c90]">
                  Loading people from conversations and opportunity feed…
                </div>
              ) : availableRelationshipCandidates.length > 0 ? (
                <div className="space-y-[2px]">
                  {availableRelationshipCandidates.map((candidate) => {
                    const selected =
                      selectedRelationshipCandidate?.id === candidate.id;
                    const sourceLabel =
                      candidate.origin === "conversation"
                        ? "Conversation"
                        : "Opportunity feed";

                    return (
                      <button
                        key={candidate.id}
                        type="button"
                        onClick={() => setSelectedRelationshipCandidate(candidate)}
                        onDoubleClick={() => {
                          setSelectedRelationshipCandidate(candidate);
                        }}
                        className={[
                          "flex min-h-[54px] w-full items-center gap-[10px] px-[9px] py-[7px] text-left transition-colors",
                          selected
                            ? "bg-[#f2f2f2]"
                            : "hover:bg-black/[0.03]",
                        ].join(" ")}
                        style={{ borderRadius: 6 }}
                      >
                        <NeutralPersonAvatar
                          username={candidate.redditUsername}
                          avatarUrl={candidate.avatarUrl}
                          size={30}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex min-w-0 items-center gap-[7px]">
                            <span className="truncate text-[13px] font-[550] text-[#303236]">
                              u/{candidate.redditUsername}
                            </span>
                            <span className="shrink-0 rounded-[5px] border border-[#dfe0e3] bg-[#f7f7f7] px-[5px] py-[1px] text-[10px] font-[500] text-[#77797d]">
                              {sourceLabel}
                            </span>
                          </span>
                          <span className="mt-[2px] block truncate text-[12px] text-[#888a8e]">
                            {candidate.contextLabel}
                          </span>
                        </span>
                        <span
                          className={[
                            "flex h-[18px] w-[18px] shrink-0 items-center justify-center border",
                            selected
                              ? "border-[#7A74FF] bg-[#7A74FF] text-white"
                              : "border-[#d8d9dc] bg-white text-transparent",
                          ].join(" ")}
                          style={{ borderRadius: 4 }}
                        >
                          <Check className="h-[11px] w-[11px]" strokeWidth={2.4} />
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="flex min-h-[220px] flex-col items-center justify-center px-[28px] text-center">
                  <UserRound className="mb-[8px] h-[22px] w-[22px] text-[#a2a4a7]" strokeWidth={1.6} />
                  <div className="text-[13px] font-[550] text-[#4f5155]">
                    No available people found
                  </div>
                  <p className="mt-[4px] max-w-[330px] text-[12px] leading-[18px] text-[#8a8c90]">
                    People appear here after a conversation or after they are
                    discovered in an opportunity feed.
                  </p>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-[10px] border-t border-[#ececef] px-[14px] py-[11px]">
              <span className="min-w-0 truncate text-[12px] text-[#8a8c90]">
                {selectedRelationshipCandidate
                  ? `Selected: u/${selectedRelationshipCandidate.redditUsername}`
                  : "Select one person to add"}
              </span>
              <div className="flex shrink-0 items-center gap-[7px]">
                <button
                  type="button"
                  onClick={closeRelationshipPicker}
                  disabled={relationshipCreating}
                  className="h-[30px] bg-white px-[10px] text-[13px] font-[500] text-[#3f4145] hover:bg-[#f6f6f6] disabled:opacity-50"
                  style={{ borderRadius: 6 }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void createRelationshipFromCandidate()}
                  disabled={!selectedRelationshipCandidate || relationshipCreating}
                  className="h-[30px] bg-[#f1f1f1] px-[11px] text-[13px] font-[550] text-[#292a2d] hover:bg-[#e9e9e9] disabled:cursor-not-allowed disabled:bg-[#f5f5f5] disabled:text-[#a2a4a7]"
                  style={{ borderRadius: 6 }}
                >
                  {relationshipCreating ? "Adding…" : "Add relationship"}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}


