"use client";

import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter, useSearchParams } from "next/navigation";

import { trackMixpanel } from "@/components/analytics/MixpanelAnalytics";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query as firestoreQuery,
  serverTimestamp,
  setDoc,
  where,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";

import { auth, db } from "@/lib/firebaseClient";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookmarkPlus,
  Check,
  ChevronDown,
  Clock3,
  Download,
  ExternalLink,
  EyeOff,
  FileText,
  Filter,
  Flame,
  MessageCircle,
  MoreHorizontal,
  PanelLeft,
  Plus,
  Rows3,
  Search,
  Target,
  UserRound,
  X,
  Zap,
} from "lucide-react";

type OpportunityIntent =
  | "High intent"
  | "Problem aware"
  | "Relevant"
  | "Unscored";

type OpportunityStatus = "New" | "Reviewing" | "Saved" | "Dismissed";

type TrackedSearch = {
  id: string;
  searchId: string;
  name: string;
  query: string;
  isActive: boolean;
  status: string;
};

type StoredResult = {
  id: string;
  searchId: string;
  searchName: string;
  searchQuery: string;
  personKey: string;
  redditUsername: string;
  displayName: string;
  avatarUrl?: string;
  profileUrl: string;
  title: string;
  text: string;
  subreddit: string;
  postUrl: string;
  redditScore: number;
  commentCount: number;
  relevanceScore: number | null;
  relevanceReason: string;
  matchesOriginalIntent: boolean;
  status: string;
  discoveredAt: number;
};

type Opportunity = {
  id: string;
  personKey: string;
  redditUsername: string;
  displayName: string;
  avatarUrl?: string;
  profileUrl: string;
  matchScore: number | null;
  intent: OpportunityIntent;
  reason: string;
  latestEvidence: string;
  latestEvidenceUrl: string;
  evidenceCount: number;
  discoveredAt: number;
  source: string;
  subreddit: string;
  status: OpportunityStatus;
  searchIds: string[];
  searchNames: string[];
};

type ColumnKey =
  | "person"
  | "score"
  | "intent"
  | "reason"
  | "evidence"
  | "discovered"
  | "source";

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

type OpportunityHoverCardState = {
  opportunity: Opportunity;
  top: number;
  left: number;
} | null;

const COLUMN_STORAGE_KEY = "bantico:opportunity-feed-column-widths:v1";
const COLUMN_ORDER_STORAGE_KEY = "bantico:opportunity-feed-column-order:v1";
const HIDDEN_COLUMNS_STORAGE_KEY = "bantico:opportunity-feed-hidden-columns:v1";

function trackAppDemoOpportunityFeed(
  eventName: string,
  properties: Record<string, unknown> = {},
) {
  trackMixpanel(eventName, {
    surface: "demo",
    demo: true,
    demo_location: "app",
    demo_page: "opportunity_feed",
    source: "opportunity_feed",
    ...properties,
  });
}

const DEFAULT_COLUMN_ORDER: ColumnKey[] = [
  "person",
  "score",
  "intent",
  "reason",
  "evidence",
  "discovered",
  "source",
];

const DEFAULT_HIDDEN_COLUMNS: ColumnKey[] = [];

const COLUMN_LABELS: Record<ColumnKey, string> = {
  person: "Person",
  score: "Match score",
  intent: "Intent",
  reason: "Why they match",
  evidence: "Latest evidence",
  discovered: "Discovered",
  source: "Source",
};

type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

const ORGANISATION_ID_KEY = "bantico.signup.organisationId";
const WORKSPACE_ID_KEY = "bantico.signup.workspaceId";
const SIGNUP_STORAGE_KEY = "bantico_signup_draft";

function cleanStoredId(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function persistWorkspaceIds(ids: BanticoWorkspaceContext) {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.setItem(
      ORGANISATION_ID_KEY,
      ids.organisationId,
    );
    window.sessionStorage.setItem(
      WORKSPACE_ID_KEY,
      ids.workspaceId,
    );

    // Keep the existing workspace selectors in sync too.
    window.localStorage.setItem(
      "banticoOrganisationId",
      ids.organisationId,
    );
    window.localStorage.setItem(
      "organisationId",
      ids.organisationId,
    );
    window.localStorage.setItem(
      "bantico:selectedWorkspaceId",
      ids.workspaceId,
    );
    window.localStorage.setItem(
      "workspaceId",
      ids.workspaceId,
    );
  } catch {
    // Browser storage must never block Opportunity Feed.
  }
}

function readStoredWorkspaceIds(): BanticoWorkspaceContext {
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
          organisationId || cleanStoredId(draft.organisationId);
        workspaceId =
          workspaceId || cleanStoredId(draft.workspaceId);
      }
    }
  } catch {
    // Ignore unavailable/malformed browser storage.
  }

  return { organisationId, workspaceId };
}

async function resolveBanticoWorkspaceContext(
  currentUser: User,
): Promise<BanticoWorkspaceContext> {
  const uid = currentUser.uid;

  // 1. Explicit route IDs win when supplied.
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
      const ids = { organisationId, workspaceId };
      persistWorkspaceIds(ids);
      return ids;
    }
  }

  // 2. Reuse the canonical IDs established by onboarding/workspace selection.
  const stored = readStoredWorkspaceIds();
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
      return stored;
    }
  }

  // 3. Owner fallback using ONLY the canonical Organisation structure.
  const organisations = await getDocs(
    firestoreQuery(
      collection(db, "Organisation"),
      where("ownerUid", "==", uid),
      limit(5),
    ),
  );

  const selectedWorkspaceHint =
    typeof window !== "undefined"
      ? (
          window.localStorage.getItem("bantico:selectedWorkspaceId") ||
          window.localStorage.getItem("workspaceId") ||
          ""
        ).trim()
      : "";

  for (const organisationDocument of organisations.docs) {
    const organisationId = organisationDocument.id;
    const organisationData =
      organisationDocument.data() as Record<string, unknown>;
    const currentWorkspaceId = cleanStoredId(
      organisationData.currentWorkspaceId,
    );

    for (const workspaceId of Array.from(
      new Set([selectedWorkspaceHint, currentWorkspaceId].filter(Boolean)),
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
        const ids = { organisationId, workspaceId };
        persistWorkspaceIds(ids);
        return ids;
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
        where("ownerUid", "==", uid),
        limit(5),
      ),
    );

    if (!workspaces.empty) {
      const ids = {
        organisationId,
        workspaceId: workspaces.docs[0].id,
      };
      persistWorkspaceIds(ids);
      return ids;
    }
  }

  // 4. Team-member fallback through canonical WorkSpace/People documents.
  const people = await getDocs(
    firestoreQuery(
      collectionGroup(db, "People"),
      where("uid", "==", uid),
      limit(10),
    ),
  );

  for (const personDocument of people.docs) {
    const data = personDocument.data() as Record<string, unknown>;
    const status = cleanStoredId(data.status).toLowerCase();

    if (status === "disabled" || status === "inactive") continue;

    const organisationId =
      cleanStoredId(data.organisationId) ||
      cleanStoredId(data.organizationId);
    const workspaceId =
      cleanStoredId(data.workspaceId) ||
      cleanStoredId(data.workSpaceId);

    if (!organisationId || !workspaceId) continue;

    const ids = { organisationId, workspaceId };
    persistWorkspaceIds(ids);
    return ids;
  }

  throw new Error(
    "Your Bantico organisation or workspace could not be found.",
  );
}

function getWorkspaceDocumentRef(
  organisationId: string,
  workspaceId: string,
) {
  return doc(
    db,
    "Organisation",
    organisationId,
    "WorkSpace",
    workspaceId,
  );
}

const DEFAULT_COLUMN_WIDTHS: Record<ColumnKey, number> = {
  person: 250,
  score: 150,
  intent: 180,
  reason: 360,
  evidence: 330,
  discovered: 180,
  source: 170,
};

const MIN_COLUMN_WIDTHS: Record<ColumnKey, number> = {
  person: 190,
  score: 120,
  intent: 150,
  reason: 220,
  evidence: 220,
  discovered: 150,
  source: 140,
};

const INTENTS: OpportunityIntent[] = [
  "High intent",
  "Problem aware",
  "Relevant",
  "Unscored",
];

const INTENT_RANK: Record<OpportunityIntent, number> = {
  "High intent": 4,
  "Problem aware": 3,
  Relevant: 2,
  Unscored: 1,
};

const INTENT_PILL_STYLES: Record<OpportunityIntent, string> = {
  "High intent": "border-transparent bg-[#DDF7E7] text-[#18783A]",
  "Problem aware": "border-transparent bg-[#FFF0D7] text-[#9A5B00]",
  Relevant: "border-transparent bg-[#E2F2FB] text-[#1768AE]",
  Unscored: "border-transparent bg-[#F1F1F3] text-[#66686C]",
};

const MOCK_TRACKED_SEARCHES: TrackedSearch[] = [
  {
    id: "paid-acquisition",
    searchId: "paid-acquisition",
    name: "SaaS founders looking for paid acquisition help",
    query: "Find SaaS founders actively looking for help with paid acquisition",
    isActive: true,
    status: "active",
  },
  {
    id: "meta-ads",
    searchId: "meta-ads",
    name: "Ecommerce brands looking for a Meta ads agency",
    query: "Find ecommerce brands asking for recommendations for a Meta ads agency",
    isActive: true,
    status: "active",
  },
  {
    id: "seo-content",
    searchId: "seo-content",
    name: "Founders looking for SEO or content partners",
    query: "Find founders looking for an SEO or content marketing partner",
    isActive: true,
    status: "active",
  },
];

const MOCK_NOW = Date.now();

const MOCK_STORED_RESULTS: StoredResult[] = [
  // -----------------------------------------------------------------
  // SaaS founders looking for paid acquisition help — 8 buyers
  // -----------------------------------------------------------------
  {
    id: "paid-1",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    searchQuery: "Find SaaS founders actively looking for help with paid acquisition",
    personKey: "reddit:saasoperator",
    redditUsername: "saasoperator",
    displayName: "saasoperator",
    profileUrl: "https://www.reddit.com/user/saasoperator",
    title: "Looking for someone who can actually fix our paid acquisition",
    text: "B2B SaaS doing about $180k MRR. We spend roughly $25k/month across Meta and Google, CAC has climbed for three months, and I am open to bringing in an outside partner with strong SaaS experience.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    redditScore: 142,
    commentCount: 53,
    relevanceScore: 99,
    relevanceReason:
      "Budget: ~$25k/month in paid media; Need: lower CAC and rebuild acquisition performance; Buying signal: explicitly open to hiring an outside SaaS growth partner now.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 12 * 60_000,
  },
  {
    id: "paid-2",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    searchQuery: "Find SaaS founders actively looking for help with paid acquisition",
    personKey: "reddit:revopsfounder",
    redditUsername: "revopsfounder",
    displayName: "revopsfounder",
    profileUrl: "https://www.reddit.com/user/revopsfounder",
    title: "Need a B2B paid search specialist — recommendations?",
    text: "Our Google Ads used to generate qualified demos but performance dropped hard this quarter. Looking for someone who can audit the account and take over management if the fit is good.",
    subreddit: "PPC",
    postUrl: "https://www.reddit.com/r/PPC/",
    redditScore: 88,
    commentCount: 29,
    relevanceScore: 98,
    relevanceReason:
      "Service requested: Google Ads audit + ongoing management; Fit: specifically asks for B2B SaaS experience; Buying signal: already sourcing a specialist.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 24 * 60_000,
  },
  {
    id: "paid-3",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    searchQuery: "Find SaaS founders actively looking for help with paid acquisition",
    personKey: "reddit:hrtechfounder",
    redditUsername: "hrtechfounder",
    displayName: "hrtechfounder",
    profileUrl: "https://www.reddit.com/user/hrtechfounder",
    title: "Has anyone hired a demand gen agency that actually worked?",
    text: "We sell into mid-market HR teams and need a more predictable pipeline. Open to an agency if they understand our ICP and can own paid + landing page testing.",
    subreddit: "B2Bmarketing",
    postUrl: "https://www.reddit.com/r/B2Bmarketing/",
    redditScore: 101,
    commentCount: 44,
    relevanceScore: 97,
    relevanceReason:
      "Need: predictable qualified pipeline; Scope: paid acquisition plus landing-page testing; Buying signal: explicitly considering an agency and asking for recommendations.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 41 * 60_000,
  },
  {
    id: "paid-4",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    searchQuery: "Find SaaS founders actively looking for help with paid acquisition",
    personKey: "reddit:cloudfounder_",
    redditUsername: "cloudfounder_",
    displayName: "cloudfounder_",
    profileUrl: "https://www.reddit.com/user/cloudfounder_",
    title: "Our CAC doubled after scaling — who would you bring in?",
    text: "We went from $8k to $30k/month in spend and efficiency collapsed. I need somebody senior who can diagnose attribution, creative and campaign structure instead of just making new ads.",
    subreddit: "startups",
    postUrl: "https://www.reddit.com/r/startups/",
    redditScore: 76,
    commentCount: 31,
    relevanceScore: 96,
    relevanceReason:
      "Budget: ~$30k/month; Problem: CAC doubled during scale; Buying signal: asks who to bring in and wants senior acquisition expertise.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 58 * 60_000,
  },
  {
    id: "paid-5",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    searchQuery: "Find SaaS founders actively looking for help with paid acquisition",
    personKey: "reddit:fintechbuilder",
    redditUsername: "fintechbuilder",
    displayName: "fintechbuilder",
    profileUrl: "https://www.reddit.com/user/fintechbuilder",
    title: "Looking for a performance marketer for our fintech SaaS",
    text: "We have PMF and a working sales motion, but paid acquisition is still founder-run. Looking for a hands-on person or small team to own Google, LinkedIn and conversion testing.",
    subreddit: "Entrepreneur",
    postUrl: "https://www.reddit.com/r/Entrepreneur/",
    redditScore: 67,
    commentCount: 26,
    relevanceScore: 95,
    relevanceReason:
      "Company stage: has PMF and working sales; Scope: Google, LinkedIn and CRO; Buying signal: wants to hand ownership to a person or small team.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 83 * 60_000,
  },
  {
    id: "paid-6",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    searchQuery: "Find SaaS founders actively looking for help with paid acquisition",
    personKey: "reddit:productledceo",
    redditUsername: "productledceo",
    displayName: "productledceo",
    profileUrl: "https://www.reddit.com/user/productledceo",
    title: "Need help turning paid traffic into demos",
    text: "Traffic volume is fine but demo conversion is under 1%. I want someone who can look across ads, messaging and landing pages rather than optimize one channel in isolation.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    redditScore: 61,
    commentCount: 22,
    relevanceScore: 94,
    relevanceReason:
      "Problem: paid traffic is not converting into demos; Scope: ads + positioning + landing pages; Buying signal: actively wants outside help across the full funnel.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 2 * 3_600_000,
  },
  {
    id: "paid-7",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    searchQuery: "Find SaaS founders actively looking for help with paid acquisition",
    personKey: "reddit:securitysaas",
    redditUsername: "securitysaas",
    displayName: "securitysaas",
    profileUrl: "https://www.reddit.com/user/securitysaas",
    title: "Agency or fractional growth lead for a security SaaS?",
    text: "We are at $2.4M ARR and need to build a repeatable paid motion before Q4. Trying to decide between a specialist agency and a fractional growth lead. Curious who people recommend.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    redditScore: 54,
    commentCount: 35,
    relevanceScore: 93,
    relevanceReason:
      "Company scale: ~$2.4M ARR; Timing: wants a repeatable paid motion before Q4; Buying signal: comparing agency vs fractional options and requesting recommendations.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 3 * 3_600_000,
  },
  {
    id: "paid-8",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    searchQuery: "Find SaaS founders actively looking for help with paid acquisition",
    personKey: "reddit:analyticsfounder",
    redditUsername: "analyticsfounder",
    displayName: "analyticsfounder",
    profileUrl: "https://www.reddit.com/user/analyticsfounder",
    title: "Who is good at LinkedIn ads for B2B SaaS?",
    text: "We have a clear ICP and sales team but LinkedIn is too expensive with our current setup. Looking for someone with proven B2B SaaS results to help us rebuild it.",
    subreddit: "marketing",
    postUrl: "https://www.reddit.com/r/marketing/",
    redditScore: 49,
    commentCount: 18,
    relevanceScore: 92,
    relevanceReason:
      "Channel: LinkedIn Ads; Fit: clear B2B SaaS ICP and sales team already in place; Buying signal: directly looking for an experienced specialist to rebuild campaigns.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 4 * 3_600_000,
  },

  // -----------------------------------------------------------------
  // Ecommerce brands looking for a Meta ads agency — 5 buyers
  // -----------------------------------------------------------------
  {
    id: "meta-1",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    searchQuery: "Find ecommerce brands asking for recommendations for a Meta ads agency",
    personKey: "reddit:dtcbrandowner",
    redditUsername: "dtcbrandowner",
    displayName: "dtcbrandowner",
    profileUrl: "https://www.reddit.com/user/dtcbrandowner",
    title: "Any Meta ads agencies actually good with ecommerce creative?",
    text: "We do around $300k/month and creative fatigue is our biggest bottleneck. Looking for a team that can handle both creative strategy and media buying.",
    subreddit: "ecommerce",
    postUrl: "https://www.reddit.com/r/ecommerce/",
    redditScore: 118,
    commentCount: 41,
    relevanceScore: 99,
    relevanceReason:
      "Business scale: ~$300k/month revenue; Need: creative strategy + Meta media buying; Buying signal: directly asking for agency recommendations.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 18 * 60_000,
  },
  {
    id: "meta-2",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    searchQuery: "Find ecommerce brands asking for recommendations for a Meta ads agency",
    personKey: "reddit:skincareoperator",
    redditUsername: "skincareoperator",
    displayName: "skincareoperator",
    profileUrl: "https://www.reddit.com/user/skincareoperator",
    title: "Replacing our Meta agency — who would you shortlist?",
    text: "Beauty brand at roughly $5M/year. Current agency is slow on creative testing and reporting. We are planning to switch next month and want a performance + creative partner.",
    subreddit: "ecommerce",
    postUrl: "https://www.reddit.com/r/ecommerce/",
    redditScore: 94,
    commentCount: 38,
    relevanceScore: 98,
    relevanceReason:
      "Business scale: ~$5M/year; Timing: planning to switch agencies next month; Buying signal: actively shortlisting a replacement Meta + creative partner.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 36 * 60_000,
  },
  {
    id: "meta-3",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    searchQuery: "Find ecommerce brands asking for recommendations for a Meta ads agency",
    personKey: "reddit:homegoodsfounder",
    redditUsername: "homegoodsfounder",
    displayName: "homegoodsfounder",
    profileUrl: "https://www.reddit.com/user/homegoodsfounder",
    title: "Need a Meta buyer who can scale from $1k/day to $3k/day",
    text: "Our account is profitable around $1k/day but falls apart when we push budget. Looking for someone who has scaled home or lifestyle brands without destroying MER.",
    subreddit: "FacebookAds",
    postUrl: "https://www.reddit.com/r/FacebookAds/",
    redditScore: 81,
    commentCount: 27,
    relevanceScore: 97,
    relevanceReason:
      "Current spend: ~$1k/day with goal to reach ~$3k/day; Need: scale while protecting MER; Buying signal: actively looking for an experienced Meta buyer.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 69 * 60_000,
  },
  {
    id: "meta-4",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    searchQuery: "Find ecommerce brands asking for recommendations for a Meta ads agency",
    personKey: "reddit:petbrandco",
    redditUsername: "petbrandco",
    displayName: "petbrandco",
    profileUrl: "https://www.reddit.com/user/petbrandco",
    title: "Looking for a small paid social agency for our pet brand",
    text: "We need more creative volume and tighter weekly testing. Prefer a smaller agency where senior people actually touch the account. Any recommendations?",
    subreddit: "DTC",
    postUrl: "https://www.reddit.com/r/DTC/",
    redditScore: 70,
    commentCount: 21,
    relevanceScore: 95,
    relevanceReason:
      "Need: higher creative volume + weekly testing; Preference: small senior-led agency; Buying signal: directly asking for paid social agency recommendations.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 2 * 3_600_000,
  },
  {
    id: "meta-5",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    searchQuery: "Find ecommerce brands asking for recommendations for a Meta ads agency",
    personKey: "reddit:appareloperator",
    redditUsername: "appareloperator",
    displayName: "appareloperator",
    profileUrl: "https://www.reddit.com/user/appareloperator",
    title: "Meta performance dropped after $100k/month — need outside eyes",
    text: "We crossed $100k/month in Meta spend and performance flattened. Looking for an agency or consultant who has handled larger apparel accounts and can audit our structure.",
    subreddit: "ecommerce",
    postUrl: "https://www.reddit.com/r/ecommerce/",
    redditScore: 64,
    commentCount: 24,
    relevanceScore: 94,
    relevanceReason:
      "Spend: $100k+/month on Meta; Problem: performance plateau at scale; Buying signal: looking for an agency or consultant to audit and improve the account.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 5 * 3_600_000,
  },

  // -----------------------------------------------------------------
  // Founders looking for SEO or content partners — 3 buyers
  // -----------------------------------------------------------------
  {
    id: "seo-1",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    searchQuery: "Find founders looking for an SEO or content marketing partner",
    personKey: "reddit:b2bfounder",
    redditUsername: "b2bfounder",
    displayName: "b2bfounder",
    profileUrl: "https://www.reddit.com/user/b2bfounder",
    title: "Need an SEO/content partner for our B2B startup — where should I look?",
    text: "We have product-market fit and a small sales team, but organic is basically nonexistent. Looking for a small team that can own strategy, content and SEO end to end.",
    subreddit: "startups",
    postUrl: "https://www.reddit.com/r/startups/",
    redditScore: 87,
    commentCount: 34,
    relevanceScore: 99,
    relevanceReason:
      "Company stage: product-market fit with sales already working; Scope: SEO + content strategy end to end; Buying signal: actively searching for a small external partner.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 31 * 60_000,
  },
  {
    id: "seo-2",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    searchQuery: "Find founders looking for an SEO or content marketing partner",
    personKey: "reddit:devtoolfounder",
    redditUsername: "devtoolfounder",
    displayName: "devtoolfounder",
    profileUrl: "https://www.reddit.com/user/devtoolfounder",
    title: "Looking for a technical content/SEO team for developer audiences",
    text: "We have strong word of mouth but almost no search presence. Need a partner that can interview our engineers and turn that into genuinely technical content, not generic AI posts.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    redditScore: 72,
    commentCount: 28,
    relevanceScore: 97,
    relevanceReason:
      "Need: technical SEO/content for developer buyers; Constraint: wants expert-led content, not generic output; Buying signal: explicitly looking for a partner.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 73 * 60_000,
  },
  {
    id: "seo-3",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    searchQuery: "Find founders looking for an SEO or content marketing partner",
    personKey: "reddit:opssoftwareceo",
    redditUsername: "opssoftwareceo",
    displayName: "opssoftwareceo",
    profileUrl: "https://www.reddit.com/user/opssoftwareceo",
    title: "Who is good at building B2B organic growth from zero?",
    text: "We are at about $1.5M ARR and want to invest seriously in organic. Looking for someone who can own keyword strategy, customer-led content and distribution for the next 6-12 months.",
    subreddit: "B2Bmarketing",
    postUrl: "https://www.reddit.com/r/B2Bmarketing/",
    redditScore: 58,
    commentCount: 19,
    relevanceScore: 95,
    relevanceReason:
      "Company scale: ~$1.5M ARR; Commitment: wants a 6-12 month organic program; Buying signal: looking for someone to own strategy, content and distribution.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 3 * 3_600_000,
  },
  {
    id: "paid-9",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    searchQuery: "Find SaaS founders actively looking for help with paid acquisition",
    personKey: "reddit:legaltechceo",
    redditUsername: "legaltechceo",
    displayName: "legaltechceo",
    profileUrl: "https://www.reddit.com/user/legaltechceo",
    title: "Need someone senior to rebuild our paid acquisition motion",
    text:
      "We are around $3M ARR and have relied mostly on outbound. We want to make paid a serious channel this year and need someone who can own the strategy, setup and testing rather than just run campaigns.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    redditScore: 73,
    commentCount: 27,
    relevanceScore: 94,
    relevanceReason:
      "Company scale: ~$3M ARR; Need: build paid acquisition from the ground up; Buying signal: wants a senior external owner rather than tactical campaign support.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 5 * 3_600_000,
  },
  {
    id: "paid-10",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    searchQuery: "Find SaaS founders actively looking for help with paid acquisition",
    personKey: "reddit:workflowfounder",
    redditUsername: "workflowfounder",
    displayName: "workflowfounder",
    profileUrl: "https://www.reddit.com/user/workflowfounder",
    title: "Paid acquisition is our weakest channel — agency recommendations?",
    text:
      "SEO and outbound both work for us but paid has never really clicked. We have budget to test properly now and would rather work with a team that has already done this for vertical SaaS.",
    subreddit: "startups",
    postUrl: "https://www.reddit.com/r/startups/",
    redditScore: 62,
    commentCount: 23,
    relevanceScore: 93,
    relevanceReason:
      "Budget: explicitly available for serious testing; Fit: vertical SaaS experience requested; Buying signal: directly asking for agency recommendations.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 6 * 3_600_000,
  },
  {
    id: "paid-11",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    searchQuery: "Find SaaS founders actively looking for help with paid acquisition",
    personKey: "reddit:aiopsfounder",
    redditUsername: "aiopsfounder",
    displayName: "aiopsfounder",
    profileUrl: "https://www.reddit.com/user/aiopsfounder",
    title: "Who would you hire to audit $40k/month in Google Ads?",
    text:
      "We have an internal marketer but want an experienced outside operator to review structure, attribution and search terms before we scale further. Ideally someone who understands technical B2B.",
    subreddit: "PPC",
    postUrl: "https://www.reddit.com/r/PPC/",
    redditScore: 57,
    commentCount: 20,
    relevanceScore: 92,
    relevanceReason:
      "Spend: ~$40k/month; Scope: audit structure, attribution and search terms; Buying signal: explicitly wants an experienced outside operator.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 7 * 3_600_000,
  },
  {
    id: "paid-12",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    searchQuery: "Find SaaS founders actively looking for help with paid acquisition",
    personKey: "reddit:procurementceo",
    redditUsername: "procurementceo",
    displayName: "procurementceo",
    profileUrl: "https://www.reddit.com/user/procurementceo",
    title: "Looking for a growth partner before our Series A push",
    text:
      "We need to prove a more repeatable inbound and paid engine before fundraising. Looking for someone who can work closely with our founder and sales lead for the next 3-6 months.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    redditScore: 51,
    commentCount: 17,
    relevanceScore: 91,
    relevanceReason:
      "Timing: pre-Series A growth push; Scope: 3-6 month engagement; Buying signal: actively looking for a hands-on growth partner.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 8 * 3_600_000,
  },

  {
    id: "meta-6",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    searchQuery: "Find ecommerce brands asking for recommendations for a Meta ads agency",
    personKey: "reddit:supplementoperator",
    redditUsername: "supplementoperator",
    displayName: "supplementoperator",
    profileUrl: "https://www.reddit.com/user/supplementoperator",
    title: "Need a Meta agency comfortable with $150k+/month spend",
    text:
      "We are scaling a supplement brand and our current team is maxed out. Looking for a partner that can handle media buying, creative testing and weekly reporting at this spend level.",
    subreddit: "ecommerce",
    postUrl: "https://www.reddit.com/r/ecommerce/",
    redditScore: 79,
    commentCount: 32,
    relevanceScore: 96,
    relevanceReason:
      "Spend: $150k+/month; Scope: media buying + creative testing + reporting; Buying signal: actively sourcing a partner that can operate at scale.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 3 * 3_600_000,
  },
  {
    id: "meta-7",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    searchQuery: "Find ecommerce brands asking for recommendations for a Meta ads agency",
    personKey: "reddit:coffeecommerce",
    redditUsername: "coffeecommerce",
    displayName: "coffeecommerce",
    profileUrl: "https://www.reddit.com/user/coffeecommerce",
    title: "Anyone know a good paid social team for subscription ecommerce?",
    text:
      "We sell coffee subscriptions and need a team that understands retention economics, not just front-end ROAS. Looking for recommendations from other subscription brands.",
    subreddit: "DTC",
    postUrl: "https://www.reddit.com/r/DTC/",
    redditScore: 68,
    commentCount: 25,
    relevanceScore: 95,
    relevanceReason:
      "Business model: subscription ecommerce; Need: paid social tied to retention economics; Buying signal: directly asking peer operators for team recommendations.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 4 * 3_600_000,
  },
  {
    id: "meta-8",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    searchQuery: "Find ecommerce brands asking for recommendations for a Meta ads agency",
    personKey: "reddit:fashionbrandops",
    redditUsername: "fashionbrandops",
    displayName: "fashionbrandops",
    profileUrl: "https://www.reddit.com/user/fashionbrandops",
    title: "Firing our Facebook ads agency — what should I look for next?",
    text:
      "We are tired of slow reporting and recycled creative. Planning to make a change this month and want a more proactive agency that can own creative strategy as well as buying.",
    subreddit: "FacebookAds",
    postUrl: "https://www.reddit.com/r/FacebookAds/",
    redditScore: 74,
    commentCount: 30,
    relevanceScore: 94,
    relevanceReason:
      "Timing: switching this month; Pain: weak reporting + recycled creative; Buying signal: actively defining requirements for the replacement agency.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 6 * 3_600_000,
  },
  {
    id: "meta-9",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    searchQuery: "Find ecommerce brands asking for recommendations for a Meta ads agency",
    personKey: "reddit:furniturefounder",
    redditUsername: "furniturefounder",
    displayName: "furniturefounder",
    profileUrl: "https://www.reddit.com/user/furniturefounder",
    title: "Looking for an agency to help us scale Meta internationally",
    text:
      "US is working well and we want to expand paid social into the UK and Germany. Looking for a team with experience localizing creative and scaling ecommerce across markets.",
    subreddit: "ecommerce",
    postUrl: "https://www.reddit.com/r/ecommerce/",
    redditScore: 55,
    commentCount: 18,
    relevanceScore: 92,
    relevanceReason:
      "Growth goal: international expansion; Need: localized creative + multi-market Meta scaling; Buying signal: actively looking for an experienced agency.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 9 * 3_600_000,
  },

  {
    id: "seo-4",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    searchQuery: "Find founders looking for an SEO or content marketing partner",
    personKey: "reddit:cybersecurityceo",
    redditUsername: "cybersecurityceo",
    displayName: "cybersecurityceo",
    profileUrl: "https://www.reddit.com/user/cybersecurityceo",
    title: "Need a technical SEO/content partner for cybersecurity",
    text:
      "Our buyers are security leaders and generic content does not work. Looking for a partner that can interview subject matter experts and build a serious organic program around technical topics.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    redditScore: 69,
    commentCount: 24,
    relevanceScore: 96,
    relevanceReason:
      "Audience: security leaders; Need: SME-led technical SEO/content; Buying signal: explicitly looking for a specialized external partner.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 2 * 3_600_000,
  },
  {
    id: "seo-5",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    searchQuery: "Find founders looking for an SEO or content marketing partner",
    personKey: "reddit:finopsfounder",
    redditUsername: "finopsfounder",
    displayName: "finopsfounder",
    profileUrl: "https://www.reddit.com/user/finopsfounder",
    title: "Looking for someone to own SEO after our first funding round",
    text:
      "We just raised and want to invest in organic properly. Need someone to build the roadmap, publish consistently and report against pipeline, not vanity traffic.",
    subreddit: "startups",
    postUrl: "https://www.reddit.com/r/startups/",
    redditScore: 63,
    commentCount: 21,
    relevanceScore: 95,
    relevanceReason:
      "Funding signal: recently raised; Scope: roadmap + execution + pipeline reporting; Buying signal: ready to invest in a long-term organic partner.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 4 * 3_600_000,
  },
  {
    id: "seo-6",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    searchQuery: "Find founders looking for an SEO or content marketing partner",
    personKey: "reddit:healthtechgrowth",
    redditUsername: "healthtechgrowth",
    displayName: "healthtechgrowth",
    profileUrl: "https://www.reddit.com/user/healthtechgrowth",
    title: "Any B2B content agencies that understand healthcare?",
    text:
      "We need a partner who can create credible content for operations and finance leaders in healthcare. Most agencies we talk to feel too generic.",
    subreddit: "B2Bmarketing",
    postUrl: "https://www.reddit.com/r/B2Bmarketing/",
    redditScore: 60,
    commentCount: 19,
    relevanceScore: 93,
    relevanceReason:
      "Industry fit: healthcare B2B; Need: credible vertical content; Buying signal: already evaluating agencies and asking for recommendations.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 6 * 3_600_000,
  },
  {
    id: "seo-7",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    searchQuery: "Find founders looking for an SEO or content marketing partner",
    personKey: "reddit:remoteworkceo",
    redditUsername: "remoteworkceo",
    displayName: "remoteworkceo",
    profileUrl: "https://www.reddit.com/user/remoteworkceo",
    title: "SEO is finally a priority — looking for the right partner",
    text:
      "We are doing roughly $120k MRR and have almost no organic acquisition. Looking for a small team that can build topic strategy, write with our experts and own distribution.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    redditScore: 52,
    commentCount: 16,
    relevanceScore: 91,
    relevanceReason:
      "Company scale: ~$120k MRR; Need: topic strategy + expert-led writing + distribution; Buying signal: organic is now a funded priority and they want a partner.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 8 * 3_600_000,
  },

];


const MORE_MOCK_RESULTS: StoredResult[] = [
  // Paid acquisition — +8 (20 total)
  {
    id: "paid-13",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    searchQuery: "Find SaaS founders actively looking for help with paid acquisition",
    personKey: "reddit:crmfounderhq",
    redditUsername: "crmfounderhq",
    displayName: "crmfounderhq",
    profileUrl: "https://www.reddit.com/user/crmfounderhq",
    title: "Need a paid growth partner who understands sales-led SaaS",
    text:
      "We are at $210k MRR and paid has never become a reliable channel. Looking for someone who can work with our sales data, rebuild Google and LinkedIn, and own weekly experimentation.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    redditScore: 84,
    commentCount: 29,
    relevanceScore: 95,
    relevanceReason:
      "Company scale: ~$210k MRR; Need: rebuild Google + LinkedIn around sales data; Buying signal: actively looking for an external paid growth partner.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 9 * 3_600_000,
  },
  {
    id: "paid-14",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    searchQuery: "Find SaaS founders actively looking for help with paid acquisition",
    personKey: "reddit:insurtechbuilder",
    redditUsername: "insurtechbuilder",
    displayName: "insurtechbuilder",
    profileUrl: "https://www.reddit.com/user/insurtechbuilder",
    title: "Who can help us scale Google Ads without wrecking CAC?",
    text:
      "We have a profitable campaign at about $15k/month but every attempt to scale hurts economics. Looking for someone experienced with high-LTV B2B products.",
    subreddit: "PPC",
    postUrl: "https://www.reddit.com/r/PPC/",
    redditScore: 71,
    commentCount: 24,
    relevanceScore: 94,
    relevanceReason:
      "Current spend: ~$15k/month; Goal: scale while protecting CAC; Buying signal: actively looking for a specialist with relevant B2B experience.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 10 * 3_600_000,
  },
  {
    id: "paid-15",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    searchQuery: "Find SaaS founders actively looking for help with paid acquisition",
    personKey: "reddit:saasfinanceceo",
    redditUsername: "saasfinanceceo",
    displayName: "saasfinanceceo",
    profileUrl: "https://www.reddit.com/user/saasfinanceceo",
    title: "Looking for help before we double our paid budget",
    text:
      "We are planning to go from $20k to $40k/month next quarter and want an expert to audit creative, attribution and landing pages before we do it.",
    subreddit: "marketing",
    postUrl: "https://www.reddit.com/r/marketing/",
    redditScore: 65,
    commentCount: 22,
    relevanceScore: 93,
    relevanceReason:
      "Budget increase: $20k → $40k/month; Scope: creative + attribution + landing pages; Buying signal: wants an expert before scaling.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 11 * 3_600_000,
  },
  {
    id: "paid-16",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    searchQuery: "Find SaaS founders actively looking for help with paid acquisition",
    personKey: "reddit:opsplatformfounder",
    redditUsername: "opsplatformfounder",
    displayName: "opsplatformfounder",
    profileUrl: "https://www.reddit.com/user/opsplatformfounder",
    title: "Paid ads are generating leads but not pipeline",
    text:
      "We can get form fills but almost none turn into real opportunities. Looking for someone who can fix targeting and the conversion path end to end.",
    subreddit: "B2Bmarketing",
    postUrl: "https://www.reddit.com/r/B2Bmarketing/",
    redditScore: 59,
    commentCount: 19,
    relevanceScore: 92,
    relevanceReason:
      "Problem: lead quality is poor despite volume; Need: targeting + funnel correction; Buying signal: explicitly looking for outside help.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 12 * 3_600_000,
  },
  {
    id: "paid-17",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    searchQuery: "Find SaaS founders actively looking for help with paid acquisition",
    personKey: "reddit:edtechoperator",
    redditUsername: "edtechoperator",
    displayName: "edtechoperator",
    profileUrl: "https://www.reddit.com/user/edtechoperator",
    title: "Need a performance marketer for our next growth stage",
    text:
      "We are moving from founder-led growth to a repeatable acquisition engine. Looking for someone who can own paid search, paid social and testing cadence.",
    subreddit: "Entrepreneur",
    postUrl: "https://www.reddit.com/r/Entrepreneur/",
    redditScore: 52,
    commentCount: 18,
    relevanceScore: 91,
    relevanceReason:
      "Stage: moving beyond founder-led growth; Scope: paid search + paid social; Buying signal: actively looking for someone to own acquisition.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 13 * 3_600_000,
  },
  {
    id: "paid-18",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    searchQuery: "Find SaaS founders actively looking for help with paid acquisition",
    personKey: "reddit:workflowai",
    redditUsername: "workflowai",
    displayName: "workflowai",
    profileUrl: "https://www.reddit.com/user/workflowai",
    title: "Any agency strong at paid acquisition for AI SaaS?",
    text:
      "We have traction through communities and partnerships but paid is weak. Looking for a team with real AI/B2B experience, not generic ecommerce playbooks.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    redditScore: 48,
    commentCount: 17,
    relevanceScore: 90,
    relevanceReason:
      "Need: B2B/AI paid acquisition expertise; Constraint: rejects generic playbooks; Buying signal: directly asking for an agency.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 14 * 3_600_000,
  },
  {
    id: "paid-19",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    searchQuery: "Find SaaS founders actively looking for help with paid acquisition",
    personKey: "reddit:devopsceo",
    redditUsername: "devopsceo",
    displayName: "devopsceo",
    profileUrl: "https://www.reddit.com/user/devopsceo",
    title: "Looking for someone to audit our whole paid funnel",
    text:
      "Google and LinkedIn are both underperforming and our landing pages are probably part of the problem. Need someone senior to diagnose the full funnel.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    redditScore: 45,
    commentCount: 15,
    relevanceScore: 89,
    relevanceReason:
      "Channels: Google + LinkedIn; Problem: paid funnel underperforming; Buying signal: specifically wants a senior end-to-end audit.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 16 * 3_600_000,
  },
  {
    id: "paid-20",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    searchQuery: "Find SaaS founders actively looking for help with paid acquisition",
    personKey: "reddit:verticalsaasowner",
    redditUsername: "verticalsaasowner",
    displayName: "verticalsaasowner",
    profileUrl: "https://www.reddit.com/user/verticalsaasowner",
    title: "Need outside help with acquisition before hiring internally",
    text:
      "We are not ready for a full-time growth hire but need to get paid acquisition working now. Looking for a fractional person or small agency for the next few months.",
    subreddit: "startups",
    postUrl: "https://www.reddit.com/r/startups/",
    redditScore: 43,
    commentCount: 14,
    relevanceScore: 88,
    relevanceReason:
      "Timing: needs help now before hiring internally; Engagement: fractional or small agency; Buying signal: clear short-term budgeted need.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 18 * 3_600_000,
  },

  // Meta ads — +9 (18 total)
  {
    id: "meta-10",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    searchQuery: "Find ecommerce brands asking for recommendations for a Meta ads agency",
    personKey: "reddit:beautybrandgrowth",
    redditUsername: "beautybrandgrowth",
    displayName: "beautybrandgrowth",
    profileUrl: "https://www.reddit.com/user/beautybrandgrowth",
    title: "Looking for a Meta agency that can own creative too",
    text:
      "We are at roughly $400k/month revenue and creative output is our bottleneck. Need a team that can source creators, develop concepts and run the account.",
    subreddit: "ecommerce",
    postUrl: "https://www.reddit.com/r/ecommerce/",
    redditScore: 82,
    commentCount: 31,
    relevanceScore: 96,
    relevanceReason:
      "Scale: ~$400k/month revenue; Need: creative production + media buying; Buying signal: actively searching for a full-service Meta partner.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 7 * 3_600_000,
  },
  {
    id: "meta-11",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    searchQuery: "Find ecommerce brands asking for recommendations for a Meta ads agency",
    personKey: "reddit:snackbrandowner",
    redditUsername: "snackbrandowner",
    displayName: "snackbrandowner",
    profileUrl: "https://www.reddit.com/user/snackbrandowner",
    title: "Any good Meta teams for food & beverage?",
    text:
      "We are a growing snack brand and want to scale beyond founder-run ads. Looking for a team that understands creative testing and retail + DTC economics.",
    subreddit: "DTC",
    postUrl: "https://www.reddit.com/r/DTC/",
    redditScore: 75,
    commentCount: 26,
    relevanceScore: 95,
    relevanceReason:
      "Category: food & beverage; Need: creative testing + media buying; Buying signal: wants to move beyond founder-run ads.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 8 * 3_600_000,
  },
  {
    id: "meta-12",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    searchQuery: "Find ecommerce brands asking for recommendations for a Meta ads agency",
    personKey: "reddit:travelgearco",
    redditUsername: "travelgearco",
    displayName: "travelgearco",
    profileUrl: "https://www.reddit.com/user/travelgearco",
    title: "Need a Meta audit before holiday scaling",
    text:
      "We plan to triple spend for Q4 and want outside eyes on account structure, creative fatigue and attribution first. Who would you recommend?",
    subreddit: "FacebookAds",
    postUrl: "https://www.reddit.com/r/FacebookAds/",
    redditScore: 70,
    commentCount: 23,
    relevanceScore: 94,
    relevanceReason:
      "Timing: pre-Q4 scale; Goal: triple spend; Buying signal: explicitly asking for an outside Meta audit and recommendations.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 10 * 3_600_000,
  },
  {
    id: "meta-13",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    searchQuery: "Find ecommerce brands asking for recommendations for a Meta ads agency",
    personKey: "reddit:wellnesscommerce",
    redditUsername: "wellnesscommerce",
    displayName: "wellnesscommerce",
    profileUrl: "https://www.reddit.com/user/wellnesscommerce",
    title: "Switching agencies after three flat months",
    text:
      "Performance has plateaued and our current agency is not bringing new ideas. We want a more proactive team that can move fast on creative and testing.",
    subreddit: "ecommerce",
    postUrl: "https://www.reddit.com/r/ecommerce/",
    redditScore: 66,
    commentCount: 21,
    relevanceScore: 93,
    relevanceReason:
      "Pain: three months of flat performance; Need: faster creative/testing; Buying signal: explicitly preparing to switch agencies.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 11 * 3_600_000,
  },
  {
    id: "meta-14",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    searchQuery: "Find ecommerce brands asking for recommendations for a Meta ads agency",
    personKey: "reddit:jewelryfounder",
    redditUsername: "jewelryfounder",
    displayName: "jewelryfounder",
    profileUrl: "https://www.reddit.com/user/jewelryfounder",
    title: "Looking for an agency to get us past $50k/month spend",
    text:
      "We are profitable at $25k-$30k/month but cannot scale further. Looking for an agency with strong creative strategy for jewelry or fashion.",
    subreddit: "DTC",
    postUrl: "https://www.reddit.com/r/DTC/",
    redditScore: 60,
    commentCount: 20,
    relevanceScore: 92,
    relevanceReason:
      "Current spend: ~$25k-$30k/month; Goal: scale beyond $50k/month; Buying signal: explicitly looking for a category-relevant agency.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 12 * 3_600_000,
  },
  {
    id: "meta-15",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    searchQuery: "Find ecommerce brands asking for recommendations for a Meta ads agency",
    personKey: "reddit:fitnessbrandco",
    redditUsername: "fitnessbrandco",
    displayName: "fitnessbrandco",
    profileUrl: "https://www.reddit.com/user/fitnessbrandco",
    title: "Need more creative testing — agency recommendations?",
    text:
      "Our account is decent but we only test a handful of concepts each month. Looking for a team that can produce and test much more aggressively.",
    subreddit: "ecommerce",
    postUrl: "https://www.reddit.com/r/ecommerce/",
    redditScore: 56,
    commentCount: 18,
    relevanceScore: 91,
    relevanceReason:
      "Bottleneck: creative testing volume; Need: agency-led production + experimentation; Buying signal: asking directly for agency recommendations.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 13 * 3_600_000,
  },
  {
    id: "meta-16",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    searchQuery: "Find ecommerce brands asking for recommendations for a Meta ads agency",
    personKey: "reddit:homefitnessops",
    redditUsername: "homefitnessops",
    displayName: "homefitnessops",
    profileUrl: "https://www.reddit.com/user/homefitnessops",
    title: "Who can help us fix Meta before Black Friday?",
    text:
      "CPMs are up, creative is stale and our team is stretched. Looking for outside help before the holiday season ramps up.",
    subreddit: "FacebookAds",
    postUrl: "https://www.reddit.com/r/FacebookAds/",
    redditScore: 54,
    commentCount: 17,
    relevanceScore: 90,
    relevanceReason:
      "Urgency: pre-Black Friday; Problems: CPM + stale creative + bandwidth; Buying signal: looking for immediate outside help.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 15 * 3_600_000,
  },
  {
    id: "meta-17",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    searchQuery: "Find ecommerce brands asking for recommendations for a Meta ads agency",
    personKey: "reddit:kidsbrandowner",
    redditUsername: "kidsbrandowner",
    displayName: "kidsbrandowner",
    profileUrl: "https://www.reddit.com/user/kidsbrandowner",
    title: "Looking for a senior Meta consultant for a second opinion",
    text:
      "We spend around $80k/month and want an independent audit before renewing with our current agency. Ideally someone who has worked with parenting brands.",
    subreddit: "ecommerce",
    postUrl: "https://www.reddit.com/r/ecommerce/",
    redditScore: 49,
    commentCount: 16,
    relevanceScore: 89,
    relevanceReason:
      "Spend: ~$80k/month; Timing: before agency renewal; Buying signal: actively sourcing an independent senior consultant.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 17 * 3_600_000,
  },
  {
    id: "meta-18",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    searchQuery: "Find ecommerce brands asking for recommendations for a Meta ads agency",
    personKey: "reddit:outdoorbrandops",
    redditUsername: "outdoorbrandops",
    displayName: "outdoorbrandops",
    profileUrl: "https://www.reddit.com/user/outdoorbrandops",
    title: "Need an agency for Meta + creative localization",
    text:
      "We are expanding from the US into Europe and need a partner who can localize creative while managing paid social across markets.",
    subreddit: "DTC",
    postUrl: "https://www.reddit.com/r/DTC/",
    redditScore: 46,
    commentCount: 15,
    relevanceScore: 88,
    relevanceReason:
      "Growth goal: international expansion; Need: localization + paid social management; Buying signal: looking for a multi-market agency partner.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 20 * 3_600_000,
  },

  // SEO/content — +9 (16 total)
  {
    id: "seo-8",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    searchQuery: "Find founders looking for an SEO or content marketing partner",
    personKey: "reddit:paymentsfounder",
    redditUsername: "paymentsfounder",
    displayName: "paymentsfounder",
    profileUrl: "https://www.reddit.com/user/paymentsfounder",
    title: "Looking for a B2B SEO partner after PMF",
    text:
      "Sales are working but organic is almost zero. We want a team that can build the strategy, interview customers and publish consistently.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    redditScore: 72,
    commentCount: 25,
    relevanceScore: 96,
    relevanceReason:
      "Stage: post-PMF; Need: strategy + customer interviews + publishing; Buying signal: actively looking for an external SEO partner.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 5 * 3_600_000,
  },
  {
    id: "seo-9",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    searchQuery: "Find founders looking for an SEO or content marketing partner",
    personKey: "reddit:logisticsceo",
    redditUsername: "logisticsceo",
    displayName: "logisticsceo",
    profileUrl: "https://www.reddit.com/user/logisticsceo",
    title: "Any content agencies good at complex B2B products?",
    text:
      "We sell logistics software and need someone who can turn SME interviews into content that actually supports pipeline. Most agencies feel too surface-level.",
    subreddit: "B2Bmarketing",
    postUrl: "https://www.reddit.com/r/B2Bmarketing/",
    redditScore: 68,
    commentCount: 22,
    relevanceScore: 95,
    relevanceReason:
      "Industry: complex B2B software; Need: SME-led content tied to pipeline; Buying signal: already evaluating agencies.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 7 * 3_600_000,
  },
  {
    id: "seo-10",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    searchQuery: "Find founders looking for an SEO or content marketing partner",
    personKey: "reddit:hrsoftwareceo",
    redditUsername: "hrsoftwareceo",
    displayName: "hrsoftwareceo",
    profileUrl: "https://www.reddit.com/user/hrsoftwareceo",
    title: "Need someone to own organic demand gen",
    text:
      "We want one partner to own SEO, content briefs, expert interviews and distribution instead of coordinating multiple freelancers.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    redditScore: 63,
    commentCount: 20,
    relevanceScore: 94,
    relevanceReason:
      "Scope: SEO + content + distribution; Preference: single accountable partner; Buying signal: wants to consolidate external work now.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 9 * 3_600_000,
  },
  {
    id: "seo-11",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    searchQuery: "Find founders looking for an SEO or content marketing partner",
    personKey: "reddit:recruitingtechfounder",
    redditUsername: "recruitingtechfounder",
    displayName: "recruitingtechfounder",
    profileUrl: "https://www.reddit.com/user/recruitingtechfounder",
    title: "Looking for SEO help before we expand into the US",
    text:
      "We have traction in Europe and want to build US organic demand before expanding sales. Need a partner who understands B2B search and category education.",
    subreddit: "startups",
    postUrl: "https://www.reddit.com/r/startups/",
    redditScore: 58,
    commentCount: 18,
    relevanceScore: 93,
    relevanceReason:
      "Expansion: entering US market; Need: B2B SEO + category education; Buying signal: looking for a partner before sales expansion.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 10 * 3_600_000,
  },
  {
    id: "seo-12",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    searchQuery: "Find founders looking for an SEO or content marketing partner",
    personKey: "reddit:devsecopsfounder",
    redditUsername: "devsecopsfounder",
    displayName: "devsecopsfounder",
    profileUrl: "https://www.reddit.com/user/devsecopsfounder",
    title: "Technical content partner recommendations?",
    text:
      "We need content written for engineers and security teams, not generic marketing copy. Looking for a small specialist team.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    redditScore: 55,
    commentCount: 17,
    relevanceScore: 92,
    relevanceReason:
      "Audience: engineers + security; Need: specialist technical content; Buying signal: directly asking for partner recommendations.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 11 * 3_600_000,
  },
  {
    id: "seo-13",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    searchQuery: "Find founders looking for an SEO or content marketing partner",
    personKey: "reddit:accountingsoftwareceo",
    redditUsername: "accountingsoftwareceo",
    displayName: "accountingsoftwareceo",
    profileUrl: "https://www.reddit.com/user/accountingsoftwareceo",
    title: "Who can build an SEO moat for vertical SaaS?",
    text:
      "We have decent branded traffic but almost no non-brand organic. Looking for someone to own keyword strategy and editorial for the next year.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    redditScore: 50,
    commentCount: 16,
    relevanceScore: 91,
    relevanceReason:
      "Need: non-brand organic growth; Commitment: year-long strategy; Buying signal: actively looking for an owner of SEO + editorial.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 13 * 3_600_000,
  },
  {
    id: "seo-14",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    searchQuery: "Find founders looking for an SEO or content marketing partner",
    personKey: "reddit:medtechgrowth",
    redditUsername: "medtechgrowth",
    displayName: "medtechgrowth",
    profileUrl: "https://www.reddit.com/user/medtechgrowth",
    title: "Need a content team comfortable with regulated industries",
    text:
      "We sell to healthcare operations teams and need content that can pass internal review while still being useful and search-driven.",
    subreddit: "B2Bmarketing",
    postUrl: "https://www.reddit.com/r/B2Bmarketing/",
    redditScore: 47,
    commentCount: 15,
    relevanceScore: 90,
    relevanceReason:
      "Industry: regulated healthcare; Need: review-safe search-driven content; Buying signal: looking for a specialized content team.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 15 * 3_600_000,
  },
  {
    id: "seo-15",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    searchQuery: "Find founders looking for an SEO or content marketing partner",
    personKey: "reddit:marketplacesaas",
    redditUsername: "marketplacesaas",
    displayName: "marketplacesaas",
    profileUrl: "https://www.reddit.com/user/marketplacesaas",
    title: "SEO/content is now our top growth priority",
    text:
      "We have budget approved and want to move quickly. Looking for a partner that can start with research and publish within the first month.",
    subreddit: "startups",
    postUrl: "https://www.reddit.com/r/startups/",
    redditScore: 44,
    commentCount: 14,
    relevanceScore: 89,
    relevanceReason:
      "Budget: already approved; Timing: wants to start immediately; Buying signal: SEO/content is explicitly the top growth priority.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 17 * 3_600_000,
  },
  {
    id: "seo-16",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    searchQuery: "Find founders looking for an SEO or content marketing partner",
    personKey: "reddit:workflowopsceo",
    redditUsername: "workflowopsceo",
    displayName: "workflowopsceo",
    profileUrl: "https://www.reddit.com/user/workflowopsceo",
    title: "Looking for a small content-led growth team",
    text:
      "We want someone who can work directly with founders and customers to build content around real problems, then distribute it across search and communities.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    redditScore: 41,
    commentCount: 13,
    relevanceScore: 88,
    relevanceReason:
      "Need: customer-led content + distribution; Preference: small hands-on team; Buying signal: actively looking for an external growth partner.",
    matchesOriginalIntent: true,
    status: "new",
    discoveredAt: MOCK_NOW - 19 * 3_600_000,
  },
];

function readString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function readNumber(value: unknown): number | null {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function toMillis(value: unknown): number {
  if (!value) return 0;

  if (typeof value === "number") {
    return value < 10_000_000_000 ? value * 1000 : value;
  }

  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  if (value instanceof Date) return value.getTime();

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

function formatRelativeTime(timestamp: number) {
  if (!timestamp) return "—";

  const difference = Math.max(0, Date.now() - timestamp);
  const minutes = Math.floor(difference / 60_000);
  const hours = Math.floor(difference / 3_600_000);
  const days = Math.floor(difference / 86_400_000);

  if (minutes < 1) return "Now";
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days < 7) return `${days}d ago`;
  return `${Math.floor(days / 7)}w ago`;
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

function getRedditFallbackAvatar(username: string) {
  let hash = 0;

  for (const character of username) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  return `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${hash % 8}.png`;
}

function getOpportunityRelationshipDocumentId(opportunity: Opportunity) {
  const username = opportunity.redditUsername
    .replace(/^u\//i, "")
    .trim()
    .toLowerCase();

  if (!username) return "";

  // Keep the same deterministic ID used by the relationship detail page.
  return encodeURIComponent(`reddit:${username}`);
}

function buildOpportunityRelationshipData(
  opportunity: Opportunity,
  isNewRelationship: boolean,
) {
  const username = opportunity.redditUsername.replace(/^u\//i, "").trim();
  const displayName = opportunity.displayName || username;
  const personKey = `reddit:${username.toLowerCase()}`;

  return {
    personKey,
    platform: "reddit",
    source: "opportunity_feed",
    relationshipOrigin: "opportunity",
    redditUsername: username,
    username,
    personName: displayName,
    displayName,
    profileUrl: opportunity.profileUrl,
    avatarUrl: opportunity.avatarUrl || null,
    authorAvatarUrl: opportunity.avatarUrl || null,
    opportunityIntent: opportunity.intent,
    opportunityMatchScore: opportunity.matchScore,
    opportunityReason: opportunity.reason,
    latestEvidence: opportunity.latestEvidence,
    latestEvidenceUrl: opportunity.latestEvidenceUrl,
    evidenceCount: opportunity.evidenceCount,
    trackedSearchIds: opportunity.searchIds,
    trackedSearchNames: opportunity.searchNames,
    discoveredAtMs: opportunity.discoveredAt || null,
    updatedAt: serverTimestamp(),
    ...(isNewRelationship
      ? {
          stage: "New",
          status: "active",
          lastMessage: "Found in opportunity feed",
          createdAt: serverTimestamp(),
          addedAt: serverTimestamp(),
        }
      : {}),
  };
}

function buildOpportunityWatchlistData(
  opportunity: Opportunity,
  relationshipDocumentId: string,
  isNewWatchlistEntry: boolean,
  originTrackedSearch: TrackedSearch | null,
) {
  const username = opportunity.redditUsername.replace(/^u\//i, "").trim();
  const displayName = opportunity.displayName || username;
  const originTrackedSearchName =
    originTrackedSearch?.name ||
    opportunity.searchNames[0] ||
    "Opportunity feed";
  const originTrackedSearchDocumentId =
    originTrackedSearch?.id || opportunity.searchIds[0] || "";
  const originTrackedSearchId =
    originTrackedSearch?.searchId ||
    originTrackedSearchDocumentId ||
    opportunity.searchIds[0] ||
    "";
  const originTrackedSearchQuery = originTrackedSearch?.query || "";
  const originTrackedSearchUrl = originTrackedSearchId
    ? `/demo-workspace/opportunity-feed/alerts?demoOpportunity=${encodeURIComponent(
        originTrackedSearchId,
      )}`
    : "/demo-workspace/opportunity-feed/alerts";

  return {
    relationshipId: relationshipDocumentId,
    personKey: `reddit:${username.toLowerCase()}`,
    platform: "reddit",
    source: "opportunity_feed",
    addedFrom: "opportunity_feed",
    addedFromListName: originTrackedSearchName,
    addedFromLabel: originTrackedSearchName,
    originTrackedSearchName,
    originTrackedSearchDocumentId,
    originTrackedSearchId,
    originTrackedSearchQuery,
    originTrackedSearchUrl,
    redditUsername: username,
    username,
    personName: displayName,
    displayName,
    profileUrl: opportunity.profileUrl,
    avatarUrl: opportunity.avatarUrl || getRedditFallbackAvatar(username),
    active: true,
    status: "active",
    reason: opportunity.reason,
    evidenceUrl: opportunity.latestEvidenceUrl,
    sourceEvidenceTitle: opportunity.latestEvidence,
    sourceEvidenceUrl: opportunity.latestEvidenceUrl,
    sourceWhyTheyMatch: opportunity.reason,
    sourceIntent: opportunity.intent,
    sourceMatchScore: opportunity.matchScore,
    sourceSubreddit: opportunity.subreddit,
    sourceDiscoveredAtMs: opportunity.discoveredAt || null,
    trackedSearchIds: opportunity.searchIds,
    trackedSearchNames: opportunity.searchNames,
    updatedAt: serverTimestamp(),
    ...(isNewWatchlistEntry
      ? {
          createdAt: serverTimestamp(),
          watchingSince: serverTimestamp(),
          addedToWatchlistAt: serverTimestamp(),
        }
      : {}),
  };
}

function getTrackedSearchName(data: DocumentData, id: string) {
  return (
    readString(data.sidebarLabel) ||
    readString(data.name) ||
    readString(data.title) ||
    readString(data.query) ||
    id
  );
}

function mapTrackedSearchDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): TrackedSearch {
  const data = snapshot.data();

  return {
    id: snapshot.id,
    searchId: readString(data.searchId) || snapshot.id,
    name: getTrackedSearchName(data, snapshot.id),
    query: readString(data.query),
    isActive: data.isActive !== false,
    status: readString(data.status) || "active",
  };
}

function mapResultDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
  trackedSearch: TrackedSearch,
): StoredResult {
  const data = snapshot.data();
  const redditUsername = readString(data.redditUsername).replace(/^u\//i, "");
  const createdUtc = readNumber(data.createdUtc);
  const savedAt = toMillis(data.savedAt) || toMillis(data.updatedAt);
  const discoveredAt = createdUtc ? createdUtc * 1000 : savedAt;
  const profileUrl =
    readString(data.authorProfileUrl) ||
    (redditUsername
      ? `https://www.reddit.com/user/${encodeURIComponent(redditUsername)}`
      : "https://www.reddit.com");

  return {
    id: snapshot.id,
    searchId: readString(data.searchId) || trackedSearch.searchId,
    searchName: trackedSearch.name,
    searchQuery: readString(data.searchQuery) || trackedSearch.query,
    personKey:
      readString(data.personKey) ||
      (redditUsername ? `reddit:${redditUsername.toLowerCase()}` : snapshot.id),
    redditUsername: redditUsername || "Unknown Reddit user",
    displayName:
      readString(data.authorDisplayName) || redditUsername || "Reddit user",
    avatarUrl: normalizeAvatarUrl(readString(data.authorAvatarUrl)) || undefined,
    profileUrl,
    title: readString(data.title),
    text: readString(data.text),
    subreddit: readString(data.subreddit),
    postUrl: readString(data.postUrl) || "https://www.reddit.com",
    redditScore: readNumber(data.redditScore) ?? 0,
    commentCount: readNumber(data.commentCount) ?? 0,
    relevanceScore: readNumber(data.relevanceScore),
    relevanceReason: readString(data.relevanceReason),
    matchesOriginalIntent: data.matchesOriginalIntent === true,
    status: readString(data.status) || "new",
    discoveredAt,
  };
}

function deriveIntent(result: StoredResult): OpportunityIntent {
  const context = `${result.title} ${result.text}`.toLowerCase();

  if (
    /\blooking for\b|\bneed (?:a|an|some|help)\b|\bany recommendations?\b|\bcan anyone recommend\b|\bwhat (?:tool|crm|software|platform)\b|\bready to buy\b|\bpricing\b|\bdemo\b/.test(
      context,
    )
  ) {
    return "High intent";
  }

  if (
    /\bfrustrat(?:ed|ing)\b|\bmanual(?:ly)?\b|\bstruggl(?:e|ing)\b|\bpain(?:ful)?\b|\bhate\b|\bdoesn'?t work\b|\btoo much time\b|\bmiss(?:ed|ing) follow[- ]?ups?\b/.test(
      context,
    )
  ) {
    return "Problem aware";
  }

  if (
    result.matchesOriginalIntent ||
    (result.relevanceScore !== null && result.relevanceScore >= 50)
  ) {
    return "Relevant";
  }

  return "Unscored";
}

function normalizeStatus(value: string): OpportunityStatus {
  const normalized = value.trim().toLowerCase();

  if (normalized === "reviewing" || normalized === "in_review") {
    return "Reviewing";
  }

  if (normalized === "saved" || normalized === "relationship") {
    return "Saved";
  }

  if (normalized === "dismissed" || normalized === "ignored") {
    return "Dismissed";
  }

  return "New";
}

function getEvidenceLabel(result: StoredResult) {
  return result.title || result.text || "Reddit post";
}

function groupResultsByPerson(results: StoredResult[]): Opportunity[] {
  const groups = new Map<string, StoredResult[]>();

  results.forEach((result) => {
    const key = result.personKey || result.id;
    const current = groups.get(key) || [];
    current.push(result);
    groups.set(key, current);
  });

  return Array.from(groups.entries()).map(([personKey, personResults]) => {
    const sorted = [...personResults].sort(
      (first, second) => second.discoveredAt - first.discoveredAt,
    );
    const latest = sorted[0];
    const scored = personResults
      .map((result) => result.relevanceScore)
      .filter((score): score is number => score !== null);
    const matchScore = scored.length ? Math.max(...scored) : null;
    const strongestIntent = personResults
      .map(deriveIntent)
      .sort((first, second) => INTENT_RANK[second] - INTENT_RANK[first])[0];
    const reasonResult = [...personResults].sort((first, second) => {
      const firstHasReason = first.relevanceReason ? 1 : 0;
      const secondHasReason = second.relevanceReason ? 1 : 0;

      if (firstHasReason !== secondHasReason) {
        return secondHasReason - firstHasReason;
      }

      return (second.relevanceScore ?? -1) - (first.relevanceScore ?? -1);
    })[0];
    const searchIds = Array.from(
      new Set(personResults.map((result) => result.searchId).filter(Boolean)),
    );
    const searchNames = Array.from(
      new Set(personResults.map((result) => result.searchName).filter(Boolean)),
    );

    return {
      id: personKey,
      personKey,
      redditUsername: latest.redditUsername,
      displayName: latest.displayName,
      avatarUrl:
        personResults.find((result) => result.avatarUrl)?.avatarUrl || undefined,
      profileUrl: latest.profileUrl,
      matchScore,
      intent: strongestIntent || "Unscored",
      reason:
        reasonResult.relevanceReason ||
        (reasonResult.searchQuery
          ? `Matched the tracked search: ${reasonResult.searchQuery}`
          : "Matched this tracked search."),
      latestEvidence: getEvidenceLabel(latest),
      latestEvidenceUrl: latest.postUrl,
      evidenceCount: personResults.length,
      discoveredAt: Math.max(
        ...personResults.map((result) => result.discoveredAt || 0),
      ),
      source: "Reddit",
      subreddit: latest.subreddit,
      status: normalizeStatus(latest.status),
      searchIds,
      searchNames,
    };
  });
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

function getColumnIcon(column: ColumnKey) {
  switch (column) {
    case "person":
      return <UserRound className="h-[14px] w-[14px]" />;
    case "score":
      return <Zap className="h-[14px] w-[14px]" />;
    case "intent":
      return <Flame className="h-[14px] w-[14px]" />;
    case "reason":
      return <Target className="h-[14px] w-[14px]" />;
    case "evidence":
      return <FileText className="h-[14px] w-[14px]" />;
    case "discovered":
      return <Clock3 className="h-[14px] w-[14px]" />;
    case "source":
      return <MessageCircle className="h-[14px] w-[14px]" />;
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
  icon,
  label,
  isFirst,
  sortDirection,
  onOpenMenu,
  onResize,
  onReset,
  children,
}: {
  column: ColumnKey;
  icon?: React.ReactNode;
  label?: string;
  isFirst: boolean;
  sortDirection?: SortDirection;
  onOpenMenu: (column: ColumnKey, anchor: HTMLButtonElement) => void;
  onResize: (column: ColumnKey, delta: number) => void;
  onReset: (column: ColumnKey) => void;
  children?: React.ReactNode;
}) {
  return (
    <th
      className={[
        "group/header relative h-[40px] border-b border-r border-[#ececef] bg-[#FAFAFA] px-[10px] text-left text-[13px] font-[450] text-[#77797d]",
        isFirst ? "sticky left-0 z-50 shadow-[1px_0_0_#ececef]" : "z-40",
      ].join(" ")}
    >
      <div className="flex min-w-0 items-center gap-[7px]">
        {children ?? (
          <>
            <span className="shrink-0 text-[#8b8d91]">{icon}</span>
            <span className="min-w-0 flex-1 truncate">{label}</span>
          </>
        )}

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

        <button
          type="button"
          data-column-menu-trigger="true"
          aria-label={`Open ${COLUMN_LABELS[column]} column menu`}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onOpenMenu(column, event.currentTarget);
          }}
          className="relative z-[70] ml-auto flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-[6px] text-[#a2a4a7] hover:bg-black/[0.045] hover:text-[#55575b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#80acff]"
        >
          <MoreHorizontal className="pointer-events-none h-[14px] w-[14px]" />
        </button>
      </div>
      <ResizeHandle column={column} onResize={onResize} onReset={onReset} />
    </th>
  );
}

function IntentPill({ intent }: { intent: OpportunityIntent }) {
  return (
    <span
      className={[
        "inline-flex h-6 max-w-full min-w-0 items-center justify-center gap-[4px] truncate rounded-md border-[0.5px] px-[7px] py-[2px] text-[12px] font-[500] leading-5 outline-none",
        INTENT_PILL_STYLES[intent],
      ].join(" ")}
      title={intent}
    >
      <span className="min-w-0 truncate leading-5">{intent}</span>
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
  // Strict 10-point buckets: 100 = 10 green lines, 90-99 = 9,
  // 80-89 = 8, ... 10-19 = 1, and 0-9 = 0.
  // Do NOT round upward: a 95 or 98 match must still show 9 lines.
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

function OpportunityHoverCard({
  card,
  onMouseEnter,
  onMouseLeave,
  onOpenPerson,
  onOpenEvidence,
  onAddRelationship,
  onAddWatchlist,
}: {
  card: NonNullable<OpportunityHoverCardState>;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onOpenPerson: (opportunity: Opportunity) => void;
  onOpenEvidence: (opportunity: Opportunity) => void;
  onAddRelationship: (opportunity: Opportunity) => void;
  onAddWatchlist: (opportunity: Opportunity) => void;
}) {
  const { opportunity } = card;
  const subredditLabel = opportunity.subreddit
    ? `r/${opportunity.subreddit.replace(/^r\//i, "")}`
    : "Reddit";
  const evidenceMeta = [
    subredditLabel,
    opportunity.discoveredAt
      ? formatRelativeTime(opportunity.discoveredAt)
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const interactionLabel =
    opportunity.status === "Saved"
      ? "Saved relationship"
      : opportunity.status === "Reviewing"
        ? "Reviewing this opportunity"
        : "No previous interaction recorded";
  const nextAction = opportunity.latestEvidenceUrl
    ? "Reply to this post"
    : "Review opportunity";

  return (
    <div
      role="dialog"
      aria-label={`${opportunity.redditUsername} opportunity preview`}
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
            username={opportunity.redditUsername}
            avatarUrl={opportunity.avatarUrl}
            size={32}
          />

          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => onOpenPerson(opportunity)}
              className="block w-full truncate text-left text-[14px] font-[600] leading-[18px] text-[#242528] hover:underline"
            >
              u/{opportunity.redditUsername}
            </button>
            <div className="mt-[2px] truncate text-[12px] leading-[16px] text-[#85878b]">
              {opportunity.searchNames.join(", ") || "Tracked opportunity"}
            </div>
          </div>
        </div>

        <div className="border-y border-[#ececef] bg-[#FAFAFA] px-[12px] py-[9px]">
          <div className="flex flex-wrap items-center gap-[8px]">
            <IntentPill intent={opportunity.intent} />
            {opportunity.matchScore !== null ? (
              <MatchScoreIndicator
                score={opportunity.matchScore}
                reason={opportunity.reason}
                showTooltip={false}
              />
            ) : null}
          </div>
          <p className="mt-[8px] line-clamp-3 text-[12px] leading-[18px] text-[#55575b]">
            {opportunity.reason}
          </p>
        </div>

        <div className="px-[12px] py-[10px]">
          <div className="mb-[5px] text-[10.5px] font-[600] uppercase tracking-[0.035em] text-[#9a9ca0]">
            Latest evidence
          </div>
          <button
            type="button"
            onClick={() => onOpenEvidence(opportunity)}
            className="flex min-h-[30px] w-full items-center gap-[7px] text-left text-[13px] font-[500] text-[#266df0] transition-colors hover:text-[#1d5fd8]"
          >
            <ExternalLink
              className="h-[13px] w-[13px] shrink-0 text-[#77797d]"
              strokeWidth={1.8}
            />
            <span className="min-w-0 flex-1 truncate">
              {opportunity.latestEvidence}
            </span>
          </button>
          <div className="mt-[2px] flex items-center gap-[5px] pl-[20px] text-[11px] leading-[16px] text-[#96989c]">
            <span>{evidenceMeta}</span>
            {opportunity.evidenceCount > 1 ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{opportunity.evidenceCount - 1} more evidence</span>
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
            onClick={() => void onAddRelationship(opportunity)}
            className="inline-flex h-[30px] items-center gap-[6px] border border-[#dfe0e3] bg-[#FAFAFA] px-[9px] text-[12px] font-[500] text-[#44464a] hover:bg-[#f6f6f6]"
            style={{ borderRadius: 8 }}
          >
            <UserRound className="h-[14px] w-[14px]" strokeWidth={1.8} />
            Add relationship
          </button>

          <button
            type="button"
            onClick={() => void onAddWatchlist(opportunity)}
            className="inline-flex h-[30px] items-center gap-[6px] border border-[#dfe0e3] bg-[#FAFAFA] px-[9px] text-[12px] font-[500] text-[#44464a] hover:bg-[#f6f6f6]"
            style={{ borderRadius: 8 }}
          >
            <BookmarkPlus className="h-[14px] w-[14px]" strokeWidth={1.8} />
            Add to watchlist
          </button>
        </div>
      </div>
    </div>
  );
}

function OpportunityFeedPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const selectedSearchId =
    searchParams.get("demoOpportunity")?.trim() ||
    searchParams.get("trackedSearchId")?.trim() ||
    "";
  const selectedPersonKey = searchParams.get("person")?.trim() || "";

  const [workspaceContext, setWorkspaceContext] =
    useState<BanticoWorkspaceContext | null>(null);
  const [trackedSearches, setTrackedSearches] = useState<TrackedSearch[]>([]);
  const [storedResults, setStoredResults] = useState<StoredResult[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [intentFilters, setIntentFilters] = useState<OpportunityIntent[]>([]);
  const [searchText, setSearchText] = useState("");
  const [showSearchInput, setShowSearchInput] = useState(false);
  const [openMenu, setOpenMenu] = useState<"view" | "filter" | "export" | null>(
    null,
  );
  const [columnWidths, setColumnWidths] =
    useState<Record<ColumnKey, number>>(DEFAULT_COLUMN_WIDTHS);
  const [columnOrder, setColumnOrder] =
    useState<ColumnKey[]>(DEFAULT_COLUMN_ORDER);
  const [hiddenColumns, setHiddenColumns] = useState<ColumnKey[]>([]);
  const [sortState, setSortState] = useState<ColumnSortState>(null);
  const [columnMenu, setColumnMenu] = useState<ColumnMenuState>(null);
  const [addColumnMenu, setAddColumnMenu] =
    useState<AddColumnMenuState>(null);
  const [hydrated, setHydrated] = useState(false);
  const [hoverCard, setHoverCard] = useState<OpportunityHoverCardState>(null);

  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const footerTrackRef = useRef<HTMLDivElement | null>(null);
  const hoverOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewedFeedKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setColumnWidths(loadColumnWidths());
    setColumnOrder(loadColumnOrder());
    setHiddenColumns(loadHiddenColumns());
    setHydrated(true);

    // Demo Opportunity Feed is fully local mock data.
    // It does not resolve a Bantico workspace and never reads Firestore.
    setWorkspaceContext(null);
    setTrackedSearches(MOCK_TRACKED_SEARCHES);
    setStoredResults([...MOCK_STORED_RESULTS, ...MORE_MOCK_RESULTS]);
    setLoadError(null);
    setIsLoading(false);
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
    if (!workspaceContext) return;

    const workspaceRef = getWorkspaceDocumentRef(
      workspaceContext.organisationId,
      workspaceContext.workspaceId,
    );
    const trackedSearchesReference = collection(
      workspaceRef,
      "trackedSearches",
    );

    return onSnapshot(
      trackedSearchesReference,
      (snapshot) => {
        const nextSearches = snapshot.docs
          .map(mapTrackedSearchDocument)
          .filter((trackedSearch) => {
            const status = trackedSearch.status.toLowerCase();
            return status !== "deleted" && status !== "archived";
          })
          .sort((first, second) => first.name.localeCompare(second.name));

        setTrackedSearches(nextSearches);
      },
      (error) => {
        console.error("Tracked searches could not be loaded", error);
        setLoadError("Tracked searches could not be loaded from Firebase.");
        setIsLoading(false);
      },
    );
  }, [workspaceContext]);

  const trackedSearchKey = useMemo(
    () =>
      trackedSearches
        .map((trackedSearch) => `${trackedSearch.id}:${trackedSearch.searchId}`)
        .join("|"),
    [trackedSearches],
  );

  useEffect(() => {
    if (!workspaceContext) return;

    setLoadError(null);
    setIsLoading(true);

    const visibleSearches = selectedSearchId
      ? trackedSearches.filter(
          (trackedSearch) =>
            trackedSearch.id === selectedSearchId ||
            trackedSearch.searchId === selectedSearchId,
        )
      : trackedSearches;

    if (selectedSearchId && visibleSearches.length === 0) {
      setStoredResults([]);
      setIsLoading(false);
      return;
    }

    if (visibleSearches.length === 0) {
      setStoredResults([]);
      setIsLoading(false);
      return;
    }

    // Results are canonical under:
    // Organisation/{organisationId}/WorkSpace/{workspaceId}/trackedSearches/{trackedSearchId}/results
    //
    // Older backend runs may have used the tracked search's `searchId` field
    // instead of the actual Firestore tracked-search document ID. Listen to both
    // possible nested result paths so new finds are never silently missed while
    // keeping everything scoped to the current Organisation + WorkSpace.
    const buckets = new Map<string, Map<string, StoredResult[]>>();
    const loadedSources = new Set<string>();

    const resultParentIdsBySearch = new Map<string, string[]>();

    visibleSearches.forEach((trackedSearch) => {
      const parentIds = Array.from(
        new Set(
          [trackedSearch.id, trackedSearch.searchId]
            .map((value) => value.trim())
            .filter(Boolean),
        ),
      );

      resultParentIdsBySearch.set(trackedSearch.id, parentIds);
      buckets.set(trackedSearch.id, new Map());
    });

    const expectedSourceCount = Array.from(
      resultParentIdsBySearch.values(),
    ).reduce((total, parentIds) => total + parentIds.length, 0);

    const publish = () => {
      const dedupedResults = new Map<string, StoredResult>();

      buckets.forEach((searchBuckets) => {
        searchBuckets.forEach((results) => {
          results.forEach((result) => {
            // The same backend result can exist under both the Firestore document
            // ID path and the legacy searchId path. De-dupe by person + evidence.
            const dedupeKey = `${result.personKey}|${
              result.postUrl || result.id
            }`;

            const existing = dedupedResults.get(dedupeKey);

            if (
              !existing ||
              result.discoveredAt > existing.discoveredAt ||
              (result.relevanceScore ?? -1) > (existing.relevanceScore ?? -1)
            ) {
              dedupedResults.set(dedupeKey, result);
            }
          });
        });
      });

      setStoredResults(Array.from(dedupedResults.values()));

      if (loadedSources.size === expectedSourceCount) {
        setIsLoading(false);
      }
    };

    const unsubscribers: Array<() => void> = [];

    visibleSearches.forEach((trackedSearch) => {
      const workspaceRef = getWorkspaceDocumentRef(
        workspaceContext.organisationId,
        workspaceContext.workspaceId,
      );

      const parentIds = resultParentIdsBySearch.get(trackedSearch.id) || [];
      const searchBuckets = buckets.get(trackedSearch.id)!;

      parentIds.forEach((resultParentId) => {
        const sourceKey = `${trackedSearch.id}::${resultParentId}`;
        const resultsReference = collection(
          workspaceRef,
          "trackedSearches",
          resultParentId,
          "results",
        );

        const unsubscribe = onSnapshot(
          resultsReference,
          (snapshot) => {
            searchBuckets.set(
              resultParentId,
              snapshot.docs.map((resultDocument) =>
                mapResultDocument(resultDocument, trackedSearch),
              ),
            );

            loadedSources.add(sourceKey);
            publish();
          },
          (error) => {
            console.error(
              `Results could not be loaded for ${trackedSearch.name} (${resultParentId})`,
              error,
            );

            searchBuckets.set(resultParentId, []);
            loadedSources.add(sourceKey);
            setLoadError("Some opportunity results could not be loaded.");
            publish();
          },
        );

        unsubscribers.push(unsubscribe);
      });
    });

    return () => {
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [workspaceContext, selectedSearchId, trackedSearchKey]);

  useEffect(() => {
    return () => {
      if (hoverOpenTimerRef.current) clearTimeout(hoverOpenTimerRef.current);
      if (hoverCloseTimerRef.current) clearTimeout(hoverCloseTimerRef.current);
    };
  }, []);

  const selectedTrackedSearch = useMemo(() => {
    if (!selectedSearchId) return null;

    return (
      trackedSearches.find(
        (trackedSearch) =>
          trackedSearch.id === selectedSearchId ||
          trackedSearch.searchId === selectedSearchId,
      ) || null
    );
  }, [selectedSearchId, trackedSearches]);

  const opportunities = useMemo(() => {
    const visibleResults = selectedSearchId
      ? storedResults.filter(
          (result) => result.searchId === selectedSearchId,
        )
      : storedResults;

    return groupResultsByPerson(visibleResults);
  }, [storedResults, selectedSearchId]);

  useEffect(() => {
    if (isLoading) return;

    const viewKey = selectedTrackedSearch?.searchId || "all";

    if (viewedFeedKeysRef.current.has(viewKey)) return;
    viewedFeedKeysRef.current.add(viewKey);

    trackAppDemoOpportunityFeed("Demo Opportunity Feed Viewed", {
      search_scope: selectedTrackedSearch ? "tracked_search" : "all",
      search_id: selectedTrackedSearch?.searchId || undefined,
      result_count: opportunities.length,
      tracked_search_count: trackedSearches.length,
    });
  }, [
    isLoading,
    opportunities.length,
    selectedTrackedSearch,
    trackedSearches.length,
  ]);

  const rows = useMemo(() => {
    const normalizedSearch = searchText.trim().toLowerCase();

    const filtered = opportunities.filter((opportunity) => {
      if (
        intentFilters.length > 0 &&
        !intentFilters.includes(opportunity.intent)
      ) {
        return false;
      }

      if (!normalizedSearch) return true;

      return [
        opportunity.redditUsername,
        opportunity.displayName,
        opportunity.reason,
        opportunity.latestEvidence,
        opportunity.searchNames.join(" "),
      ]
        .join(" ")
        .toLowerCase()
        .includes(normalizedSearch);
    });

    if (!sortState) {
      return [...filtered].sort((first, second) => {
        const scoreDifference =
          (second.matchScore ?? -1) - (first.matchScore ?? -1);

        if (scoreDifference !== 0) return scoreDifference;

        const intentDifference =
          INTENT_RANK[second.intent] - INTENT_RANK[first.intent];

        if (intentDifference !== 0) return intentDifference;

        return second.discoveredAt - first.discoveredAt;
      });
    }

    const direction = sortState.direction === "asc" ? 1 : -1;

    return [...filtered].sort((first, second) => {
      let comparison = 0;

      switch (sortState.column) {
        case "person":
          comparison = first.redditUsername.localeCompare(
            second.redditUsername,
            undefined,
            { sensitivity: "base", numeric: true },
          );
          break;
        case "score":
          comparison =
            (first.matchScore ?? -1) - (second.matchScore ?? -1);
          break;
        case "intent":
          comparison = INTENT_RANK[first.intent] - INTENT_RANK[second.intent];
          break;
        case "reason":
          comparison = first.reason.localeCompare(second.reason, undefined, {
            sensitivity: "base",
          });
          break;
        case "evidence":
          comparison = first.latestEvidence.localeCompare(
            second.latestEvidence,
            undefined,
            { sensitivity: "base" },
          );
          break;
        case "discovered":
          comparison = first.discoveredAt - second.discoveredAt;
          break;
        case "source": {
          const firstSource = `Reddit ${first.subreddit}`;
          const secondSource = `Reddit ${second.subreddit}`;
          comparison = firstSource.localeCompare(secondSource, undefined, {
            sensitivity: "base",
          });
          break;
        }
      }

      if (comparison === 0) {
        comparison = first.redditUsername.localeCompare(
          second.redditUsername,
          undefined,
          { sensitivity: "base", numeric: true },
        );
      }

      return comparison * direction;
    });
  }, [opportunities, intentFilters, searchText, sortState]);

  const visibleColumnOrder = useMemo<ColumnKey[]>(() => {
    const visibleColumns = columnOrder.filter(
      (column) => !hiddenColumns.includes(column),
    );

    return visibleColumns.length > 0 ? visibleColumns : ["person"];
  }, [columnOrder, hiddenColumns]);

  const pageTitle = selectedTrackedSearch?.name || "Opportunity feed";
  const allVisibleSelected =
    rows.length > 0 && rows.every((opportunity) => selectedIds.has(opportunity.id));
  const someVisibleSelected =
    !allVisibleSelected &&
    rows.some((opportunity) => selectedIds.has(opportunity.id));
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
        rows.forEach((opportunity) => next.delete(opportunity.id));
      } else {
        rows.forEach((opportunity) => next.add(opportunity.id));
      }

      return next;
    });
  }

  function toggleIntentFilter(intent: OpportunityIntent) {
    setIntentFilters((current) =>
      current.includes(intent)
        ? current.filter((item) => item !== intent)
        : [...current, intent],
    );
  }

  function cancelHoverClose() {
    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }

  function scheduleHoverCard(
    opportunity: Opportunity,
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

      setHoverCard({ opportunity, top, left });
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
      setHoverCard(null);
    }, 150);
  }

  function openOpportunityPerson(opportunity: Opportunity) {
    trackAppDemoOpportunityFeed("Demo Opportunity Viewed", {
      intent: opportunity.intent,
      match_score: opportunity.matchScore ?? undefined,
      evidence_count: opportunity.evidenceCount,
      search_count: opportunity.searchIds.length,
      selected_search_id: selectedTrackedSearch?.searchId || undefined,
    });

    const params = new URLSearchParams();

    if (selectedSearchId) {
      params.set("demoOpportunity", selectedSearchId);
    }

    if (workspaceContext) {
      params.set("organisationId", workspaceContext.organisationId);
      params.set("workspaceId", workspaceContext.workspaceId);
    }

    setHoverCard(null);

    const queryString = params.toString();
    const personRoute = `/demo-workspace/opportunity-feed/${encodeURIComponent(
      opportunity.personKey,
    )}`;

    router.push(
      queryString ? `${personRoute}?${queryString}` : personRoute,
    );
  }

  function trackEvidenceOpened(opportunity: Opportunity) {
    trackAppDemoOpportunityFeed("Demo Evidence Opened", {
      evidence_type: "reddit_post",
      intent: opportunity.intent,
      match_score: opportunity.matchScore ?? undefined,
      evidence_count: opportunity.evidenceCount,
      selected_search_id: selectedTrackedSearch?.searchId || undefined,
    });
  }

  function openEvidence(opportunity: Opportunity) {
    trackEvidenceOpened(opportunity);
    window.open(opportunity.latestEvidenceUrl, "_blank", "noopener,noreferrer");
  }

  function getOpportunityActionDetail(opportunity: Opportunity) {
    return {
      personKey: opportunity.personKey,
      redditUsername: opportunity.redditUsername,
      profileUrl: opportunity.profileUrl,
      avatarUrl: opportunity.avatarUrl || null,
      searchIds: opportunity.searchIds,
      reason: opportunity.reason,
      evidenceUrl: opportunity.latestEvidenceUrl,
    };
  }

  async function addRelationship(opportunity: Opportunity) {
    // Demo-only interaction: update the local row state, never Firestore.
    setStoredResults((current) =>
      current.map((result) =>
        result.personKey === opportunity.personKey
          ? { ...result, status: "saved" }
          : result,
      ),
    );

    window.dispatchEvent(
      new CustomEvent("bantico:demo-opportunity-add-relationship", {
        detail: getOpportunityActionDetail(opportunity),
      }),
    );

    trackAppDemoOpportunityFeed("Demo Relationship Added", {
      method: "opportunity_feed",
      intent: opportunity.intent,
      match_score: opportunity.matchScore ?? undefined,
      search_count: opportunity.searchIds.length,
      selected_search_id: selectedTrackedSearch?.searchId || undefined,
    });

    setLoadError(null);
    setHoverCard(null);
  }

  async function addWatchlist(opportunity: Opportunity) {
    // Demo-only interaction. Simulate success locally and never write backend data.
    window.dispatchEvent(
      new CustomEvent("bantico:demo-opportunity-add-watchlist", {
        detail: getOpportunityActionDetail(opportunity),
      }),
    );

    trackAppDemoOpportunityFeed("Demo Watchlist Updated", {
      action: "added",
      method: "opportunity_feed",
      intent: opportunity.intent,
      match_score: opportunity.matchScore ?? undefined,
      search_count: opportunity.searchIds.length,
      selected_search_id: selectedTrackedSearch?.searchId || undefined,
    });

    setLoadError(null);
    setHoverCard(null);
  }

  function goToDiscover(location: string) {
    trackAppDemoOpportunityFeed("Demo Navigation Clicked", {
      destination: "discover",
      location,
      selected_search_id: selectedTrackedSearch?.searchId || undefined,
    });

    router.push("/demo-workspace/discover");
  }

  function renderHeader(column: ColumnKey, isFirst: boolean) {
    return (
      <HeaderCell
        key={column}
        column={column}
        isFirst={isFirst}
        sortDirection={
          sortState?.column === column ? sortState.direction : undefined
        }
        onOpenMenu={openColumnActionsMenu}
        onResize={resizeColumn}
        onReset={resetColumn}
        icon={column === "person" ? undefined : getColumnIcon(column)}
        label={column === "person" ? undefined : COLUMN_LABELS[column]}
      >
        {column === "person" ? (
          <>
            <Checkbox
              checked={allVisibleSelected}
              indeterminate={someVisibleSelected}
              label="Select all opportunities"
              onChange={toggleAllVisible}
            />
            <span className="min-w-0 flex-1 truncate">Person</span>
          </>
        ) : undefined}
      </HeaderCell>
    );
  }

  function renderDataCell(
    opportunity: Opportunity,
    column: ColumnKey,
    rowBackground: string,
    isFirst: boolean,
  ) {
    const selected = selectedIds.has(opportunity.id);
    const stickyClass = isFirst
      ? "sticky left-0 z-20 shadow-[1px_0_0_#ececef]"
      : "";

    if (column === "person") {
      return (
        <td
          key={column}
          className={[
            "h-[36px] border-b border-r border-[#ececef] px-[10px]",
            stickyClass,
            rowBackground,
          ].join(" ")}
        >
          <div className="flex min-w-0 items-center gap-[9px]">
            <Checkbox
              checked={selected}
              label={`Select ${opportunity.redditUsername}`}
              onChange={() => toggleRow(opportunity.id)}
            />
            <button
              type="button"
              onClick={() => openOpportunityPerson(opportunity)}
              className="flex min-w-0 flex-1 items-center gap-[9px] text-left"
              aria-current={
                selectedPersonKey === opportunity.personKey ? "page" : undefined
              }
              onMouseEnter={(event) =>
                scheduleHoverCard(opportunity, event.currentTarget)
              }
              onMouseLeave={scheduleHoverClose}
            >
              <NeutralPersonAvatar
                username={opportunity.redditUsername}
                avatarUrl={opportunity.avatarUrl}
              />
              <span className="min-w-0 flex-1 truncate text-[13px] font-[500] text-[#303236] hover:underline">
                u/{opportunity.redditUsername}
              </span>
            </button>
            <button
              type="button"
              aria-label={`Add ${opportunity.redditUsername} as a relationship`}
              title="Add relationship"
              onClick={() => void addRelationship(opportunity)}
              className="flex h-[22px] w-[22px] shrink-0 items-center justify-center text-[#9da0a5] opacity-0 transition-opacity hover:bg-black/[0.04] group-hover:opacity-100"
              style={{ borderRadius: 6 }}
            >
              <UserRound className="h-[12px] w-[12px]" strokeWidth={1.8} />
            </button>
          </div>
        </td>
      );
    }

    if (column === "score") {
      return (
        <td
          key={column}
          className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${stickyClass} ${rowBackground}`}
        >
          {opportunity.matchScore !== null ? (
            <MatchScoreIndicator
              score={opportunity.matchScore}
              reason={opportunity.reason}
            />
          ) : (
            <span className="text-[13px] text-[#9a9ca0]">—</span>
          )}
        </td>
      );
    }

    if (column === "intent") {
      return (
        <td
          key={column}
          className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${stickyClass} ${rowBackground}`}
        >
          <IntentPill intent={opportunity.intent} />
        </td>
      );
    }

    if (column === "reason") {
      return (
        <td
          key={column}
          className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${stickyClass} ${rowBackground}`}
        >
          <span
            className="block truncate text-[13px] text-[#303236]"
            title={opportunity.reason}
          >
            {opportunity.reason}
          </span>
        </td>
      );
    }

    if (column === "evidence") {
      return (
        <td
          key={column}
          className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${stickyClass} ${rowBackground}`}
        >
          <a
            href={opportunity.latestEvidenceUrl}
            target="_blank"
            rel="noreferrer"
            onClick={() => trackEvidenceOpened(opportunity)}
            className="flex min-w-0 items-center gap-[7px] text-[13px] text-[#303236] hover:underline"
            title={opportunity.latestEvidence}
          >
            <span className="min-w-0 flex-1 truncate">
              {opportunity.latestEvidence}
            </span>
            {opportunity.evidenceCount > 1 ? (
              <span className="shrink-0 text-[11px] text-[#8a8c90]">
                +{opportunity.evidenceCount - 1}
              </span>
            ) : null}
          </a>
        </td>
      );
    }

    if (column === "discovered") {
      return (
        <td
          key={column}
          className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${stickyClass} ${rowBackground}`}
        >
          <span className="text-[13px] text-[#303236]">
            {formatRelativeTime(opportunity.discoveredAt)}
          </span>
        </td>
      );
    }

    return (
      <td
        key={column}
        className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${stickyClass} ${rowBackground}`}
      >
        <div className="flex min-w-0 items-center gap-[7px] text-[13px] text-[#303236]">
          <MessageCircle
            className="h-[13px] w-[13px] shrink-0 text-[#77797d]"
            strokeWidth={1.8}
          />
          <span className="truncate">
            Reddit{opportunity.subreddit ? ` · r/${opportunity.subreddit}` : ""}
          </span>
        </div>
      </td>
    );
  }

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
            <Target className="h-[15px] w-[15px] shrink-0 text-[#55575b]" strokeWidth={1.8} />
            <h1 className="truncate text-[14px] font-[500] text-[#26272a]">
              {pageTitle}
            </h1>
          </div>

          <button
            type="button"
            className="inline-flex h-[30px] max-w-[260px] items-center gap-[6px] border border-[#dedfe2] bg-[#f1f1f1] px-[9px] text-[13px] font-[500] text-[#303236] shadow-[0_1px_2px_rgba(16,17,18,0.03)] hover:bg-[#ececec]"
            style={{ borderRadius: 7 }}
          >
            <Rows3 className="h-[14px] w-[14px] shrink-0" strokeWidth={1.8} />
            <span className="truncate">
              {selectedTrackedSearch ? selectedTrackedSearch.name : "All opportunities"}
            </span>
          </button>

          <button
            type="button"
            aria-label="Open Discover"
            onClick={() => goToDiscover("header_plus")}
            className="flex h-[28px] w-[28px] shrink-0 items-center justify-center text-[#77797d] hover:bg-black/[0.04]"
            style={{ borderRadius: 7 }}
          >
            <Plus className="h-[15px] w-[15px]" strokeWidth={1.8} />
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-[8px]">
          <div className="relative" onClick={(event) => event.stopPropagation()}>
            <button
              type="button"
              onClick={() =>
                setOpenMenu((current) =>
                  current === "export" ? null : "export",
                )
              }
              className="inline-flex h-[30px] items-center gap-[6px] bg-transparent px-[9px] text-[13px] font-[500] text-[#303236] hover:bg-black/[0.04]"
              style={{ borderRadius: 7 }}
            >
              <Download className="h-[14px] w-[14px]" strokeWidth={1.8} />
              Export
              <ChevronDown className="h-[13px] w-[13px] text-[#7b7d81]" />
            </button>

            {openMenu === "export" ? (
              <div
                className="absolute right-0 top-[35px] z-50 w-[190px] border border-black/[0.08] bg-[#FAFAFA] p-[5px] shadow-[0_12px_34px_rgba(28,40,64,0.16)]"
                style={{ borderRadius: 10 }}
              >
                {["Export current view", "Copy opportunity links"].map(
                  (label) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => setOpenMenu(null)}
                      className="flex h-[34px] w-full items-center px-[8px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04]"
                      style={{ borderRadius: 7 }}
                    >
                      {label}
                    </button>
                  ),
                )}
              </div>
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => goToDiscover("header_cta")}
            className="inline-flex h-[30px] items-center gap-[6px] border border-[#dedfe2] bg-[#FAFAFA] px-[10px] text-[13px] font-[500] text-[#26272a] shadow-[0_1px_2px_rgba(16,17,18,0.05)] hover:bg-[#f5f5f5]"
            style={{ borderRadius: 7 }}
          >
            <Plus className="h-[14px] w-[14px]" strokeWidth={1.8} />
            Discover opportunities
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
                "inline-flex h-[30px] items-center gap-[6px] border px-[9px] text-[13px] font-[500] shadow-[0_1px_2px_rgba(16,17,18,0.03)]",
                intentFilters.length > 0 || openMenu === "filter"
                  ? "border-[#b9cdf8] bg-[#f5f8ff] text-[#215bc4]"
                  : "border-[#dedfe2] bg-[#FAFAFA] text-[#303236] hover:bg-[#f5f5f5]",
              ].join(" ")}
              style={{ borderRadius: 7 }}
            >
              <Filter className="h-[14px] w-[14px]" strokeWidth={1.8} />
              Filter
            </button>

            {openMenu === "filter" ? (
              <div
                className="absolute left-0 top-[35px] z-50 w-[220px] border border-black/[0.08] bg-[#FAFAFA] p-[6px] shadow-[0_12px_34px_rgba(28,40,64,0.16)]"
                style={{ borderRadius: 10 }}
              >
                <div className="flex items-center justify-between px-[7px] py-[5px]">
                  <span className="text-[12px] font-[550] text-[#8a8c90]">
                    Intent
                  </span>
                  {intentFilters.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setIntentFilters([])}
                      className="text-[12px] font-[500] text-[#266df0]"
                    >
                      Clear
                    </button>
                  ) : null}
                </div>

                {INTENTS.map((intent) => (
                  <button
                    key={intent}
                    type="button"
                    onClick={() => toggleIntentFilter(intent)}
                    className="flex h-[34px] w-full items-center gap-[8px] px-[7px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04]"
                    style={{ borderRadius: 7 }}
                  >
                    <span
                      className={[
                        "flex h-[16px] w-[16px] items-center justify-center border",
                        intentFilters.includes(intent)
                          ? "border-[#8677ff] bg-[#8677ff] text-white"
                          : "border-[#d9dade] bg-[#FAFAFA] text-transparent",
                      ].join(" ")}
                      style={{ borderRadius: 5 }}
                    >
                      <Check className="h-[10px] w-[10px]" strokeWidth={2.5} />
                    </span>
                    {intent}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {showSearchInput ? (
            <div className="flex h-[30px] w-[260px] items-center gap-[7px] border border-[#80acff] bg-[#FAFAFA] px-[8px] ring-2 ring-[#266df01a]" style={{ borderRadius: 7 }}>
              <Search className="h-[14px] w-[14px] shrink-0 text-[#77797d]" strokeWidth={1.8} />
              <input
                autoFocus
                value={searchText}
                onChange={(event) => setSearchText(event.target.value)}
                placeholder="Search opportunities"
                className="min-w-0 flex-1 bg-transparent text-[13px] text-[#303236] outline-none placeholder:text-[#a2a4a7]"
              />
              <button
                type="button"
                onClick={() => {
                  setSearchText("");
                  setShowSearchInput(false);
                }}
                className="text-[#8a8c90]"
              >
                <X className="h-[13px] w-[13px]" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              aria-label="Search opportunities"
              onClick={() => setShowSearchInput(true)}
              className="flex h-[30px] w-[30px] items-center justify-center border border-[#dedfe2] bg-[#FAFAFA] text-[#303236] shadow-[0_1px_2px_rgba(16,17,18,0.03)] hover:bg-[#f5f5f5]"
              style={{ borderRadius: 7 }}
            >
              <Search className="h-[14px] w-[14px]" strokeWidth={1.8} />
            </button>
          )}
        </div>

        <div className="relative" onClick={(event) => event.stopPropagation()}>
          <button
            type="button"
            onClick={() =>
              setOpenMenu((current) => (current === "view" ? null : "view"))
            }
            className="inline-flex h-[30px] items-center gap-[6px] border border-[#dedfe2] bg-[#FAFAFA] px-[9px] text-[13px] font-[500] text-[#303236] shadow-[0_1px_2px_rgba(16,17,18,0.03)] hover:bg-[#f5f5f5]"
            style={{ borderRadius: 7 }}
          >
            <Rows3 className="h-[14px] w-[14px]" strokeWidth={1.8} />
            Display
          </button>

          {openMenu === "view" ? (
            <div
              className="absolute right-0 top-[35px] z-50 w-[230px] border border-black/[0.08] bg-[#FAFAFA] p-[6px] shadow-[0_12px_34px_rgba(28,40,64,0.16)]"
              style={{ borderRadius: 10 }}
            >
              <div className="px-[7px] py-[6px] text-[12px] font-[550] text-[#8a8c90]">
                Table settings
              </div>
              <button
                type="button"
                onClick={() => setColumnWidths(DEFAULT_COLUMN_WIDTHS)}
                className="flex h-[34px] w-full items-center px-[7px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04]"
                style={{ borderRadius: 7 }}
              >
                Reset column widths
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {loadError ? (
        <div className="border-b border-red-200 bg-red-50 px-[12px] py-[8px] text-[12px] text-red-700">
          {loadError}
        </div>
      ) : null}

      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-[#FAFAFA]">
        <div
          ref={tableScrollRef}
          onScroll={() => {
            syncStickyFooter();
            setHoverCard(null);
          }}
          className="h-full w-full overflow-auto bg-[#FAFAFA]"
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
              {isLoading ? (
                <tr>
                  <td
                    colSpan={visibleColumnOrder.length + 1}
                    className="h-[96px] border-b border-[#ececef] px-[16px] text-[13px] text-[#77797d]"
                  >
                    Loading opportunities from Firebase…
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={visibleColumnOrder.length + 1}
                    className="h-[140px] border-b border-[#ececef] px-[16px] text-center text-[13px] text-[#8a8c90]"
                  >
                    {selectedTrackedSearch
                      ? "No saved opportunity results exist for this tracked search yet."
                      : "Track a search in Discover to create your first opportunity feed."}
                  </td>
                </tr>
              ) : (
                rows.map((opportunity) => {
                  const selected = selectedIds.has(opportunity.id);
                  const rowBackground = selected
                    ? "bg-[#f3f1ff]"
                    : "bg-[#FAFAFA]";

                  return (
                    <tr
                      key={opportunity.id}
                      className={[
                        "group",
                        selected ? "bg-[#f3f1ff]" : "hover:bg-[#FAFAFA]",
                      ].join(" ")}
                    >
                      {visibleColumnOrder.map((column, index) =>
                        renderDataCell(
                          opportunity,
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
                })
              )}
            </tbody>
          </table>
        </div>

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
                {index === 0 ? `${rows.length} count` : "+ Add calculation"}
              </div>
            ))}

            <div className="h-[36px] bg-[#FAFAFA]" />
          </div>

          <div
            className="absolute left-0 top-0 z-10 flex h-[36px] items-center justify-end border-r border-[#ececef] bg-[#FAFAFA] px-[10px] text-right text-[13px] font-[500] text-[#4e5054]"
            style={{ width: columnWidths.person }}
          >
            {rows.length} count
          </div>
        </div>
      </div>

      {selectedIds.size > 0 ? (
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
          {["Add relationships", "Add to watchlist", "Dismiss"].map((label) => (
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
                  All Opportunity columns are visible.
                </div>
              )}
            </div>,
            document.body,
          )
        : null}

      {hoverCard && typeof document !== "undefined"
        ? createPortal(
            <OpportunityHoverCard
              card={hoverCard}
              onMouseEnter={cancelHoverClose}
              onMouseLeave={scheduleHoverClose}
              onOpenPerson={openOpportunityPerson}
              onOpenEvidence={openEvidence}
              onAddRelationship={addRelationship}
              onAddWatchlist={addWatchlist}
            />,
            document.body,
          )
        : null}
    </main>
  );
}

export default function OpportunityFeedPage() {
  return (
    <Suspense fallback={null}>
      <OpportunityFeedPageContent />
    </Suspense>
  );
}
