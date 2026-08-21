"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  BadgeCheck,
  Briefcase,
  Building2,
  Calendar,
  Check,
  ChevronLeft,
  Circle,
  CircleDashed,
  DollarSign,
  Globe2,
  Handshake,
  Heart,
  Landmark,
  Mail,
  Megaphone,
  MessageCircle,
  Newspaper,
  PenTool,
  Plus,
  Rocket,
  Search,
  Send,
  Settings2,
  TrendingUp,
  UserCheck,
  Users,
  UserRound,
  XCircle,
  type LucideIcon,
  X,
} from "lucide-react";
import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { useRouter } from "next/navigation";

import { onAuthStateChanged, type User } from "firebase/auth";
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

type PipelineStage = {
  id?: string;
  name: string;
  dot: string;
  icon?: StageIconKey;
  description?: string;
  group?: StageGroup;
  locked?: boolean;
};

const DEFAULT_SETTINGS_STAGES: PipelineStage[] = [
  {
    id: "new",
    name: "New",
    dot: "#A8A8A8",
    icon: "new",
    description: "A new relationship or opportunity.",
    group: "progress",
  },
  {
    id: "contacted",
    name: "Contacted",
    dot: "#8D8D8D",
    icon: "contacted",
    description: "You have reached out to this person.",
    group: "progress",
  },
  {
    id: "replied",
    name: "Replied",
    dot: "#4F9BE8",
    icon: "replied",
    description: "The person has replied to your outreach.",
    group: "progress",
  },
  {
    id: "interested",
    name: "Interested",
    dot: "#F0A23A",
    icon: "interested",
    description: "They have shown clear interest.",
    group: "progress",
  },
  {
    id: "qualified",
    name: "Qualified",
    dot: "#43A95F",
    icon: "qualified",
    description: "This relationship is a strong fit.",
    group: "progress",
  },
  {
    id: "customer",
    name: "Customer",
    dot: "#4F9BE8",
    icon: "customer",
    description: "The relationship converted into a customer.",
    group: "done",
    locked: true,
  },
  {
    id: "unqualified",
    name: "Unqualified",
    dot: "#E45745",
    icon: "unqualified",
    description: "This relationship is not a fit right now.",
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
  stage: PipelineStage;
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

type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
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
    // Browser storage must never block pipeline creation.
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

function getPipelineStagesSettingsRef(
  context: BanticoWorkspaceContext,
) {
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

function normalizeSettingsStages(value: unknown): PipelineStage[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];

    const raw = entry as Record<string, unknown>;
    const id = cleanWorkspaceValue(raw.id);
    const name = cleanWorkspaceValue(raw.name);
    const color = cleanWorkspaceValue(raw.color);
    const icon = raw.icon;
    const group: StageGroup =
      raw.group === "done" ? "done" : "progress";

    if (!id || !name || !color) return [];

    return [
      {
        id,
        name,
        dot: color,
        icon: isStageIconKey(icon) ? icon : "circle",
        description: cleanWorkspaceValue(raw.description),
        group,
        locked: raw.locked === true,
      } satisfies PipelineStage,
    ];
  });
}

function trackCreatePipelineClientError(
  error: unknown,
  context: string,
  properties: Record<string, unknown> = {},
) {
  const userId =
    cleanWorkspaceValue(
      properties.userId,
    );
  const normalizedError =
    error instanceof Error
      ? error
      : null;

  if (userId) {
    identifyMixpanelUser(
      userId,
    );
  }

  trackMixpanel(
    "Client Error",
    {
      source:
        "create_pipeline",
      page:
        "create_outreach_list",
      context,
      errorName:
        normalizedError?.name ||
        "Error",
    },
  );
}

type OutreachTemplate = {
  id: string;
  emoji: string;
  name: string;
  description: string;
  useCases: string[];
  tags: string[];
  stages: PipelineStage[];
  previewCards: string[][];
  previewImage: string;
};


const LIGHTFIELD_COLORS = {
  purple: {
    backgroundColor: "#F1E6FF",
    borderColor: "transparent",
    color: "#7B3FC3",
  },
  indigo: {
    backgroundColor: "#F1E6FF",
    borderColor: "transparent",
    color: "#7B3FC3",
  },
  blue: {
    backgroundColor: "#E2F2FB",
    borderColor: "transparent",
    color: "#1768AE",
  },
  salmon: {
    backgroundColor: "#FCEBDD",
    borderColor: "transparent",
    color: "#A45A08",
  },
  green: {
    backgroundColor: "#DDF7E7",
    borderColor: "transparent",
    color: "#18783A",
  },
  orange: {
    backgroundColor: "#FCEBDD",
    borderColor: "transparent",
    color: "#A45A08",
  },
  olive: {
    backgroundColor: "#FCEBDD",
    borderColor: "transparent",
    color: "#A45A08",
  },
  teal: {
    backgroundColor: "#E2F2FB",
    borderColor: "transparent",
    color: "#1768AE",
  },
  pink: {
    backgroundColor: "#F1E6FF",
    borderColor: "transparent",
    color: "#7B3FC3",
  },
  neutral: {
    backgroundColor: "#F1F1F3",
    borderColor: "transparent",
    color: "#66686C",
  },
} as const;

const PILL_PALETTE = [
  LIGHTFIELD_COLORS.purple,
  LIGHTFIELD_COLORS.indigo,
  LIGHTFIELD_COLORS.blue,
  LIGHTFIELD_COLORS.salmon,
  LIGHTFIELD_COLORS.green,
  LIGHTFIELD_COLORS.orange,
  LIGHTFIELD_COLORS.olive,
  LIGHTFIELD_COLORS.teal,
  LIGHTFIELD_COLORS.pink,
  LIGHTFIELD_COLORS.neutral,
] as const;

const PILL_STYLES_BY_LABEL: Record<string, React.CSSProperties> = {
  "Professional Services": LIGHTFIELD_COLORS.purple,
  CRM: LIGHTFIELD_COLORS.purple,
  Fundraising: LIGHTFIELD_COLORS.purple,
  Startups: LIGHTFIELD_COLORS.purple,

  "Business Services": LIGHTFIELD_COLORS.indigo,
  Jewelry: LIGHTFIELD_COLORS.indigo,
  Supplements: LIGHTFIELD_COLORS.indigo,
  Packaging: LIGHTFIELD_COLORS.indigo,
  Advertising: LIGHTFIELD_COLORS.indigo,
  HR: LIGHTFIELD_COLORS.indigo,
  VC: LIGHTFIELD_COLORS.indigo,
  LinkedIn: LIGHTFIELD_COLORS.indigo,
  "Venture Capital": LIGHTFIELD_COLORS.indigo,

  Software: LIGHTFIELD_COLORS.blue,
  Retail: LIGHTFIELD_COLORS.blue,
  "Consumer Packaged Goods": LIGHTFIELD_COLORS.blue,
  "Aviation Services": LIGHTFIELD_COLORS.blue,
  "Marketing Services": LIGHTFIELD_COLORS.blue,
  "Sales Technology": LIGHTFIELD_COLORS.blue,
  Marketing: LIGHTFIELD_COLORS.blue,
  Operations: LIGHTFIELD_COLORS.blue,
  Other: LIGHTFIELD_COLORS.blue,

  "Sales Automation": LIGHTFIELD_COLORS.salmon,
  "Personal Care": LIGHTFIELD_COLORS.salmon,
  Fashion: LIGHTFIELD_COLORS.salmon,
  Skincare: LIGHTFIELD_COLORS.salmon,
  "Food And Beverage": LIGHTFIELD_COLORS.salmon,
  Hospitality: LIGHTFIELD_COLORS.salmon,
  Analytics: LIGHTFIELD_COLORS.salmon,
  Sales: LIGHTFIELD_COLORS.salmon,
  Recruiting: LIGHTFIELD_COLORS.salmon,
  Referral: LIGHTFIELD_COLORS.salmon,
  High: LIGHTFIELD_COLORS.salmon,

  Beauty: LIGHTFIELD_COLORS.green,
  "E-commerce": LIGHTFIELD_COLORS.green,
  "Customer Success": LIGHTFIELD_COLORS.green,
  Partnerships: LIGHTFIELD_COLORS.green,
  Website: LIGHTFIELD_COLORS.green,
  Low: LIGHTFIELD_COLORS.green,

  "Artificial Intelligence": LIGHTFIELD_COLORS.orange,
  "Manufacturing (craft/ceramics)": LIGHTFIELD_COLORS.orange,
  "Financial Technology": LIGHTFIELD_COLORS.orange,
  Investing: LIGHTFIELD_COLORS.orange,
  Finance: LIGHTFIELD_COLORS.orange,
  PR: LIGHTFIELD_COLORS.orange,
  "Cold Outreach": LIGHTFIELD_COLORS.orange,
  Email: LIGHTFIELD_COLORS.orange,

  Cosmetics: LIGHTFIELD_COLORS.olive,
  "Luxury Goods": LIGHTFIELD_COLORS.olive,
  "Handmade Ceramics": LIGHTFIELD_COLORS.olive,
  "Retail (e-commerce)": LIGHTFIELD_COLORS.olive,
  "Health & Wellness": LIGHTFIELD_COLORS.olive,
  Catering: LIGHTFIELD_COLORS.olive,
  Media: LIGHTFIELD_COLORS.olive,
  FinTech: LIGHTFIELD_COLORS.olive,
  "Marketing Technology": LIGHTFIELD_COLORS.olive,
  Medium: LIGHTFIELD_COLORS.olive,

  Agency: LIGHTFIELD_COLORS.teal,
  Content: LIGHTFIELD_COLORS.pink,

  "Apparel And Fashion": LIGHTFIELD_COLORS.neutral,
  "Design Services": LIGHTFIELD_COLORS.neutral,
  "Enterprise Software": LIGHTFIELD_COLORS.neutral,
};

function getTagPaletteIndex(label: string) {
  let hash = 0;

  for (let charIndex = 0; charIndex < label.length; charIndex += 1) {
    hash = (hash * 31 + label.charCodeAt(charIndex)) >>> 0;
  }

  return hash % PILL_PALETTE.length;
}

function getTagPillStyle(
  label: string,
  _index = 0,
): React.CSSProperties {
  return (
    PILL_STYLES_BY_LABEL[label] ||
    PILL_PALETTE[getTagPaletteIndex(label)]
  );
}

const TEMPLATES: OutreachTemplate[] = [
  {
    id: "sales",
    emoji: "📌",
    name: "Sales",
    description:
      "Everything a sales team needs to track deals, contact owners, outreach status, and deal stage alongside automatic relationship analytics.",
    useCases: ["Sales", "Startups"],
    tags: ["Sales", "CRM"],
    previewImage: "/Bantico_Sales_Outreach.svg",
    stages: [
      { name: "Lead", dot: "#D4D4D8" },
      { name: "Qualification", dot: "#D4D4D8" },
      { name: "Demo", dot: "#D89A4A" },
      { name: "Trial", dot: "#F2B51D" },
      { name: "Proposal", dot: "#34B75B" },
      { name: "Won", dot: "#4593E6" },
      { name: "Lost", dot: "#E65036" },
    ],
    previewCards: [
      ["OpenAI", "Stripe"],
      ["Dropbox", "Linear"],
      ["Miro"],
      ["Klarna"],
      ["Retool"],
      [],
      [],
    ],
  },
  {
    id: "press-outreach",
    emoji: "🖊️",
    name: "Press outreach",
    description:
      "Manage an entire campaign or a single announcement. Track contacts, outlets, relationship status, notes, and follow-up timing.",
    useCases: ["PR", "Marketing", "Startups"],
    tags: ["PR", "Marketing"],
    previewImage: "/Press_Outreach.svg",
    stages: [
      { name: "Targets", dot: "#D1D5DB" },
      { name: "Contacted", dot: "#79B985" },
      { name: "Interested", dot: "#D89A4A" },
      { name: "Drafting", dot: "#5BA6D6" },
      { name: "Published", dot: "#7C6BFF" },
    ],
    previewCards: [
      ["TechCrunch", "Forbes"],
      ["The Verge", "Wired"],
      ["Sifted"],
      ["Draft angle"],
      ["Newsletter"],
    ],
  },
  {
    id: "investor-search",
    emoji: "💸",
    name: "Investor search",
    description:
      "Track investors, warm intros, outreach stage, partner fit, check size, notes, meetings, and next steps.",
    useCases: ["Investing", "Fundraising", "Venture Capital", "Startups"],
    tags: ["Fundraising", "VC"],
    previewImage: "/Investor_outreach.svg",
    stages: [
      { name: "Researching", dot: "#D1D5DB" },
      { name: "Intro requested", dot: "#79B985" },
      { name: "First meeting", dot: "#D89A4A" },
      { name: "Follow-up", dot: "#5BA6D6" },
      { name: "Committed", dot: "#7C6BFF" },
      { name: "Passed", dot: "#A1A1AA" },
    ],
    previewCards: [
      ["Seedcamp", "Point Nine"],
      ["Creandum"],
      ["LocalGlobe", "Atomico"],
      ["Follow-up email"],
      ["Angel"],
      [],
    ],
  },
  {
    id: "recruiting",
    emoji: "🔎",
    name: "Recruiting",
    description:
      "Track candidates from first sourcing to interview, offer, and hire. Keep notes, role fit, and follow-up stage in one pipeline.",
    useCases: ["Recruiting", "HR", "Operations"],
    tags: ["Recruiting", "HR"],
    previewImage: "/Recruiting_Outreach.svg",
    stages: [
      { name: "Sourced", dot: "#D1D5DB" },
      { name: "Screening", dot: "#79B985" },
      { name: "Interview", dot: "#D89A4A" },
      { name: "Offer", dot: "#7C6BFF" },
      { name: "Hired", dot: "#10B981" },
    ],
    previewCards: [
      ["Mary Smith", "Omar Khan"],
      ["Christy Miller"],
      ["Alex Green"],
      ["Mina Rose"],
      [],
    ],
  },
  {
    id: "customer-success",
    emoji: "📈",
    name: "Customer success",
    description:
      "Drive renewal, onboarding, customer health, support touchpoints, and expansion opportunities from one clear workflow.",
    useCases: ["Customer Success", "Sales"],
    tags: ["Customer Success"],
    previewImage: "/Customer_success_Outreach.svg",
    stages: [
      { name: "Onboarding", dot: "#D1D5DB" },
      { name: "Healthy", dot: "#79B985" },
      { name: "At risk", dot: "#D89A4A" },
      { name: "Renewal", dot: "#5BA6D6" },
      { name: "Expansion", dot: "#7C6BFF" },
      { name: "Churned", dot: "#A1A1AA" },
    ],
    previewCards: [
      ["Steady accounts"],
      ["Figma"],
      ["High risk"],
      ["Renewal call"],
      ["Upgrade"],
      [],
    ],
  },
  {
    id: "content-co-creation",
    emoji: "🪶",
    name: "Content co-creation",
    description:
      "Manage your content pipeline and streamline outreach to co-creators. Organise podcasts, interviews, and published pieces.",
    useCases: ["Content", "Marketing", "PR"],
    tags: ["Content", "PR"],
    previewImage: "/Content_Cocreation_Outreach.svg",
    stages: [
      { name: "Ideas", dot: "#D1D5DB" },
      { name: "Outreach", dot: "#79B985" },
      { name: "Scheduled", dot: "#D89A4A" },
      { name: "Drafting", dot: "#5BA6D6" },
      { name: "Review", dot: "#A78BFA" },
      { name: "Published", dot: "#7C6BFF" },
      { name: "Repurposed", dot: "#10B981" },
    ],
    previewCards: [
      ["Steven Walsh"],
      ["Los Salmon"],
      ["Katherine Perry"],
      ["Script"],
      ["Thumbnail"],
      ["Interview"],
      [],
    ],
  },
];

function cleanId(value: unknown): string {
  if (Array.isArray(value)) return cleanId(value[0]);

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

function slugifyFirebaseId(value: string) {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

  return slug || `item_${Date.now()}`;
}

type PreviewLead = {
  name: string;
  website: string;
  email: string;
  revenue: string;
  closeDate: string;
  contactName: string;
  source: string;
  priority: string;
  priorityStyle: React.CSSProperties;
  confidence: number;
  note?: string;
};

const SOURCE_TAG_STYLES: Record<string, React.CSSProperties> = {
  LinkedIn: getTagPillStyle("LinkedIn"),
  Email: getTagPillStyle("Email"),
  Referral: getTagPillStyle("Referral"),
  Website: getTagPillStyle("Website"),
  Other: getTagPillStyle("Other"),
};

const PRIORITY_PILL_STYLES: Record<string, React.CSSProperties> = {
  Low: getTagPillStyle("Low"),
  Medium: getTagPillStyle("Medium"),
  High: getTagPillStyle("High"),
};

const PREVIEW_DOMAINS: Record<string, string> = {
  OpenAI: "openai.com",
  Stripe: "stripe.com",
  Dropbox: "dropbox.com",
  Linear: "linear.app",
  Miro: "miro.com",
  Klarna: "klarna.com",
  Retool: "retool.com",
  TechCrunch: "techcrunch.com",
  Forbes: "forbes.com",
  "The Verge": "theverge.com",
  Wired: "wired.com",
  Sifted: "sifted.eu",
  Newsletter: "substack.com",
  Seedcamp: "seedcamp.com",
  "Point Nine": "pointnine.com",
  Creandum: "creandum.com",
  LocalGlobe: "localglobe.vc",
  Atomico: "atomico.com",
  Angel: "angellist.com",
  Figma: "figma.com",
  Upgrade: "slack.com",
  "Steady accounts": "intercom.com",
  "High risk": "zendesk.com",
  "Renewal call": "calendly.com",
  "Steven Walsh": "youtube.com",
  "Los Salmon": "spotify.com",
  "Katherine Perry": "instagram.com",
  Script: "docs.google.com",
  Thumbnail: "canva.com",
  Interview: "riverside.fm",
  "Mary Smith": "linkedin.com",
  "Omar Khan": "github.com",
  "Christy Miller": "linkedin.com",
  "Alex Green": "dribbble.com",
  "Mina Rose": "behance.net",
  "Follow-up email": "gmail.com",
  "Draft angle": "notion.so",
};

const PREVIEW_PEOPLE = [
  "Nina Torres",
  "Maya Lee",
  "Rahul Mehta",
  "Sofia Khan",
  "Jonas Weber",
  "Claire Martin",
  "Alex Smith",
  "Emma Cole",
];

const PREVIEW_SOURCES = ["Email", "LinkedIn", "Other", "Website", "Referral"];
const PREVIEW_PRIORITIES = ["Low", "Medium", "High", "Medium", "High"];

function StageCountBadge({ count }: { count: number }) {
  return (
    <span
      title={`${count} pipeline ${count === 1 ? "stage" : "stages"}`}
      className="inline-flex h-[24px] items-center justify-center rounded-[6px] border border-transparent bg-[#F1F1F3] px-[8px] py-[2px] text-[12px] font-[500] leading-5 text-[#66686C]"
    >
      +{count}
    </span>
  );
}

function getDomain(website?: string) {
  if (!website) return "";

  return website
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0];
}

function getInitials(name: string) {
  return name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

function slugForDomain(value: string) {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "")
      .replace(/^_+|_+$/g, "") || "company"
  );
}

function PreviewLogo({ name, website }: { name: string; website?: string }) {
  const domain = getDomain(website);

  return (
    <div className="relative flex h-[18px] w-[18px] shrink-0 items-center justify-center overflow-hidden rounded-[5px] border border-[#E8E8E8] bg-white">
      {domain ? (
        <img
          src={`https://www.google.com/s2/favicons?domain=${domain}&sz=64`}
          alt=""
          className="h-[14px] w-[14px] object-contain"
          loading="lazy"
          decoding="async"
          onError={(event) => {
            event.currentTarget.style.display = "none";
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

function PreviewConfidenceDots({ value }: { value?: number | null }) {
  const confidence = Math.max(0, Math.min(5, Number(value || 0)));

  if (!confidence) return null;

  return (
    <div
      className="flex shrink-0 items-center gap-1"
      title={`Close confidence ${confidence}/5`}
    >
      {[1, 2, 3, 4, 5].map((dot) => (
        <span
          key={dot}
          className={[
            "h-1.5 w-1.5 rounded-full",
            dot <= confidence ? "bg-[#7C6BFF]" : "bg-[#D8D8DE]",
          ].join(" ")}
        />
      ))}
    </div>
  );
}

function getPreviewLead(
  card: string,
  stageIndex: number,
  itemIndex: number,
): PreviewLead {
  const domain = PREVIEW_DOMAINS[card] || `${slugForDomain(card)}.com`;
  const source =
    PREVIEW_SOURCES[(stageIndex + itemIndex) % PREVIEW_SOURCES.length];
  const priority =
    PREVIEW_PRIORITIES[(stageIndex + itemIndex) % PREVIEW_PRIORITIES.length];
  const closeDate = new Date(2026, 5, 3 + stageIndex * 4 + itemIndex)
    .toISOString()
    .split("T")[0];

  return {
    name: card,
    website: domain,
    email: `${source === "Email" ? "hello" : "team"}@${domain}`,
    revenue:
      card.includes("email") || card.includes("angle")
        ? "USD 1,800"
        : `USD ${(stageIndex + 2) * 900 + itemIndex * 700}`,
    closeDate,
    contactName:
      PREVIEW_PEOPLE[(stageIndex + itemIndex) % PREVIEW_PEOPLE.length],
    source,
    priority,
    priorityStyle:
      PRIORITY_PILL_STYLES[priority] ||
      getTagPillStyle(priority, stageIndex + itemIndex),
    confidence: Math.min(5, Math.max(1, stageIndex + itemIndex + 1)),
    note:
      card === "High risk"
        ? "Renewal risk"
        : card === "Draft angle"
          ? "Waiting for internal sign-off"
          : undefined,
  };
}

function formatPreviewDate(date: string) {
  const parsed = new Date(date);

  if (Number.isNaN(parsed.getTime())) return date;

  return parsed.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function PreviewLeadCard({ lead }: { lead: PreviewLead }) {
  return (
    <div className="rounded-[10px] border border-[#E9E9E9] bg-white p-[10px] shadow-[0_1px_2px_rgba(24,25,37,0.04)] transition-[border-color,box-shadow] hover:border-[#D9D9D9] hover:shadow-[0_3px_10px_rgba(24,25,37,0.07)]">
      <div className="flex min-w-0 items-center gap-2">
        <PreviewLogo name={lead.name} website={lead.website} />
        <span className="min-w-0 truncate text-[13px] font-medium leading-5 text-[#2F2F35] underline decoration-[#D8D8D8] underline-offset-[3px]">
          {lead.name}
        </span>
      </div>

      <div className="mt-3 space-y-2 text-[12px] font-medium text-[#4B4B55]">
        <div className="flex items-center gap-2">
          <span className="flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-full border border-[#DADADA] text-[9px] text-[#777]">
            $
          </span>
          <span className="truncate">{lead.revenue}</span>
        </div>

        <div className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#666]">
          <Calendar className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
          <span className="truncate">{formatPreviewDate(lead.closeDate)}</span>
        </div>

        <div className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#666]">
          <UserRound className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
          <span className="truncate">{lead.contactName}</span>
        </div>

        <div className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#666]">
          <Globe2 className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
          <span className="truncate">{lead.website}</span>
        </div>

        <div className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#666]">
          <Mail className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
          <span className="truncate">{lead.email}</span>
        </div>

        {lead.note ? (
          <div className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#777]">
            <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center text-[13px] text-[#A1A1AA]">
              ▧
            </span>
            <span className="truncate">{lead.note}</span>
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span
              className="inline-flex h-[24px] items-center justify-center rounded-[6px] border border-transparent px-[8px] py-[2px] text-[12px] font-[500] leading-5"
              style={SOURCE_TAG_STYLES[lead.source] || SOURCE_TAG_STYLES.Other}
            >
              {lead.source}
            </span>

            <span
              className="inline-flex h-[24px] items-center justify-center rounded-[6px] border border-transparent px-[8px] py-[2px] text-[12px] font-[500] leading-5"
              style={lead.priorityStyle}
            >
              {lead.priority}
            </span>
          </div>

          <PreviewConfidenceDots value={lead.confidence} />
        </div>
      </div>
    </div>
  );
}

function TinyPipelinePreview({
  template,
  stages,
}: {
  template: OutreachTemplate;
  stages: PipelineStage[];
}) {
  const [failed, setFailed] = useState(false);
  const previewStages =
    stages.length > 0 ? stages : DEFAULT_SETTINGS_STAGES;

  if (template.previewImage && !failed) {
    return (
      <div className="flex h-[82px] w-full items-center justify-center overflow-hidden rounded-[8px] border border-[#F5F5F5] bg-[#FAFAFA]">
        <img
          src={template.previewImage}
          alt=""
          className="ml-[0px] h-[500px] w-[500px] object-cover pt-[210px]"
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
      </div>
    );
  }

  return (
    <div className="flex h-[82px] gap-2 overflow-hidden rounded-[8px] border border-[#F5F5F5] bg-[#FAFAFA] p-2">
      {previewStages.slice(0, 4).map((stage, index) => (
        <div
          key={stage.id || stage.name}
          className="flex w-[66px] shrink-0 flex-col gap-1"
        >
          <div className="flex items-center gap-1">
            <PipelineStageIcon
              stage={stage}
              className="h-[10px] w-[10px] shrink-0"
            />
            <span className="truncate text-[8px] font-medium text-[#888]">
              {stage.name}
            </span>
          </div>

          <div className="space-y-1">
            {(template.previewCards[index] || []).slice(0, 2).map((card) => (
              <div
                key={card}
                className="h-5 rounded-[4px] border border-[#E6E6E6] bg-white px-1 text-left text-[7px] font-medium leading-5 text-[#777]"
              >
                <span className="block truncate">{card}</span>
              </div>
            ))}

            {(!template.previewCards[index] ||
              template.previewCards[index].length === 0) && (
              <div className="h-5 rounded-[4px] border border-dashed border-[#DDD] bg-white" />
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function FullPipelinePreview({
  template,
  stages,
}: {
  template: OutreachTemplate;
  stages: PipelineStage[];
}) {
  const previewStages =
    stages.length > 0 ? stages : DEFAULT_SETTINGS_STAGES;

  return (
    <div className="overflow-hidden rounded-[14px] border border-[#E8E8E8] bg-white">
      <div className="flex items-center justify-between border-b border-[#EFEFEF] px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-[15px]">{template.emoji}</span>
          <span className="truncate text-[14px] font-semibold text-[#181925]">
            {template.name}
          </span>
          <span className="inline-flex h-[24px] items-center justify-center rounded-[6px] bg-[#F1F1F3] px-[8px] py-[2px] text-[12px] font-[500] leading-5 text-[#66686C]">
            Companies
          </span>
        </div>

        <span className="inline-flex h-[24px] items-center justify-center rounded-[6px] border border-transparent bg-[#F1E6FF] px-[8px] py-[2px] text-[12px] font-[500] leading-5 text-[#7B3FC3]">
          Preview
        </span>
      </div>

      <div className="px-4 py-4">
        <div className="mb-4 inline-flex items-center gap-2 rounded-[8px] border border-[#E8E8E8] bg-white px-3 py-1.5 text-[13px] font-medium text-[#333]">
          <span className="text-[14px]">▣</span>
          {template.name} Pipeline
          <span className="text-[#999]">⌄</span>
        </div>

        <div className="bantico-template-scroll overflow-x-auto pb-3">
          <div
            className="grid grid-flow-col gap-3"
            style={{ gridAutoColumns: "minmax(210px, 1fr)" }}
          >
            {previewStages.map((stage, index) => {
              const cards = template.previewCards[index] || [];

              return (
                <div
                  key={stage.id || stage.name}
                  className="min-w-0"
                >
                  <div className="mb-2 flex h-[26px] items-center justify-between">
                    <div className="flex min-w-0 items-center gap-2">
                      <PipelineStageIcon
                        stage={stage}
                        className="h-[14px] w-[14px] shrink-0"
                      />
                      <span className="truncate text-[13px] font-semibold text-[#2F2F35]">
                        {stage.name}
                      </span>
                      <span className="flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-[#F2F2F2] px-1 text-[10px] font-semibold text-[#8A8A8F]">
                        {cards.length}
                      </span>
                    </div>

                    <span className="text-[15px] leading-none text-[#B1B1B7]">
                      +
                    </span>
                  </div>

                  <button
                    type="button"
                    className="mb-3 flex h-[30px] items-center gap-2 rounded-[8px] px-1 text-left text-[13px] font-medium text-[#777]"
                  >
                    <span className="text-[15px] text-[#9A9AA3]">+</span>
                    Add to List
                  </button>

                  <div className="space-y-2">
                    {cards.map((card, cardIndex) => (
                      <PreviewLeadCard
                        key={`${stage.id || stage.name}-${card}`}
                        lead={getPreviewLead(card, index, cardIndex)}
                      />
                    ))}

                    {cards.length === 0 ? (
                      <div className="h-[112px] rounded-[10px] border border-dashed border-[#E2E2E2] bg-[#FAFAFA]" />
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function CreateOutreachListPage({
  onClose,
}: {
  onClose?: () => void;
}) {
  const router = useRouter();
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
    useState<User | null>(null);
  const [storedProjectId, setStoredProjectId] =
    useState("");

  const [screen, setScreen] = useState<"templates" | "preview" | "name">(
    "templates",
  );
  const [query, setQuery] = useState("");
  const [selectedUseCases, setSelectedUseCases] = useState<Set<string>>(
    new Set(),
  );
  const [selectedTemplate, setSelectedTemplate] = useState<OutreachTemplate>(
    TEMPLATES[0],
  );
  const [listName, setListName] = useState("");
  const [workspaceContext, setWorkspaceContext] =
    useState<BanticoWorkspaceContext | null>(null);
  const [settingsStages, setSettingsStages] =
    useState<PipelineStage[]>(DEFAULT_SETTINGS_STAGES);
  const [settingsStagesLoaded, setSettingsStagesLoaded] = useState(false);
  const [stages, setStages] =
    useState<PipelineStage[]>(DEFAULT_SETTINGS_STAGES);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const createPipelineViewedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let unsubscribeStages: (() => void) | null = null;

    const unsubscribeAuth = onAuthStateChanged(
      auth,
      async (user) => {
        if (cancelled) return;

        unsubscribeStages?.();
        unsubscribeStages = null;

        setCurrentUser(user);
        setWorkspaceContext(null);
        setSettingsStagesLoaded(false);

        if (!user || typeof window === "undefined") {
          setStoredProjectId("");
          setSettingsStages(DEFAULT_SETTINGS_STAGES);
          setStages(DEFAULT_SETTINGS_STAGES);
          setSettingsStagesLoaded(true);
          return;
        }

        identifyMixpanelUser(user.uid);

        setStoredProjectId(
          cleanId(
            window.localStorage.getItem(
              "bantico:selectedProjectId",
            ) ||
              window.localStorage.getItem(
                "selectedProjectId",
              ) ||
              window.localStorage.getItem(
                "projectId",
              ),
          ),
        );

        try {
          const context =
            await resolvePipelineWorkspaceContext(user);

          if (cancelled) return;

          setWorkspaceContext(context);

          const stagesRef = getPipelineStagesSettingsRef(context);

          unsubscribeStages = onSnapshot(
            stagesRef,
            (settingsSnapshot) => {
              if (cancelled) return;

              const savedStages = settingsSnapshot.exists()
                ? normalizeSettingsStages(settingsSnapshot.data().stages)
                : [];

              const nextStages =
                savedStages.length > 0
                  ? savedStages
                  : DEFAULT_SETTINGS_STAGES;

              setSettingsStages(nextStages);
              setStages(nextStages);
              setSettingsStagesLoaded(true);

              // Categories are the pipeline stages themselves. Keep any current
              // selections only if that stage still exists in Settings.
              setSelectedUseCases((previous) => {
                const validLabels = new Set(
                  nextStages.map((stage) => stage.name),
                );
                return new Set(
                  Array.from(previous).filter((label) =>
                    validLabels.has(label),
                  ),
                );
              });

            },
            (settingsError) => {
              if (cancelled) return;

              console.error(
                "Could not listen to pipeline stages from Settings:",
                settingsError,
              );

              setSettingsStages(DEFAULT_SETTINGS_STAGES);
              setStages(DEFAULT_SETTINGS_STAGES);
              setSettingsStagesLoaded(true);

              trackCreatePipelineClientError(
                settingsError,
                "pipeline_stages_settings_listener",
                {
                  userId: user.uid,
                  organisationId: context.organisationId,
                  workspaceId: context.workspaceId,
                },
              );
            },
          );
        } catch (settingsError) {
          if (cancelled) return;

          console.error(
            "Could not load pipeline stages from Settings:",
            settingsError,
          );

          setWorkspaceContext(null);
          setSettingsStages(DEFAULT_SETTINGS_STAGES);
          setStages(DEFAULT_SETTINGS_STAGES);
          setSettingsStagesLoaded(true);

          trackCreatePipelineClientError(
            settingsError,
            "pipeline_stages_settings_load",
            {
              userId: user.uid,
            },
          );
        }
      },
    );

    return () => {
      cancelled = true;
      unsubscribeStages?.();
      unsubscribeAuth();
    };
  }, []);

  const workspaceReadId = cleanId(currentUser?.uid);

  // The selected project is the active Bantico workspace in the current UI.
  // Keep several aliases so older sessions still resolve the same workspace.
  const organisationId = cleanId(
    workspaceContext?.organisationId,
  );

  const workspaceId = cleanId(
    workspaceContext?.workspaceId ||
      urlSearchParams.get("workspaceIdForReads") ||
      urlSearchParams.get("workspaceId") ||
      urlSearchParams.get("projectIdForReads") ||
      urlSearchParams.get("projectId") ||
      storedProjectId ||
      workspaceReadId,
  );

  const businessId = workspaceReadId;
  const projectId = workspaceId;

  useEffect(() => {
    if (
      createPipelineViewedRef.current ||
      !currentUser?.uid ||
      !workspaceContext ||
      !settingsStagesLoaded
    ) {
      return;
    }

    createPipelineViewedRef.current =
      true;

    identifyMixpanelUser(
      currentUser.uid,
    );

    trackMixpanel(
      "Create Pipeline Viewed",
      {
        source:
          "create_pipeline",
        stageCount:
          settingsStages.length,
        templateCount:
          TEMPLATES.length,
      },
    );
  }, [
    currentUser?.uid,
    settingsStages.length,
    settingsStagesLoaded,
    workspaceContext,
  ]);

  const filteredTemplates = useMemo(() => {
    const q = query.trim().toLowerCase();

    return TEMPLATES.filter((template) =>
      !q ||
      template.name.toLowerCase().includes(q) ||
      template.description.toLowerCase().includes(q) ||
      template.tags.some((tag) => tag.toLowerCase().includes(q)) ||
      template.useCases.some((tag) => tag.toLowerCase().includes(q)),
    );
  }, [query]);

  function trackCreatePipelineEvent(
    eventName: string,
    properties: Record<
      string,
      unknown
    > = {},
  ) {
    if (!currentUser?.uid) {
      return;
    }

    identifyMixpanelUser(
      currentUser.uid,
    );

    trackMixpanel(
      eventName,
      {
        source:
          "create_pipeline",
        ...properties,
      },
    );
  }

  function closeModal() {
    trackCreatePipelineEvent(
      "Pipeline Creation Exited",
      {
        screen,
        templateId:
          selectedTemplate.id,
      },
    );

    if (onClose) {
      onClose();
      return;
    }

    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
      return;
    }

    router.push("/pipeline");
  }

  function selectTemplate(
    template: OutreachTemplate,
  ) {
    if (
      template.id !==
      selectedTemplate.id
    ) {
      trackCreatePipelineEvent(
        "Pipeline Template Selected",
        {
          templateId:
            template.id,
        },
      );
    }

    setSelectedTemplate(
      template,
    );
  }

  function previewSelectedTemplate() {
    trackCreatePipelineEvent(
      "Pipeline Template Previewed",
      {
        templateId:
          selectedTemplate.id,
      },
    );

    setScreen(
      "preview",
    );
  }

  function startNaming(template: OutreachTemplate) {
    trackCreatePipelineEvent(
      "Pipeline Naming Started",
      {
        templateId:
          template.id,
        fromScreen:
          screen,
      },
    );

    setSelectedTemplate(template);
    setListName(template.name);
    setStages(
      settingsStages.length > 0
        ? settingsStages
        : DEFAULT_SETTINGS_STAGES,
    );
    setError("");
    setScreen("name");
  }

  function toggleUseCase(label: string) {
    setSelectedUseCases((previous) => {
      const next = new Set(previous);

      if (next.has(label)) next.delete(label);
      else next.add(label);

      return next;
    });
  }

  async function createList() {
    const name = listName.trim();

    if (!name) {
      setError("Add a list name first.");
      return;
    }

    if (!workspaceReadId) {
      setError("You must be signed in to create a pipeline.");
      return;
    }

    if (!workspaceId) {
      setError("Missing workspace. Select a workspace and try again.");
      return;
    }

    if (!settingsStagesLoaded) {
      setError("Pipeline stages are still loading from Settings.");
      return;
    }

    if (creating) return;

    setCreating(true);
    setError("");

    try {
      // Canonical storage requested by the app:
      // users/{userId}/WorkSpace/{workspaceId}/Pipeline/{pipelineId}
      const pipelineRef = doc(
        collection(
          db,
          "users",
          workspaceReadId,
          "WorkSpace",
          workspaceId,
          "Pipeline",
        ),
      );

      // Keep a compatibility mirror because the current pipeline board reads
      // users/{userId}/pipelines/{pipelineId}. The canonical workspace document
      // and this mirror share the same ID.
      const legacyPipelineRef = doc(
        db,
        "users",
        workspaceReadId,
        "pipelines",
        pipelineRef.id,
      );

      const workspaceRef = doc(
        db,
        "users",
        workspaceReadId,
        "WorkSpace",
        workspaceId,
      );

      const now = serverTimestamp();
      const usedStageIds = new Set<string>();

      const normalizedStages = stages.map((stage, index) => {
        const stageName = stage.name.trim() || `Stage ${index + 1}`;
        const baseId =
          cleanId(stage.id) ||
          slugifyFirebaseId(stageName);
        let stageId = baseId;
        let duplicateIndex = 2;

        while (usedStageIds.has(stageId)) {
          stageId = `${baseId}_${duplicateIndex}`;
          duplicateIndex += 1;
        }

        usedStageIds.add(stageId);

        return {
          id: stageId,
          name: stageName,
          label: stageName,
          dot: stage.dot || "#94A3B8",
          color: stage.dot || "#94A3B8",
          icon: stage.icon || "circle",
          description: stage.description || "",
          group: stage.group || "progress",
          locked: stage.locked === true,
          order: index,
          active: true,
          deleted: false,
        };
      });

      const selectedCategories = Array.from(
        new Set(
          [
            ...Array.from(selectedUseCases),
            ...(selectedTemplate.useCases || []),
            ...(selectedTemplate.tags || []),
          ]
            .map((value) => value.trim())
            .filter(Boolean),
        ),
      );

      const pipelineData = {
        id: pipelineRef.id,
        pipelineId: pipelineRef.id,
        name,
        title: name,
        listName: name,
        emoji: selectedTemplate.emoji,
        type: "pipeline",
        listType: "pipeline",
        recordType: "people",
        templateId: selectedTemplate.id,
        templateName: selectedTemplate.name,
        templateDescription: selectedTemplate.description,
        previewImage: selectedTemplate.previewImage,
        categories: selectedCategories,
        selectedCategories,
        useCases: Array.from(
          new Set([
            ...Array.from(selectedUseCases),
            ...(selectedTemplate.useCases || []),
          ]),
        ),
        tags: selectedTemplate.tags || [],
        defaultView: "pipeline",
        stageCount: normalizedStages.length,
        stages: normalizedStages,
        columnCalculations: {},
        leadCount: 0,
        contactCount: 0,
        totalContacts: 0,
        ownerUid: workspaceReadId,
        ownerUidForReads: workspaceReadId,
        businessId: businessId || workspaceReadId,
        organisationId,
        workspaceId,
        projectId,
        stagesSource: "workspace_settings",
        canonicalFirestorePath: `users/${workspaceReadId}/WorkSpace/${workspaceId}/Pipeline/${pipelineRef.id}`,
        legacyFirestorePath: `users/${workspaceReadId}/pipelines/${pipelineRef.id}`,
        firestorePath: `users/${workspaceReadId}/WorkSpace/${workspaceId}/Pipeline/${pipelineRef.id}`,
        active: true,
        archived: false,
        deleted: false,
        createdAt: now,
        updatedAt: now,
      };

      const batch = writeBatch(db);

      batch.set(
        workspaceRef,
        {
          id: workspaceId,
          workspaceId,
          ownerUid: workspaceReadId,
          updatedAt: now,
        },
        { merge: true },
      );

      batch.set(pipelineRef, pipelineData);
      batch.set(legacyPipelineRef, {
        ...pipelineData,
        firestorePath: `users/${workspaceReadId}/pipelines/${pipelineRef.id}`,
        canonicalFirestorePath: `users/${workspaceReadId}/WorkSpace/${workspaceId}/Pipeline/${pipelineRef.id}`,
      });

      normalizedStages.forEach((stage) => {
        const canonicalStageRef = doc(
          db,
          "users",
          workspaceReadId,
          "WorkSpace",
          workspaceId,
          "Pipeline",
          pipelineRef.id,
          "Stages",
          stage.id,
        );

        const legacyStageRef = doc(
          db,
          "users",
          workspaceReadId,
          "pipelines",
          pipelineRef.id,
          "stages",
          stage.id,
        );

        const stageData = {
          ...stage,
          pipelineId: pipelineRef.id,
          ownerUid: workspaceReadId,
          ownerUidForReads: workspaceReadId,
          businessId: businessId || workspaceReadId,
          organisationId,
          workspaceId,
          projectId,
          stagesSource: "workspace_settings",
          createdAt: now,
          updatedAt: now,
        };

        batch.set(canonicalStageRef, {
          ...stageData,
          firestorePath: `users/${workspaceReadId}/WorkSpace/${workspaceId}/Pipeline/${pipelineRef.id}/Stages/${stage.id}`,
        });

        batch.set(legacyStageRef, {
          ...stageData,
          firestorePath: `users/${workspaceReadId}/pipelines/${pipelineRef.id}/stages/${stage.id}`,
        });
      });

      await batch.commit();

      identifyMixpanelUser(
        workspaceReadId,
      );

      trackMixpanel(
        "Pipeline Created",
        {
          source:
            "create_pipeline",
          templateId:
            selectedTemplate.id,
          stageCount:
            normalizedStages.length,
          selectedCategoryCount:
            selectedUseCases.size,
          customizedName:
            name !==
            selectedTemplate.name,
        },
      );

      onClose?.();

      const nextParams = new URLSearchParams();
      nextParams.set("pipelineId", pipelineRef.id);
      nextParams.set("view", "detail");
      nextParams.set("workspaceId", workspaceId);

      router.push(`/pipeline?${nextParams.toString()}`);
      router.refresh();
    } catch (err) {
      console.error("Failed to create pipeline:", err);

      trackCreatePipelineClientError(
        err,
        "create_pipeline_failed",
        {
          userId: workspaceReadId,
          organisationId,
          workspaceId,
          templateId: selectedTemplate.id,
          stageCount: stages.length,
        },
      );

      setError("Could not create the pipeline. Try again.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/[0.12] px-6 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          closeModal();
        }
      }}
    >
      <style jsx global>{`
        .bantico-template-scroll {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }

        .bantico-template-scroll::-webkit-scrollbar {
          width: 0px;
          height: 0px;
          display: none;
        }
      `}</style>

      <motion.div
        initial={{ opacity: 0, y: 12, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 10, scale: 0.985 }}
        transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
        className="flex h-[calc(100vh-92px)] max-h-[760px] overflow-hidden rounded-[12px] border border-black/[0.08] bg-white shadow-[0px_1px_1px_rgba(0,0,0,0.04),0px_8px_24px_rgba(0,0,0,0.04)]"
        style={{ width: "min(1180px, calc(100vw - 120px))" }}
      >
        {screen !== "preview" ? (
          <aside className="flex w-[230px] shrink-0 flex-col border-r border-[#EDEDED] bg-white">
            <div className="flex h-[58px] items-center justify-between border-b border-[#EDEDED] px-4">
              <span className="text-[15px] font-semibold tracking-[-0.01em] text-[#181925]">
                Templates
              </span>

              <button
                type="button"
                onClick={closeModal}
                className="flex h-7 w-7 items-center justify-center rounded-full text-[#999] hover:bg-[#F7F7F7] hover:text-[#111]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="bantico-template-scroll min-h-0 flex-1 overflow-y-auto px-4 py-4">
              <p className="mb-3 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#B4B4B4]">
                Categories
              </p>

              <div className="space-y-1">
                {!settingsStagesLoaded ? (
                  <div className="px-1.5 py-2 text-[12px] font-medium text-[#999]">
                    Loading stages…
                  </div>
                ) : (
                  settingsStages.map((stage, index) => {
                    const active = selectedUseCases.has(stage.name);

                    return (
                      <button
                        key={stage.id || `${stage.name}-${index}`}
                        type="button"
                        onClick={() => toggleUseCase(stage.name)}
                        className="flex h-9 w-full items-center gap-2 rounded-[8px] px-1.5 text-left transition-colors hover:bg-[#FBFBFB]"
                      >
                        <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center">
                          <PipelineStageIcon
                            stage={stage}
                            className="h-[15px] w-[15px]"
                          />
                        </span>

                        <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-[#2F2F35]">
                          {stage.name}
                        </span>

                        <span
                          className={[
                            "flex h-[19px] w-[19px] items-center justify-center rounded-[6px] border text-white transition-colors",
                            active
                              ? "border-[#7C6BFF] bg-[#7C6BFF]"
                              : "border-[#E2E2E2] bg-white",
                          ].join(" ")}
                        >
                          {active ? <Check className="h-3 w-3" /> : null}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </aside>
        ) : null}

        <main className="flex min-w-0 flex-1 flex-col bg-white">
          {screen === "templates" ? (
            <>
              <div className="flex h-[58px] items-center border-b border-[#EDEDED] px-4">
                <Search className="mr-2 h-4 w-4 text-[#999]" />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search for templates, topics, goals..."
                  className="h-full flex-1 bg-transparent text-[16px] font-medium text-[#181925] outline-none placeholder:text-[#999]"
                />
              </div>

              <div className="bantico-template-scroll min-h-0 flex-1 overflow-y-auto px-4 py-4">
                <div className="space-y-3">
                  {filteredTemplates.map((template) => {
                    const selected = selectedTemplate.id === template.id;

                    return (
                      <button
                        key={template.id}
                        type="button"
                        aria-selected={selected}
                        onClick={() => selectTemplate(template)}
                        onDoubleClick={() => startNaming(template)}
                        className={[
                          "flex w-full items-center gap-4 rounded-[14px] p-3 text-left transition-all ring-1",
                          selected
                            ? "bg-white ring-[#CFCFCF]"
                            : "bg-white ring-black/[0.045] hover:bg-[#FBFBFB] hover:ring-black/[0.07]",
                        ].join(" ")}
                      >
                        <div className="w-[150px] shrink-0">
                          <TinyPipelinePreview template={template} stages={settingsStages} />
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-[15px]">
                              {template.emoji}
                            </span>
                            <h3 className="truncate text-[15px] font-semibold text-[#181925]">
                              {template.name}
                            </h3>
                          </div>

                          <p className="mt-1 max-w-[640px] text-[13px] font-medium leading-[1.45] text-[#666]">
                            {template.description}
                          </p>

                          <div className="mt-3 flex flex-wrap gap-1.5">
                            {template.tags.map((tag, tagIndex) => (
                              <span
                                key={tag}
                                className="inline-flex h-[24px] items-center justify-center rounded-[6px] border border-transparent px-[8px] py-[2px] text-[12px] font-[500] leading-5"
                                style={getTagPillStyle(tag, tagIndex)}
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="hidden items-center gap-1 text-[#999] lg:flex">
                          <StageCountBadge count={template.stages.length} />
                          <span className="inline-flex h-[24px] items-center justify-center rounded-[6px] border border-transparent bg-[#F1F1F3] px-[8px] py-[2px] text-[12px] font-[500] leading-5 text-[#66686C]">
                            ▦
                          </span>
                          <span className="inline-flex h-[24px] items-center justify-center rounded-[6px] border border-transparent bg-[#F1F1F3] px-[8px] py-[2px] text-[12px] font-[500] leading-5 text-[#66686C]">
                            ▣
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex h-[48px] items-center justify-end border-t border-[#EDEDED] bg-white px-4">
                <button
                  type="button"
                  onClick={previewSelectedTemplate}
                  className="inline-flex h-9 items-center rounded-[10px] border border-[#E7E7EC] bg-white px-3.5 text-[13px] font-semibold text-[#27272A] shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-all hover:border-[#D9D9E3] hover:bg-[#FCFCFD]"
                >
                  Preview template
                </button>
              </div>
            </>
          ) : null}

          {screen === "preview" ? (
            <>
              <div className="flex h-[48px] items-center justify-between border-b border-[#EDEDED] px-4">
                <button
                  type="button"
                  onClick={() => setScreen("templates")}
                  className="flex items-center gap-2 rounded-[7px] px-2 py-1 text-[13px] font-medium text-[#555] hover:bg-[#F7F7F7]"
                >
                  <ChevronLeft className="h-4 w-4" />
                  Templates
                  <span className="text-[#B0B0B0]">/</span>
                  <span className="text-[#181925]">
                    {selectedTemplate.name}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={closeModal}
                  className="flex h-7 w-7 items-center justify-center rounded-full text-[#999] hover:bg-[#F7F7F7] hover:text-[#111]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid min-h-0 flex-1 grid-cols-[1fr_330px] overflow-hidden">
                <div className="bantico-template-scroll min-w-0 overflow-y-auto p-5">
                  <FullPipelinePreview template={selectedTemplate} stages={settingsStages} />
                </div>

                <aside className="border-l border-[#EDEDED] bg-white p-5">
                  <div className="flex items-center gap-2">
                    <span className="text-[18px]">
                      {selectedTemplate.emoji}
                    </span>
                    <h2 className="text-[16px] font-semibold text-[#181925]">
                      {selectedTemplate.name}
                    </h2>
                  </div>

                  <p className="mt-3 text-[14px] font-medium leading-[1.45] text-[#666]">
                    {selectedTemplate.description}
                  </p>

                  <div className="mt-6 border-t border-[#EFEFEF] pt-5">
                    <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#B4B4B4]">
                      Attributes
                    </p>

                    <div className="grid grid-cols-2 gap-x-5 gap-y-3 text-[13px] font-medium text-[#666]">
                      {[
                        "Stage",
                        "Owner",
                        "Estimated value",
                        "Close confidence",
                        "Notes",
                        "Main point of contact",
                        "Priority",
                        "Projected close date",
                      ].map((item) => (
                        <div key={item} className="flex items-center gap-2">
                          <span className="text-[#999]">▧</span>
                          <span className="truncate">{item}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="mt-6 border-t border-[#EFEFEF] pt-5">
                    <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#B4B4B4]">
                      Views
                    </p>

                    <div className="space-y-2 text-[13px] font-medium text-[#666]">
                      <div>▣ Pipeline</div>
                      <div>▦ Deals</div>
                      <div>▦ High Value Opportunities</div>
                    </div>
                  </div>
                </aside>
              </div>

              <div className="flex h-[48px] items-center justify-end border-t border-[#EDEDED] px-4">
                <button
                  type="button"
                  onClick={() => startNaming(selectedTemplate)}
                  className="h-8 rounded-[8px] border border-[#E7E7EC] bg-white px-3 text-[13px] font-semibold text-[#27272A] shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-colors hover:border-[#D9D9E3] hover:bg-[#FCFCFD]"
                >
                  Use this template
                </button>
              </div>
            </>
          ) : null}

          {screen === "name" ? (
            <>
              <div className="flex h-[58px] items-center justify-between border-b border-[#EDEDED] px-5">
                <button
                  type="button"
                  onClick={() => setScreen("templates")}
                  className="flex items-center gap-2 rounded-[7px] px-2 py-1 text-[13px] font-medium text-[#555] hover:bg-[#F7F7F7]"
                >
                  <ChevronLeft className="h-4 w-4" />
                  Back to templates
                </button>

                <button
                  type="button"
                  onClick={closeModal}
                  className="flex h-7 w-7 items-center justify-center rounded-full text-[#999] hover:bg-[#F7F7F7] hover:text-[#111]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mx-auto flex w-full max-w-[620px] flex-1 flex-col justify-center px-8 py-10">
                <div className="mb-7">
                  <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-[14px] bg-[#F0EAF8] text-[22px]">
                    {selectedTemplate.emoji}
                  </div>

                  <h1 className="text-[24px] font-semibold tracking-[-0.03em] text-[#111]">
                    Create outreach list
                  </h1>

                  <p className="mt-2 text-[14px] font-medium leading-[1.5] text-[#777]">
                    Name this pipeline. Its stages are loaded from your
                    workspace Pipeline Stages settings.
                  </p>
                </div>

                <div className="space-y-5">
                  <div>
                    <label className="mb-1.5 block text-[12px] font-semibold text-[#777]">
                      List name
                    </label>
                    <input
                      autoFocus
                      value={listName}
                      onChange={(event) => setListName(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") void createList();
                      }}
                      placeholder="Investor search"
                      className="h-11 w-full rounded-[11px] border border-[#E5E5E5] bg-white px-3 text-[15px] font-medium text-[#111] outline-none placeholder:text-[#B4B4B4] focus:border-[#7C6BFF] focus:ring-2 focus:ring-[#E7E2F4]"
                    />
                  </div>

                  <div>
                    <label className="mb-2 block text-[12px] font-semibold text-[#777]">
                      Pipeline stages
                    </label>

                    <div className="flex flex-wrap gap-2">
                      {!settingsStagesLoaded ? (
                        <span className="inline-flex h-8 items-center rounded-[8px] border border-[#E5E5E5] bg-[#FAFAFA] px-3 text-[13px] font-medium text-[#999]">
                          Loading stages from Settings…
                        </span>
                      ) : (
                        stages.map((stage, index) => (
                          <span
                            key={stage.id || `${stage.name}-${index}`}
                            className="inline-flex h-8 items-center gap-2 rounded-[8px] border border-[#DCDCDC] bg-[#FAFAFA] px-3 text-[13px] font-medium text-[#333]"
                          >
                            <PipelineStageIcon stage={stage} />
                            {stage.name}
                          </span>
                        ))
                      )}
                    </div>

                    <p className="mt-2 text-[11px] font-medium text-[#999]">
                      Pipeline stages are managed in Settings and applied to every new pipeline.
                    </p>
                  </div>

                  {error ? (
                    <p className="rounded-[10px] bg-red-50 px-3 py-2 text-[13px] font-medium text-red-600">
                      {error}
                    </p>
                  ) : null}
                </div>
              </div>

              <div className="flex h-[56px] items-center justify-end gap-2 border-t border-[#EDEDED] px-4">
                <button
                  type="button"
                  onClick={closeModal}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#E7E7EC] bg-white px-3.5 text-[13px] font-semibold text-[#27272A] shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-all hover:border-[#D9D9E3] hover:bg-[#FCFCFD]"
                >
                  Cancel
                </button>

                <button
                  type="button"
                  disabled={!listName.trim() || creating || !settingsStagesLoaded}
                  onClick={() => void createList()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#E7E7EC] bg-white px-4 text-[13px] font-semibold text-[#27272A] shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-all hover:border-[#D9D9E3] hover:bg-[#FCFCFD] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <span>{creating ? "Creating…" : "Create list"}</span>
                </button>
              </div>
            </>
          ) : null}
        </main>
      </motion.div>
    </div>
  );
}