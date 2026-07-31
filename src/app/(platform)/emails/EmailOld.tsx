// leads/companies/lists/[listId]/page.tsx

"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { motion } from "framer-motion";
import { createPortal } from "react-dom";
import {
  ArrowRight,
  BadgeCheck,
  Check,
  ChevronsUpDown,
  Clock3,
  CreditCard,
  DollarSign,
  Eye,
  ListFilter,
  MessageCircle,
  MousePointerClick,
  Search,
  Sparkles,
  UsersRound,
  View,
} from "lucide-react";
import { onAuthStateChanged } from "firebase/auth";
import {
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type CollectionReference,
  type DocumentData,
  type QuerySnapshot,
  type Unsubscribe,
} from "firebase/firestore";

import { auth, db } from "@/lib/firebaseClient";
import { useBanticoScope } from "@/app/(platform)/BanticoScopeProvider";

type MentionType = "campaign" | "lead";
type MentionFilter =
  | "all"
  | "not_visited"
  | "clicked"
  | "visited"
  | "pricing"
  | "signed_up";
type SortMode = "recent" | "impact";
type LeadSortField = "record" | "business" | "employees" | "keyPerson" | "position" | "fit" | "lastContacted";
type LeadSortDirection = "asc" | "desc";
type LeadFilterKey =
  | "industry"
  | "lastInteraction"
  | "createdAt"
  | "revenue"
  | "headcount"
  | "fundingStage"
  | "lastFunding"
  | "totalFunding"
  | "foundedYear"
  | "companyLocation"
  | "companyType"
  | "techStack"
  | "hiringSignal"
  | "seniority"
  | "department"
  | "roleType"
  | "emailStatus"
  | "owner"
  | "opportunityCount"
  | "source"
  | "status"
  | "contact"
  | "fit"
  | "sequence"
  | "signals";

type ActiveLeadFilter = {
  key: LeadFilterKey;
  label: string;
  operatorLabel: string;
  value: string;
  valueLabel: string;
};

type LeadFilterDefinition = {
  key: LeadFilterKey;
  label: string;
  group: string;
  icon: React.ReactNode;
};

type LeadFilterOption = {
  value: string;
  label: string;
  operatorLabel?: string;
};
type AccessScope = "all_projects" | "specific_projects" | string;

type SourceFilter =
  | "all"
  | "google_maps"
  | "linkedin"
  | "hunter"
  | "crunchbase"
  | "glassdoor"
  | "scraperapi"
  | "bantico"
  | "csv"
  | "manual"
  | "clay"
  | "apollo"
  | "lusha"
  | "hubspot"
  | "reddit"
  | "email"
  | "website";

type MentionStatus =
  | "Not visited"
  | "Clicked"
  | "Visited"
  | "Pricing"
  | "Started"
  | "Signed up"
  | "Paid";

type FollowUpStatus = "reached_out" | "replied" | "in_conversation" | "became_client";

type LeadComputedStatus =
  | "New"
  | "Needs contact"
  | "Ready to contact"
  | "AI draft ready"
  | "Scheduled"
  | "AI reaching out"
  | "Paused"
  | "Replied"
  | "Interested"
  | "Booked"
  | "Became client"
  | "Not fit";

type TargetEventDoc = {
  id: string;
  data: DocumentData;
  status: MentionStatus | null;
  timestampMs: number;
};

type MentionRow = {
  id: string;
  title: string;
  description: string;
  leadName?: string;
  campaignName?: string;
  source: string;
  sourceKey: SourceFilter | string;
  type: MentionType;
  status: MentionStatus;
  timeAgo: string;
  timestampMs: number;
  lastSeenMs: number;
  sortHours: number;
  impact: number;
  logoDomain: string;
  href?: string;
  avatarSeed?: string;
  avatarKey?: string;
  companyName?: string;
  companyDomain?: string;
  companyEmployees?: string;
  position?: string;
  category?: string;
  location?: string;
  website?: string;
  email?: string;
  phone?: string;
  linkedinUrl?: string;
  fitScore?: string;
  nextStep?: string;
  contactType?: string;
  revenue?: string;
  paymentStatus?: string;
  revenueEstimate?: string;
  fundingStage?: string;
  lastFunding?: string;
  totalFunding?: string;
  foundedYear?: string;
  companyLocation?: string;
  companyType?: string;
  techStack?: string;
  hiringSignal?: string;
  seniority?: string;
  department?: string;
  roleType?: string;
  emailStatus?: string;
  provider?: string;
};

type LeadMeta = {
  status?: FollowUpStatus;
  leadName: string;
  companyName: string;
  companyEmployees: string;
  position: string;
  category: string;
  location: string;
  website: string;
  email: string;
  phone: string;
  linkedinUrl: string;
  fitScore: string;
  source: string;
  sourceKey: string;
  logoDomain: string;
  lastTouch: string;
  dateContacted: string;
  contactType: string;
  revenue: string;
  paymentStatus: string;
  revenueEstimate: string;
  fundingStage: string;
  lastFunding: string;
  totalFunding: string;
  foundedYear: string;
  companyLocation: string;
  companyType: string;
  techStack: string;
  hiringSignal: string;
  seniority: string;
  department: string;
  roleType: string;
  emailStatus: string;
  provider: string;
  sequenceStatus: string;
  outreachStatus: string;
  aiStatus: string;
  deleted: boolean;
};

type LeadSelectedCell = {
  rowId: string;
  columnKey: string;
} | null;

type LeadRecordType = "all" | "company" | "person";

type LeadsClientProps = {
  initialRecordType?: LeadRecordType;
  initialListId?: string;
};

type FilterOption<T extends string> = {
  value: T;
  label: string;
};

const HOUR_MS = 60 * 60 * 1000;
const INITIAL_VISIBLE_ROWS = 20;
const LOAD_MORE_ROWS = 20;
const MAX_ROWS_IN_MEMORY = 5000;
const LEAD_SELECTION_COLUMN_WIDTH = 56;
const LEAD_BUSINESS_COLUMN_WIDTH = 260;
const LEAD_KEY_PERSON_COLUMN_WIDTH = 170;
const LEAD_EMPLOYEES_COLUMN_WIDTH = 130;
const LEAD_POSITION_COLUMN_WIDTH = 170;
const LEAD_ADD_COLUMN_WIDTH = 160;
const LEAD_COLUMN_MIN_WIDTH = 90;
const LEAD_COLUMN_MAX_WIDTH = 640;
const BRANDFETCH_KEY = "1idHhyM4UatCQKFblcg";

const CATEGORY_TAG_COLORS = [
  { bg: "#CFE1FF", text: "#274D80" },
  { bg: "#EADFA3", text: "#64591F" },
  { bg: "#B9DFAE", text: "#2E6133" },
  { bg: "#D9C3EF", text: "#56356F" },
  { bg: "#E9BED2", text: "#713B55" },
  { bg: "#D7E9A8", text: "#4E6027" },
  { bg: "#C9E9DD", text: "#2F6157" },
  { bg: "#F0C9A8", text: "#754628" },
] as const;

const EMPLOYEE_RANGE_COLORS = [
  { match: /100k\+|100,?000\+|50001|10001|max/i, bg: "#D9C3EF", text: "#56356F" },
  { match: /50,?001|100,?000|50001|100000|50k|100k/i, bg: "#CFE1FF", text: "#274D80" },
  { match: /10,?001|50,?000|10001|50000|10k|50k/i, bg: "#BDE5F4", text: "#28566A" },
  { match: /5,?001|10,?000|5001|10000|5k|10k/i, bg: "#B9DFAE", text: "#2E6133" },
  { match: /1,?001|5,?000|1001|5000|1k|5k/i, bg: "#EADFA3", text: "#64591F" },
  { match: /501|1,?000|1000/i, bg: "#E8D7B7", text: "#6C5730" },
  { match: /251|500/i, bg: "#C9E9DD", text: "#2F6157" },
  { match: /51|100|200|250/i, bg: "#E9BED2", text: "#713B55" },
  { match: /11|50/i, bg: "#F0C9A8", text: "#754628" },
  { match: /1|10/i, bg: "#ECECF1", text: "#4E5563" },
] as const;

const DEFAULT_HIDDEN_LEAD_COLUMN_KEYS = [
  "phone",
  "campaignName",

  "revenue",
  "fundingStage",
  "totalFunding",
  "foundedYear",
  "companyType",
  "techStack",
  "hiringSignal",

  "seniority",
  "department",
  "roleType",
  "emailStatus",

  "provider",
] as const;

const TARGET_EVENT_COLLECTION_NAMES = ["events", "Events"] as const;

const stableTimestampFallbacks = new Map<string, number>();

const FOLLOW_UP_STATUS_LABELS: Record<FollowUpStatus, string> = {
  reached_out: "Reached out",
  replied: "Replied",
  in_conversation: "In conversation",
  became_client: "Became client",
};

const STATUS_RANK: Record<MentionStatus, number> = {
  "Not visited": 0,
  Clicked: 2,
  Visited: 3,
  Pricing: 4,
  Started: 5,
  "Signed up": 6,
  Paid: 7,
};

const SOURCE_FILTER_OPTIONS: FilterOption<SourceFilter>[] = [
  { value: "all", label: "All leads" },
  { value: "hunter", label: "Hunter leads" },
  { value: "crunchbase", label: "Crunchbase" },
  { value: "linkedin", label: "LinkedIn leads" },
  { value: "google_maps", label: "Google Maps leads" },
  { value: "glassdoor", label: "Glassdoor" },
  { value: "scraperapi", label: "ScraperAPI" },
  { value: "bantico", label: "Bantico signals" },
  { value: "csv", label: "CSV leads" },
  { value: "manual", label: "Manual leads" },
  { value: "clay", label: "Clay" },
  { value: "apollo", label: "Apollo" },
  { value: "lusha", label: "Lusha" },
  { value: "hubspot", label: "HubSpot" },
  { value: "reddit", label: "Reddit" },
  { value: "email", label: "Email" },
  { value: "website", label: "Website" },
];

const LEAD_FILTER_DEFINITIONS: LeadFilterDefinition[] = [
  { key: "industry", label: "Industry", group: "Company enrichment", icon: <BadgeCheck size={14} strokeWidth={1.9} /> },
  { key: "revenue", label: "Revenue estimate", group: "Company enrichment", icon: <DollarSign size={14} strokeWidth={1.9} /> },
  { key: "headcount", label: "Headcount", group: "Company enrichment", icon: <UsersRound size={14} strokeWidth={1.9} /> },
  { key: "fundingStage", label: "Funding stage", group: "Company enrichment", icon: <DollarSign size={14} strokeWidth={1.9} /> },
  { key: "lastFunding", label: "Last funding", group: "Company enrichment", icon: <DollarSign size={14} strokeWidth={1.9} /> },
  { key: "totalFunding", label: "Total funding", group: "Company enrichment", icon: <DollarSign size={14} strokeWidth={1.9} /> },
  { key: "foundedYear", label: "Founded year", group: "Company enrichment", icon: <Clock3 size={14} strokeWidth={1.9} /> },
  { key: "companyLocation", label: "Company location", group: "Company enrichment", icon: <MousePointerClick size={14} strokeWidth={1.9} /> },
  { key: "companyType", label: "Company type", group: "Company enrichment", icon: <BadgeCheck size={14} strokeWidth={1.9} /> },
  { key: "techStack", label: "Tech stack", group: "Company enrichment", icon: <Sparkles size={14} strokeWidth={1.9} /> },
  { key: "hiringSignal", label: "Hiring signal", group: "Company enrichment", icon: <UsersRound size={14} strokeWidth={1.9} /> },
  { key: "seniority", label: "Seniority", group: "Person enrichment", icon: <UsersRound size={14} strokeWidth={1.9} /> },
  { key: "department", label: "Department", group: "Person enrichment", icon: <UsersRound size={14} strokeWidth={1.9} /> },
  { key: "roleType", label: "Role type", group: "Person enrichment", icon: <BadgeCheck size={14} strokeWidth={1.9} /> },
  { key: "emailStatus", label: "Email status", group: "Person enrichment", icon: <MessageCircle size={14} strokeWidth={1.9} /> },
  { key: "contact", label: "Contact data", group: "Person enrichment", icon: <MessageCircle size={14} strokeWidth={1.9} /> },
  { key: "lastInteraction", label: "Last interaction", group: "Bantico signals", icon: <Clock3 size={14} strokeWidth={1.9} /> },
  { key: "createdAt", label: "Created at", group: "Bantico signals", icon: <Clock3 size={14} strokeWidth={1.9} /> },
  { key: "status", label: "Status", group: "Bantico signals", icon: <BadgeCheck size={14} strokeWidth={1.9} /> },
  { key: "fit", label: "Fit score", group: "Bantico signals", icon: <Sparkles size={14} strokeWidth={1.9} /> },
  { key: "sequence", label: "Sequence", group: "Bantico signals", icon: <Sparkles size={14} strokeWidth={1.9} /> },
  { key: "signals", label: "Website signals", group: "Bantico signals", icon: <Eye size={14} strokeWidth={1.9} /> },
  { key: "owner", label: "Owner", group: "Workflow", icon: <UsersRound size={14} strokeWidth={1.9} /> },
  { key: "opportunityCount", label: "Opportunity count", group: "Workflow", icon: <BadgeCheck size={14} strokeWidth={1.9} /> },
  { key: "source", label: "Source", group: "Source filters", icon: <MousePointerClick size={14} strokeWidth={1.9} /> },
];

const LEAD_FILTER_OPTIONS: Record<LeadFilterKey, LeadFilterOption[]> = {
  industry: [
    { value: "sales tech", label: "Sales tech" },
    { value: "data", label: "Data" },
    { value: "outreach", label: "Outreach" },
    { value: "crm", label: "CRM" },
    { value: "saas", label: "SaaS" },
    { value: "e-commerce", label: "E-commerce" },
    { value: "marketing", label: "Marketing" },
    { value: "productivity", label: "Productivity" },
    { value: "fintech", label: "Fintech" },
    { value: "healthcare", label: "Healthcare" },
    { value: "ai", label: "AI" },
    { value: "trades", label: "Trades" },
    { value: "home services", label: "Home services" },
  ],
  lastInteraction: [
    { value: "1", label: "1 day ago", operatorLabel: "after" },
    { value: "3", label: "3 days ago", operatorLabel: "after" },
    { value: "7", label: "1 week ago", operatorLabel: "after" },
    { value: "30", label: "1 month ago", operatorLabel: "after" },
    { value: "90", label: "3 months ago", operatorLabel: "after" },
    { value: "180", label: "6 months ago", operatorLabel: "after" },
    { value: "365", label: "1 year ago", operatorLabel: "after" },
  ],
  createdAt: [
    { value: "1", label: "1 day ago", operatorLabel: "after" },
    { value: "3", label: "3 days ago", operatorLabel: "after" },
    { value: "7", label: "1 week ago", operatorLabel: "after" },
    { value: "30", label: "1 month ago", operatorLabel: "after" },
    { value: "90", label: "3 months ago", operatorLabel: "after" },
    { value: "365", label: "1 year ago", operatorLabel: "after" },
  ],
  revenue: [
    { value: "less_than_1m", label: "Less than $1M" },
    { value: "1m_10m", label: "$1M to $10M" },
    { value: "10m_50m", label: "$10M to $50M" },
    { value: "50m_100m", label: "$50M to $100M" },
    { value: "100m_500m", label: "$100M to $500M" },
    { value: "500m_plus", label: "$500M+" },
    { value: "missing", label: "Missing" },
  ],
  headcount: [
    { value: "1-10", label: "1-10" },
    { value: "11-50", label: "11-50" },
    { value: "51-200", label: "51-200" },
    { value: "201-500", label: "201-500" },
    { value: "501-1000", label: "501-1,000" },
    { value: "1001-5000", label: "1,001-5,000" },
    { value: "5001-10000", label: "5,001-10,000" },
    { value: "10000+", label: "10,000+" },
    { value: "missing", label: "Missing" },
  ],
  fundingStage: [
    { value: "pre-seed", label: "Pre-Seed" },
    { value: "seed", label: "Seed" },
    { value: "series a", label: "Series A" },
    { value: "series b", label: "Series B" },
    { value: "series c", label: "Series C" },
    { value: "series d", label: "Series D" },
    { value: "series e", label: "Series E+" },
    { value: "private equity", label: "Private equity" },
    { value: "ipo", label: "IPO/Public" },
    { value: "bootstrapped", label: "Bootstrapped" },
    { value: "missing", label: "Missing" },
  ],
  lastFunding: [
    { value: "pre-seed", label: "Pre-Seed" },
    { value: "seed", label: "Seed" },
    { value: "series a", label: "Series A" },
    { value: "series b", label: "Series B" },
    { value: "series c", label: "Series C" },
    { value: "series d", label: "Series D" },
    { value: "series e", label: "Series E+" },
    { value: "corporate round", label: "Corporate Round" },
    { value: "undisclosed", label: "Undisclosed" },
    { value: "missing", label: "Missing" },
  ],
  totalFunding: [
    { value: "less_than_1m", label: "Less than $1M" },
    { value: "1m_10m", label: "$1M to $10M" },
    { value: "10m_50m", label: "$10M to $50M" },
    { value: "50m_100m", label: "$50M to $100M" },
    { value: "100m_500m", label: "$100M to $500M" },
    { value: "500m_plus", label: "$500M+" },
    { value: "missing", label: "Missing" },
  ],
  foundedYear: [
    { value: "2024", label: "2024 or newer", operatorLabel: "after" },
    { value: "2020", label: "2020 or newer", operatorLabel: "after" },
    { value: "2015", label: "2015 or newer", operatorLabel: "after" },
    { value: "2010", label: "2010 or newer", operatorLabel: "after" },
    { value: "2000", label: "2000 or newer", operatorLabel: "after" },
    { value: "missing", label: "Missing" },
  ],
  companyLocation: [
    { value: "united states", label: "United States" },
    { value: "san francisco", label: "San Francisco" },
    { value: "new york", label: "New York" },
    { value: "london", label: "London" },
    { value: "germany", label: "Germany" },
    { value: "remote", label: "Remote" },
    { value: "missing", label: "Missing" },
  ],
  companyType: [
    { value: "private", label: "Private" },
    { value: "public", label: "Public" },
    { value: "startup", label: "Startup" },
    { value: "enterprise", label: "Enterprise" },
    { value: "agency", label: "Agency" },
    { value: "local business", label: "Local business" },
    { value: "missing", label: "Missing" },
  ],
  techStack: [
    { value: "stripe", label: "Stripe" },
    { value: "hubspot", label: "HubSpot" },
    { value: "salesforce", label: "Salesforce" },
    { value: "shopify", label: "Shopify" },
    { value: "segment", label: "Segment" },
    { value: "firebase", label: "Firebase" },
    { value: "react", label: "React" },
    { value: "next.js", label: "Next.js" },
    { value: "missing", label: "Missing" },
  ],
  hiringSignal: [
    { value: "hiring", label: "Hiring" },
    { value: "sales", label: "Hiring sales" },
    { value: "marketing", label: "Hiring marketing" },
    { value: "engineering", label: "Hiring engineering" },
    { value: "not hiring", label: "Not hiring" },
    { value: "missing", label: "Missing" },
  ],
  seniority: [
    { value: "founder", label: "Founder" },
    { value: "c-level", label: "C-level" },
    { value: "vp", label: "VP" },
    { value: "head", label: "Head" },
    { value: "director", label: "Director" },
    { value: "manager", label: "Manager" },
    { value: "individual contributor", label: "Individual contributor" },
    { value: "missing", label: "Missing" },
  ],
  department: [
    { value: "sales", label: "Sales" },
    { value: "marketing", label: "Marketing" },
    { value: "growth", label: "Growth" },
    { value: "revops", label: "RevOps" },
    { value: "product", label: "Product" },
    { value: "engineering", label: "Engineering" },
    { value: "finance", label: "Finance" },
    { value: "people", label: "People" },
    { value: "operations", label: "Operations" },
    { value: "missing", label: "Missing" },
  ],
  roleType: [
    { value: "decision maker", label: "Decision maker" },
    { value: "economic buyer", label: "Economic buyer" },
    { value: "technical buyer", label: "Technical buyer" },
    { value: "champion", label: "Champion" },
    { value: "user", label: "End user" },
    { value: "influencer", label: "Influencer" },
    { value: "missing", label: "Missing" },
  ],
  emailStatus: [
    { value: "valid", label: "Valid" },
    { value: "found", label: "Found" },
    { value: "accept_all", label: "Accept all" },
    { value: "risky", label: "Risky" },
    { value: "invalid", label: "Invalid" },
    { value: "missing", label: "Missing" },
  ],
  owner: [
    { value: "me", label: "Me" },
    { value: "unassigned", label: "Unassigned" },
    { value: "ai_assigned", label: "AI assigned" },
  ],
  opportunityCount: [
    { value: "0", label: "0" },
    { value: "1", label: "1+" },
    { value: "3", label: "3+" },
    { value: "5", label: "5+" },
  ],
  source: SOURCE_FILTER_OPTIONS.filter((option) => option.value !== "all"),
  status: [
    { value: "Needs contact", label: "Needs contact" },
    { value: "Ready to contact", label: "Ready to contact" },
    { value: "AI draft ready", label: "AI draft ready" },
    { value: "AI reaching out", label: "AI reaching out" },
    { value: "Replied", label: "Replied" },
    { value: "Interested", label: "Interested" },
    { value: "Booked", label: "Booked" },
    { value: "Became client", label: "Became client" },
    { value: "Not fit", label: "Not fit" },
  ],
  contact: [
    { value: "has_email", label: "Has email" },
    { value: "has_phone", label: "Has phone" },
    { value: "has_linkedin", label: "Has LinkedIn" },
    { value: "has_website", label: "Has website" },
    { value: "missing", label: "Missing contact" },
  ],
  fit: [
    { value: "80", label: "80+" },
    { value: "60", label: "60+" },
    { value: "under_60", label: "Under 60" },
    { value: "missing", label: "Missing" },
  ],
  sequence: [
    { value: "none", label: "No sequence" },
    { value: "draft_ready", label: "Draft ready" },
    { value: "scheduled", label: "Scheduled" },
    { value: "running", label: "Running" },
    { value: "paused", label: "Paused" },
    { value: "completed", label: "Completed" },
  ],
  signals: [
    { value: "clicked", label: "Clicked link" },
    { value: "visited", label: "Visited website" },
    { value: "pricing", label: "Viewed pricing" },
    { value: "returned", label: "Returned" },
    { value: "signup", label: "Signup" },
    { value: "paid", label: "Paid" },
    { value: "booked", label: "Booked call" },
    { value: "became_client", label: "Became client" },
  ],
};

const SOURCE_META: Array<{
  key: SourceFilter;
  label: string;
  domain: string;
  keywords: string[];
}> = [
  {
    key: "google_maps",
    label: "Google Maps",
    domain: "google.com",
    keywords: ["google maps", "google_maps", "google places", "maps"],
  },
  {
    key: "linkedin",
    label: "LinkedIn",
    domain: "linkedin.com",
    keywords: ["linkedin", "linked in"],
  },
  {
    key: "hunter",
    label: "Hunter",
    domain: "hunter.io",
    keywords: ["hunter", "hunter_domain_search", "hunter_email_finder"],
  },
  {
    key: "crunchbase",
    label: "Crunchbase",
    domain: "crunchbase.com",
    keywords: ["crunchbase", "crunchbase_company", "funding", "company_enrichment"],
  },
  {
    key: "glassdoor",
    label: "Glassdoor",
    domain: "glassdoor.com",
    keywords: ["glassdoor", "employee reviews", "company reviews"],
  },
  {
    key: "scraperapi",
    label: "ScraperAPI",
    domain: "scraperapi.com",
    keywords: ["scraperapi", "scraper_api", "scrape", "web scrape"],
  },
  {
    key: "bantico",
    label: "Bantico",
    domain: "bantico.com",
    keywords: ["bantico", "internal", "tracking", "intent", "signal"],
  },
  {
    key: "csv",
    label: "CSV",
    domain: "google.com",
    keywords: ["csv", "spreadsheet", "import"],
  },
  {
    key: "manual",
    label: "Manual",
    domain: "bantico.com",
    keywords: ["manual", "direct", "manual entry"],
  },
  {
    key: "clay",
    label: "Clay",
    domain: "clay.com",
    keywords: ["clay"],
  },
  {
    key: "apollo",
    label: "Apollo",
    domain: "apollo.io",
    keywords: ["apollo"],
  },
  {
    key: "lusha",
    label: "Lusha",
    domain: "lusha.com",
    keywords: ["lusha"],
  },
  {
    key: "hubspot",
    label: "HubSpot",
    domain: "hubspot.com",
    keywords: ["hubspot"],
  },
  {
    key: "reddit",
    label: "Reddit",
    domain: "reddit.com",
    keywords: ["reddit", "subreddit"],
  },
  {
    key: "email",
    label: "Email",
    domain: "gmail.com",
    keywords: [
      "email",
      "gmail",
      "mail",
      "newsletter",
      "instantly",
      "smartlead",
    ],
  },
  {
    key: "website",
    label: "Website",
    domain: "bantico.com",
    keywords: ["website", "direct", "web"],
  },
];

const COMPANY_DOMAIN_OVERRIDES: Array<{
  keywords: string[];
  domain: string;
}> = [
  { keywords: ["google", "alphabet"], domain: "google.com" },
  { keywords: ["microsoft"], domain: "microsoft.com" },
  { keywords: ["apple"], domain: "apple.com" },
  { keywords: ["amazon", "aws"], domain: "amazon.com" },
  { keywords: ["meta", "facebook"], domain: "meta.com" },
  { keywords: ["openai"], domain: "openai.com" },
  { keywords: ["anthropic"], domain: "anthropic.com" },
  { keywords: ["stripe"], domain: "stripe.com" },
  { keywords: ["shopify"], domain: "shopify.com" },
  { keywords: ["salesforce"], domain: "salesforce.com" },
  { keywords: ["hubspot"], domain: "hubspot.com" },
  { keywords: ["vercel"], domain: "vercel.com" },
  { keywords: ["netlify"], domain: "netlify.com" },
  { keywords: ["github"], domain: "github.com" },
  { keywords: ["gitlab"], domain: "gitlab.com" },
  { keywords: ["notion"], domain: "notion.so" },
  { keywords: ["slack"], domain: "slack.com" },
  { keywords: ["atlassian"], domain: "atlassian.com" },
  { keywords: ["figma"], domain: "figma.com" },
  { keywords: ["canva"], domain: "canva.com" },
];

function cleanString(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return "";

  const clean = value.trim();

  if (!clean) return "";
  if (clean === "null" || clean === "undefined") return "";
  if (clean === "[object Object]") return "";

  return clean;
}

function cleanProjectId(value: unknown): string {
  if (Array.isArray(value)) return cleanProjectId(value[0]);

  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;

    return (
      cleanProjectId(record.projectIdForReads) ||
      cleanProjectId(record.projectId) ||
      cleanProjectId(record.selectedProjectId) ||
      cleanProjectId(record.currentProjectId) ||
      cleanProjectId(record.activeProjectId) ||
      cleanProjectId(record.defaultProjectId) ||
      cleanProjectId(record.id) ||
      cleanProjectId(record.slug) ||
      cleanProjectId(record.projectSlug)
    );
  }

  return cleanString(value);
}

function normalizeProjectIds(value: unknown): string[] {
  if (!value) return [];

  if (Array.isArray(value)) {
    return Array.from(new Set(value.map(cleanProjectId).filter(Boolean)));
  }

  if (typeof value === "string") {
    return Array.from(
      new Set(
        value
          .split(",")
          .map((item) => cleanProjectId(item))
          .filter(Boolean),
      ),
    );
  }

  if (typeof value === "object") {
    return Array.from(
      new Set(
        Object.values(value as Record<string, unknown>)
          .map((item) => cleanProjectId(item))
          .filter(Boolean),
      ),
    );
  }

  return [];
}

function canReadProject({
  projectIdForReads,
  accessScope,
  projectIds,
}: {
  projectIdForReads: string;
  accessScope?: AccessScope | null;
  projectIds?: string[];
}) {
  if (!projectIdForReads) return false;

  const scope = String(accessScope || "").toLowerCase();

  if (scope === "specific_projects") {
    return Array.isArray(projectIds) && projectIds.includes(projectIdForReads);
  }

  return true;
}

function projectCollection(
  businessId: string,
  projectId: string,
  ...segments: string[]
) {
  return collection(
    db,
    "businesses",
    businessId,
    "Projects",
    projectId,
    ...segments,
  );
}

function projectDoc(
  businessId: string,
  projectId: string,
  ...segments: string[]
) {
  return doc(db, "businesses", businessId, "Projects", projectId, ...segments);
}

function getSignalStatusDocId(rowId: string) {
  return encodeURIComponent(rowId).replace(/\./g, "%2E");
}

function normalizeFollowUpStatus(value: unknown): FollowUpStatus {
  const raw = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");

  if (
    raw === "became_client" ||
    raw === "client" ||
    raw === "converted" ||
    raw === "converted_to_client" ||
    raw === "done"
  ) {
    return "became_client";
  }

  if (
    raw === "in_conversation" ||
    raw === "conversation" ||
    raw === "talking" ||
    raw === "interested" ||
    raw === "meeting" ||
    raw === "call_booked"
  ) {
    return "in_conversation";
  }

  if (
    raw === "replied" ||
    raw === "reply" ||
    raw === "responded" ||
    raw === "answered" ||
    raw === "followed_up"
  ) {
    return "replied";
  }

  return "reached_out";
}

function hashStringToNumber(value: string): number {
  let hash = 0;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash << 5) - hash + value.charCodeAt(index);
    hash |= 0;
  }

  return Math.abs(hash);
}

function getMentionAvatarKey(params: {
  type: MentionType;
  seed?: string;
  source?: string;
  companyName?: string;
}) {
  return `${params.type}:${params.seed || params.source || "mention"}:${
    params.companyName || ""
  }`;
}

function getStableFallbackTimestamp(key: string) {
  const existing = stableTimestampFallbacks.get(key);
  if (existing) return existing;

  const fallback = Date.now() - (hashStringToNumber(key) % (12 * HOUR_MS));
  stableTimestampFallbacks.set(key, fallback);

  return fallback;
}

function asText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  return "";
}

function pickText(...values: unknown[]): string {
  for (const value of values) {
    const text = asText(value);
    if (text) return text;
  }

  return "";
}

function getNestedValue(data: DocumentData | undefined, path: string): unknown {
  if (!data) return undefined;

  const parts = path.split(".");
  let current: unknown = data;

  for (const part of parts) {
    if (!current || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }

  return current;
}

function pickNestedText(
  data: DocumentData | undefined,
  paths: string[],
): string {
  for (const path of paths) {
    const text = asText(getNestedValue(data, path));
    if (text) return text;
  }

  return "";
}

function pickDeepTextByKeys(
  data: DocumentData | undefined,
  keys: string[],
): string {
  if (!data || typeof data !== "object") return "";

  const normalizedKeys = keys.map((key) =>
    key.toLowerCase().replace(/[^a-z0-9]/g, ""),
  );

  const seen = new Set<unknown>();

  function walk(value: unknown, depth: number): string {
    if (!value || depth > 5) return "";
    if (seen.has(value)) return "";
    seen.add(value);

    if (Array.isArray(value)) {
      for (const item of value) {
        const found = walk(item, depth + 1);
        if (found) return found;
      }

      return "";
    }

    if (typeof value !== "object") return "";

    const record = value as Record<string, unknown>;

    for (const [rawKey, rawValue] of Object.entries(record)) {
      const normalizedKey = rawKey.toLowerCase().replace(/[^a-z0-9]/g, "");

      if (normalizedKeys.includes(normalizedKey)) {
        const text = cleanLeadLabel(rawValue);
        if (text) return text;
      }
    }

    for (const rawValue of Object.values(record)) {
      const found = walk(rawValue, depth + 1);
      if (found) return found;
    }

    return "";
  }

  return walk(data, 0);
}

function normalizeDomain(value: unknown): string {
  const raw = asText(value).toLowerCase();
  if (!raw) return "";

  const maybeEmailDomain = raw.includes("@") ? raw.split("@").pop() || "" : raw;

  let cleaned = maybeEmailDomain
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0]
    .split("?")[0]
    .split("#")[0]
    .split(":")[0]
    .trim();

  cleaned = cleaned.replace(/[^a-z0-9.-]/g, "");

  if (!cleaned.includes(".")) return "";
  if (cleaned.startsWith(".")) return "";
  if (cleaned.endsWith(".")) return "";

  return cleaned;
}

function cleanCompanyNameForDomain(companyName: string): string {
  return companyName
    .toLowerCase()
    .replace(
      /\b(gmbh|llc|inc|incorporated|ltd|limited|ag|se|sa|plc|corp|corporation|company|co|kg|ug|bv|nv|sarl|sas|oy|ab|as|pte)\b\.?/g,
      "",
    )
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

function getCompanyDomainOverride(companyName: string): string {
  const normalized = companyName.toLowerCase();

  for (const item of COMPANY_DOMAIN_OVERRIDES) {
    if (item.keywords.some((keyword) => normalized.includes(keyword))) {
      return item.domain;
    }
  }

  return "";
}

function buildCompanyDomainCandidates(params: {
  companyName: string;
  companyDomain?: string;
}): string[] {
  const { companyName, companyDomain } = params;

  const candidates = new Set<string>();

  const explicitDomain = normalizeDomain(companyDomain);
  if (explicitDomain) candidates.add(explicitDomain);

  const overrideDomain = getCompanyDomainOverride(companyName);
  if (overrideDomain) candidates.add(overrideDomain);

  const cleanedName = cleanCompanyNameForDomain(companyName);
  if (cleanedName) {
    candidates.add(`${cleanedName}.com`);
    candidates.add(`${cleanedName}.de`);
    candidates.add(`${cleanedName}.io`);
    candidates.add(`${cleanedName}.ai`);
  }

  return Array.from(candidates);
}

function resolveCompanyDomain(
  companyName: string,
  companyDomain?: string,
): string {
  return buildCompanyDomainCandidates({ companyName, companyDomain })[0] || "";
}

function getTimestampMs(value: unknown): number | null {
  if (!value) return null;

  if (
    typeof value === "object" &&
    value !== null &&
    "toMillis" in value &&
    typeof (value as { toMillis?: () => number }).toMillis === "function"
  ) {
    return (value as { toMillis: () => number }).toMillis();
  }

  if (
    typeof value === "object" &&
    value !== null &&
    "seconds" in value &&
    typeof (value as { seconds?: number }).seconds === "number"
  ) {
    return (value as { seconds: number }).seconds * 1000;
  }

  if (value instanceof Date) return value.getTime();

  if (typeof value === "number" && Number.isFinite(value)) {
    return value < 1_000_000_000_000 ? value * 1000 : value;
  }

  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }

  return null;
}

function readTimestampMs(
  data: DocumentData | undefined,
  keys: string[],
  fallback: number,
): number {
  if (!data) return fallback;

  for (const key of keys) {
    const ms = getTimestampMs(data[key]);
    if (ms) return ms;
  }

  return fallback;
}

function readActivityTimestampMs(
  data: DocumentData,
  fallbackKey: string,
): number {
  return readTimestampMs(
    data,
    [
      "lastSeenAt",
      "lastSeen",
      "lastActivityAt",
      "lastEventAt",
      "lastVisitedAt",
      "visitedAt",
      "pricingViewedAt",
      "signedUpAt",
      "paidAt",
      "updatedAt",
      "createdAt",
      "targetedAt",
      "addedAt",
      "clickedAt",
      "lastClickedAt",
      "lastClickAt",
    ],
    getStableFallbackTimestamp(fallbackKey),
  );
}

function readCreatedTimestampMs(
  data: DocumentData,
  fallbackKey: string,
): number {
  return readTimestampMs(
    data,
    ["createdAt", "targetedAt", "addedAt", "updatedAt"],
    getStableFallbackTimestamp(fallbackKey),
  );
}

function timeAgoFromMs(timestampMs: number): string {
  if (!timestampMs) return "—";

  const diffMs = Math.max(0, Date.now() - timestampMs);
  const minutes = Math.floor(diffMs / 60_000);
  const hours = Math.floor(diffMs / HOUR_MS);
  const days = Math.floor(diffMs / (24 * HOUR_MS));

  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (hours < 24) return `${hours}h`;
  if (days < 7) return `${days}d`;

  return `${Math.floor(days / 7)}w`;
}

function formatDateInputFromMs(timestampMs: number): string {
  if (!timestampMs) return "";

  const date = new Date(timestampMs);

  if (Number.isNaN(date.getTime())) return "";

  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function normalizeDateInput(value: unknown): string {
  const text = asText(value);

  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) return text.slice(0, 10);

  const timestampMs = getTimestampMs(value);

  if (timestampMs) return formatDateInputFromMs(timestampMs);

  return "";
}

function getDateContactedValue(
  statusData: DocumentData | undefined,
  fallbackTimestampMs: number,
): string {
  return (
    normalizeDateInput(statusData?.dateContacted) ||
    normalizeDateInput(statusData?.contactedDate) ||
    normalizeDateInput(statusData?.dateContactedAt) ||
    normalizeDateInput(statusData?.contactedAt) ||
    normalizeDateInput(statusData?.createdAt) ||
    formatDateInputFromMs(fallbackTimestampMs)
  );
}

function createMentionRow(
  row: Omit<MentionRow, "timeAgo" | "sortHours" | "avatarKey">,
): MentionRow {
  const avatarSeed = row.avatarSeed || row.id;

  return {
    ...row,
    avatarSeed,
    avatarKey: getMentionAvatarKey({
      type: row.type,
      seed: avatarSeed,
      source: row.source,
      companyName: row.companyName,
    }),
    timeAgo: timeAgoFromMs(row.lastSeenMs || row.timestampMs),
    sortHours: Math.max(0, (Date.now() - row.timestampMs) / HOUR_MS),
  };
}

function normalizeEventName(value: unknown): string {
  return asText(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_");
}

function isNoiseEvent(eventData: DocumentData): boolean {
  const eventText = [
    eventData.eventType,
    eventData.type,
    eventData.eventName,
    eventData.customEventName,
    eventData.customEventNameLower,
    eventData.name,
  ]
    .map(normalizeEventName)
    .filter(Boolean)
    .join(" ");

  return (
    eventText.includes("heartbeat") ||
    eventText.includes("session_heartbeat") ||
    eventText.includes("ping") ||
    eventText.includes("visibility") ||
    eventText.includes("exit") ||
    eventText.includes("dropoff") ||
    eventText.includes("drop_off") ||
    eventText.includes("session_end") ||
    eventText.includes("scroll") ||
    eventText.includes("mousemove") ||
    eventData.isHeartbeat === true ||
    eventData.isExit === true
  );
}

function getStatusFromEvent(eventData: DocumentData): MentionStatus | null {
  if (isNoiseEvent(eventData)) return null;

  const eventText = [
    eventData.eventType,
    eventData.type,
    eventData.eventName,
    eventData.customEventName,
    eventData.customEventNameLower,
    eventData.name,
    eventData.action,
    eventData.kind,
  ]
    .map(asText)
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  const pageText = [
    eventData.page,
    eventData.pagePath,
    eventData.path,
    eventData.pathname,
    eventData.url,
    eventData.href,
    eventData.pageTitle,
  ]
    .map(asText)
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  const revenue = Number(eventData.revenue ?? eventData.amount ?? 0);

  if (
    eventText.includes("payment_completed") ||
    eventText.includes("payment completed") ||
    eventText.includes("purchase") ||
    eventText.includes("paid") ||
    eventText.includes("became_customer") ||
    eventText.includes("became a customer") ||
    eventText.includes("checkout_completed") ||
    revenue > 0 ||
    eventData.isBuyer === true
  ) {
    return "Paid";
  }

  if (
    eventText.includes("signup_completed") ||
    eventText.includes("signup completed") ||
    eventText.includes("sign_up_completed") ||
    eventText.includes("signed_up") ||
    eventText.includes("signup complete") ||
    eventText.includes("account_created") ||
    eventText.includes("user_created")
  ) {
    return "Signed up";
  }

  if (
    eventText.includes("signup_started") ||
    eventText.includes("signup started") ||
    eventText.includes("checkout_started") ||
    eventText.includes("checkout started") ||
    eventText.includes("trial_started") ||
    eventText.includes("trial started")
  ) {
    return "Started";
  }

  if (
    eventText.includes("pricing_view") ||
    eventText.includes("pricing viewed") ||
    eventText.includes("pricing") ||
    eventText.includes("checkout") ||
    pageText.includes("pricing") ||
    pageText.includes("checkout")
  ) {
    return "Pricing";
  }

  if (
    eventText.includes("button_click") ||
    eventText.includes("link_click") ||
    eventText.includes("target_click") ||
    eventText.includes("tracked_link_click") ||
    eventText.includes("click") ||
    eventText.includes("opened")
  ) {
    return "Clicked";
  }

  if (
    eventData.isPageview === true ||
    eventText.includes("pageview") ||
    eventText.includes("page_view") ||
    eventText.includes("website_viewed") ||
    eventText.includes("visit") ||
    pageText
  ) {
    return "Visited";
  }

  return null;
}

function getStatusFromTarget(parentData: DocumentData): MentionStatus {
  const revenue = Number(parentData.revenue ?? parentData.mrrRevenue ?? 0);
  const signups = Number(parentData.signupsCount ?? parentData.signups ?? 0);
  const pricingViews = Number(
    parentData.pricingViews ?? parentData.pricingPageViews ?? 0,
  );
  const visits = Number(
    parentData.visits ??
      parentData.visitorsCount ??
      parentData.sessionsCount ??
      0,
  );
  const clicks = Number(parentData.clicks ?? parentData.uniqueClicks ?? 0);

  const text = [
    parentData.status,
    parentData.leadStatus,
    parentData.lifecycleStage,
    parentData.journeyStatus,
    parentData.lastActivityType,
    parentData.lastEventType,
    parentData.lastPage,
    parentData.lastPagePath,
    parentData.currentSessionLastPage,
    parentData.currentSessionLastPagePath,
  ]
    .map(asText)
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  if (parentData.isBuyer === true || revenue > 0 || text.includes("paid")) {
    return "Paid";
  }

  if (
    parentData.signedUp === true ||
    signups > 0 ||
    text.includes("signup_completed") ||
    text.includes("sign_up_completed") ||
    text.includes("signed")
  ) {
    return "Signed up";
  }

  if (text.includes("signup") || text.includes("checkout_started")) {
    return "Started";
  }

  if (
    parentData.pricingViewed === true ||
    parentData.reachedPricing === true ||
    pricingViews > 0 ||
    text.includes("pricing") ||
    text.includes("checkout")
  ) {
    return "Pricing";
  }

  if (
    parentData.visited === true ||
    visits > 0 ||
    readTimestampMs(
      parentData,
      [
        "lastSeenAt",
        "lastSeen",
        "lastActivityAt",
        "lastVisitedAt",
        "visitedAt",
      ],
      0,
    ) > 0
  ) {
    return "Visited";
  }

  if (
    parentData.clicked === true ||
    clicks > 0 ||
    readTimestampMs(
      parentData,
      ["clickedAt", "firstClickedAt", "lastClickedAt"],
      0,
    ) > 0
  ) {
    return "Clicked";
  }

  return "Not visited";
}

function getBestStatus(targetData: DocumentData, events: TargetEventDoc[]) {
  const aggregateStatus = getStatusFromTarget(targetData);
  let bestStatus = aggregateStatus;
  let latestEventMs = 0;

  for (const event of events) {
    if (event.timestampMs > latestEventMs) latestEventMs = event.timestampMs;

    if (!event.status) continue;

    if (STATUS_RANK[event.status] >= STATUS_RANK[bestStatus]) {
      bestStatus = event.status;
    }
  }

  return { status: bestStatus, latestEventMs };
}

function cleanPageLabel(value: unknown): string {
  const text = asText(value);
  if (!text) return "";

  try {
    const url = new URL(text);
    return url.pathname || "/";
  } catch {
    return text.split("?")[0];
  }
}

function getPageFromTargetOrEvent(
  targetData: DocumentData,
  eventData?: DocumentData,
) {
  return cleanPageLabel(
    eventData?.pagePath ??
      eventData?.page ??
      eventData?.url ??
      targetData.lastPagePath ??
      targetData.lastPage ??
      targetData.currentSessionLastPagePath ??
      targetData.currentSessionLastPage,
  );
}

function getCompanyFromData(data?: DocumentData): {
  companyName: string;
  companyDomain: string;
} {
  if (!data) return { companyName: "", companyDomain: "" };

  const rawCompanyName = pickText(
    data.company,
    data.companyName,
    data.company_name,
    data.organization,
    data.organizationName,
    data.organization_name,
    data.targetCompany,
    data.targetCompanyName,
    data.targetOrganization,
    data.account,
    data.accountName,
    data.businessName,
    pickNestedText(data, [
      "company.name",
      "company.companyName",
      "company.company_name",
      "lead.company",
      "lead.companyName",
      "lead.Company",
      "lead.Company Name",
      "target.company",
      "target.companyName",
      "target.Company",
      "target.Company Name",
      "contact.company",
      "contact.companyName",
      "csv.company",
      "csv.companyName",
      "csv.Company",
      "csv.Company Name",
      "original.company",
      "original.companyName",
      "original.Company",
      "original.Company Name",
      "originalRow.company",
      "originalRow.companyName",
      "originalRow.Company",
      "originalRow.Company Name",
      "raw.company",
      "raw.companyName",
      "raw.Company",
      "raw.Company Name",
      "row.company",
      "row.companyName",
      "row.Company",
      "row.Company Name",
    ]),
    pickDeepTextByKeys(data, [
      "company",
      "companyName",
      "Company",
      "Company Name",
      "organization",
      "organizationName",
      "account",
      "accountName",
      "businessName",
    ]),
  );

  const rawCompanyDomain = pickText(
    data.companyDomain,
    data.company_domain,
    data.organizationDomain,
    data.orgDomain,
    data.domain,
    data.website,
    data.websiteUrl,
    data.companyWebsite,
    data.companyUrl,
    data.email,
    pickNestedText(data, [
      "company.domain",
      "company.website",
      "company.websiteUrl",
      "lead.companyDomain",
      "lead.website",
      "target.companyDomain",
      "target.website",
      "contact.companyDomain",
      "contact.website",
      "csv.domain",
      "csv.website",
      "csv.Website",
      "csv.Company Website",
      "original.domain",
      "original.website",
      "original.Website",
      "original.Company Website",
      "originalRow.domain",
      "originalRow.website",
      "originalRow.Website",
      "originalRow.Company Website",
      "raw.domain",
      "raw.website",
      "raw.Website",
      "raw.Company Website",
      "row.domain",
      "row.website",
      "row.Website",
      "row.Company Website",
    ]),
    pickDeepTextByKeys(data, [
      "companyDomain",
      "domain",
      "website",
      "Website",
      "Company Website",
      "companyWebsite",
    ]),
  );

  const companyDomain = resolveCompanyDomain(rawCompanyName, rawCompanyDomain);

  return { companyName: rawCompanyName, companyDomain };
}

function isBadLeadLabel(value: unknown): boolean {
  const raw = asText(value).toLowerCase().trim();

  if (!raw) return true;

  return (
    raw === "lead" ||
    raw === "pageview" ||
    raw === "page_view" ||
    raw === "page view" ||
    raw === "visit" ||
    raw === "visited" ||
    raw === "website_viewed" ||
    raw === "website viewed" ||
    raw === "event" ||
    raw === "click" ||
    raw === "clicked" ||
    raw === "link_click" ||
    raw === "heartbeat" ||
    raw === "exit" ||
    raw === "dropoff" ||
    raw === "session_start" ||
    raw === "session_end" ||
    raw === "target" ||
    raw === "unknown" ||
    raw === "n/a" ||
    raw === "na" ||
    raw === "-"
  );
}

function cleanLeadLabel(value: unknown): string {
  const label = asText(value);

  if (!label) return "";
  if (isBadLeadLabel(label)) return "";

  if (label.includes("@")) return label.split("@")[0];

  return label;
}

function pickCleanLeadLabel(...values: unknown[]): string {
  for (const value of values) {
    const clean = cleanLeadLabel(value);
    if (clean) return clean;
  }

  return "";
}

function cleanPersonNameOnly(person: string, company: string): string {
  const cleanPerson = cleanLeadLabel(person);
  const cleanCompany = cleanLeadLabel(company);

  if (!cleanPerson) return "";

  if (!cleanCompany) return cleanPerson;

  const companyLower = cleanCompany.toLowerCase();

  const parts = cleanPerson
    .split("·")
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => part.toLowerCase() !== companyLower);

  const uniqueParts = Array.from(
    new Map(parts.map((part) => [part.toLowerCase(), part])).values(),
  );

  return uniqueParts.join(" · ") || cleanPerson;
}

function getLeadLabel(
  targetData: DocumentData,
  eventData?: DocumentData,
  campaignData?: DocumentData,
): string {
  const targetFirstLast = [targetData.firstName, targetData.lastName]
    .map(asText)
    .filter(Boolean)
    .join(" ");

  const eventFirstLast = [eventData?.firstName, eventData?.lastName]
    .map(asText)
    .filter(Boolean)
    .join(" ");

  const deepFirstLast = [
    pickDeepTextByKeys(targetData, ["firstName", "first_name", "First Name"]),
    pickDeepTextByKeys(targetData, ["lastName", "last_name", "Last Name"]),
  ]
    .filter(Boolean)
    .join(" ");

  const eventDeepFirstLast = [
    pickDeepTextByKeys(eventData, ["firstName", "first_name", "First Name"]),
    pickDeepTextByKeys(eventData, ["lastName", "last_name", "Last Name"]),
  ]
    .filter(Boolean)
    .join(" ");

  const deepPersonName =
    pickDeepTextByKeys(targetData, [
      "leadName",
      "targetName",
      "contactName",
      "personName",
      "fullName",
      "full_name",
      "displayName",
      "name",
      "Name",
      "Full Name",
      "Contact Name",
      "Lead Name",
      "Person Name",
      "author",
      "Author",
      "username",
      "Username",
      "userName",
      "User Name",
      "redditAuthor",
      "Reddit Author",
      "handle",
      "Handle",
      "profileName",
      "Profile Name",
    ]) ||
    pickDeepTextByKeys(eventData, [
      "leadName",
      "targetName",
      "contactName",
      "personName",
      "fullName",
      "full_name",
      "displayName",
      "name",
      "Name",
      "Full Name",
      "Contact Name",
      "Lead Name",
      "Person Name",
      "author",
      "Author",
      "username",
      "Username",
      "userName",
      "User Name",
      "redditAuthor",
      "Reddit Author",
      "handle",
      "Handle",
      "profileName",
      "Profile Name",
    ]);

  const companyName = pickText(
    targetData.company,
    targetData.companyName,
    targetData.company_name,
    targetData.organization,
    targetData.organizationName,
    targetData.organization_name,
    targetData.targetCompany,
    targetData.targetCompanyName,
    targetData.targetOrganization,
    targetData.account,
    targetData.accountName,
    pickDeepTextByKeys(targetData, [
      "company",
      "companyName",
      "Company",
      "Company Name",
      "organization",
      "organizationName",
      "account",
      "accountName",
    ]),
  );

  const personName = pickCleanLeadLabel(
    targetData.leadName,
    targetData.targetName,
    targetData.contactName,
    targetData.personName,
    targetData.visitorName,
    targetData.fullName,
    targetData.full_name,
    targetData.displayName,
    targetFirstLast,
    deepFirstLast,
    targetData.name,
    targetData.email,
    targetData.targetEmail,
    targetData.workEmail,

    eventData?.leadName,
    eventData?.targetName,
    eventData?.contactName,
    eventData?.personName,
    eventData?.visitorName,
    eventData?.fullName,
    eventData?.full_name,
    eventData?.displayName,
    eventFirstLast,
    eventDeepFirstLast,
    eventData?.email,
    eventData?.targetEmail,
    eventData?.workEmail,

    deepPersonName,
    campaignData?.firstTargetName,
  );

  return cleanPersonNameOnly(personName, companyName) || "Lead";
}

function getCampaignName(
  campaignData?: DocumentData,
  targetData?: DocumentData,
  eventData?: DocumentData,
): string {
  return (
    pickText(
      targetData?.campaignName,
      eventData?.campaignName,
      campaignData?.name,
      campaignData?.title,
      campaignData?.campaignName,
      targetData?.linkName,
      eventData?.linkName,
    ) || "Campaign"
  );
}

function normalizeSourceRawLabel(value: unknown): string {
  const text = asText(value);

  if (!text) return "";

  const clean = text
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .split("/")[0]
    .split("?")[0]
    .split("#")[0]
    .trim();

  const meta = SOURCE_META.find((item) =>
    item.keywords.some((keyword) => clean.toLowerCase().includes(keyword)),
  );

  if (meta) return meta.label;

  if (clean.includes(".")) {
    const domainPart = clean.split(".")[0] || clean;
    return domainPart
      .replace(/[-_]+/g, " ")
      .replace(/\b\w/g, (char) => char.toUpperCase());
  }

  return clean
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function sourceMetaFromText(value: unknown): {
  label: string;
  key: SourceFilter | string;
  domain: string;
} {
  const text = asText(value);
  const lower = text.toLowerCase();

  for (const item of SOURCE_META) {
    if (item.keywords.some((keyword) => lower.includes(keyword))) {
      return {
        label: item.label,
        key: item.key,
        domain: item.domain,
      };
    }
  }

  const possibleDomain = normalizeDomain(text);

  if (possibleDomain) {
    return {
      label: normalizeSourceRawLabel(possibleDomain) || possibleDomain,
      key: "website",
      domain: possibleDomain,
    };
  }

  const label = normalizeSourceRawLabel(text) || "Website";

  return {
    label,
    key: label.toLowerCase().replace(/[^a-z0-9]+/g, "_") || "website",
    domain: "bantico.com",
  };
}

function getSourceMeta(
  targetData?: DocumentData,
  campaignData?: DocumentData,
  eventData?: DocumentData,
): {
  label: string;
  key: SourceFilter | string;
  domain: string;
} {
  const rawSource = pickText(
    targetData?.source,
    targetData?.sourcePlatform,
    targetData?.sourceLabel,
    targetData?.leadSource,
    targetData?.importSource,
    targetData?.importedFrom,
    targetData?.csvSource,
    targetData?.uploadSource,
    targetData?.medium,
    pickDeepTextByKeys(targetData, [
      "source",
      "Source",
      "leadSource",
      "Lead Source",
      "importSource",
      "Imported From",
      "platform",
      "Platform",
    ]),
    eventData?.source,
    eventData?.sourcePlatform,
    eventData?.utm_source,
    campaignData?.source,
    campaignData?.sourcePlatform,
    campaignData?.platform,
    campaignData?.channel,
    campaignData?.medium,
  );

  if (rawSource) return sourceMetaFromText(rawSource);

  const campaignName = pickText(campaignData?.name, campaignData?.title);
  if (campaignName) {
    const fromCampaignName = sourceMetaFromText(campaignName);
    if (fromCampaignName.key !== "website") return fromCampaignName;
  }

  return sourceMetaFromText("Website");
}

function buildScopeQueryFromScope(scope: {
  ownerUidForReads?: string | null;
  ownerUid?: string | null;
  workspaceId?: string | null;
  businessId?: string | null;
  projectIdForReads?: string | null;
  projectId?: string | null;
}) {
  const owner =
    cleanString(scope.ownerUidForReads) ||
    cleanString(scope.ownerUid) ||
    cleanString(scope.businessId) ||
    cleanString(scope.workspaceId);

  const workspace = cleanString(scope.workspaceId) || owner;
  const business = cleanString(scope.businessId) || owner;
  const project =
    cleanProjectId(scope.projectIdForReads) || cleanProjectId(scope.projectId);

  const params = new URLSearchParams();

  if (owner) {
    params.set("workspaceId", workspace || owner);
    params.set("businessId", business || owner);
    params.set("ownerUid", owner);
    params.set("ownerUidForReads", owner);
  }

  if (project) {
    params.set("projectId", project);
    params.set("projectIdForReads", project);
  }

  return params.toString();
}

function appendScopeToHref(href: string | undefined, scopeQuery: string) {
  if (!href || !scopeQuery) return href;

  const separator = href.includes("?") ? "&" : "?";
  return `${href}${separator}${scopeQuery}`;
}

function buildEventTitle(status: MentionStatus, label: string): string {
  if (status === "Paid") return `${label} became a paying customer`;
  if (status === "Signed up") return `${label} signed up`;
  if (status === "Started") return `${label} started signup`;
  if (status === "Pricing") return `${label} reached pricing`;
  if (status === "Clicked") return `${label} opened your campaign link`;
  if (status === "Visited") return `${label} visited your website`;

  return `${label} is in your lead list`;
}

function buildEventDescription(params: {
  status: MentionStatus;
  campaignName: string;
  page: string;
  source: string;
}) {
  const { status, campaignName, page, source } = params;

  if (status === "Not visited")
    return `${campaignName} · imported from ${source}`;
  if (status === "Clicked") return `${campaignName} · campaign link`;
  if (status === "Paid") return `${campaignName} · revenue signal`;
  if (status === "Signed up") return `${campaignName} · signup completed`;
  if (status === "Started") return `${campaignName} · signup journey`;
  if (status === "Pricing") return `${campaignName} · pricing page`;
  if (page) return `${campaignName} · viewed ${page}`;

  return `${campaignName} · ${source}`;
}

function normalizeTargetEvent(id: string, data: DocumentData): TargetEventDoc {
  const status = getStatusFromEvent(data);
  const timestampMs = readTimestampMs(
    data,
    [
      "ts",
      "timestamp",
      "createdAt",
      "updatedAt",
      "clientTs",
      "eventAt",
      "occurredAt",
      "trackedAt",
      "activityAt",
    ],
    0,
  );

  return {
    id,
    data,
    status,
    timestampMs,
  };
}

function cleanWebsiteLabel(value: unknown): string {
  const text = asText(value);
  if (!text) return "";

  const domain = normalizeDomain(text);
  if (domain) return domain;

  return text
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .split("/")[0]
    .trim();
}

function splitCompanyCategoryCandidates(value: unknown): string[] {
  const text = pickText(value);

  if (!text) return [];

  return Array.from(
    new Map(
      text
        .split(/[,;|/]+/)
        .map((item) => item.trim())
        .filter(Boolean)
        .map((item) => [item.toLowerCase(), item]),
    ).values(),
  );
}

function normalizeIndustryText(value: unknown): string {
  return pickText(value)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isRoleLikeCategory(value: unknown): boolean {
  const text = normalizeIndustryText(value);

  if (!text) return true;

  return (
    text === "sales" ||
    text === "marketing" ||
    text === "operations" ||
    text === "executive" ||
    text === "director" ||
    text === "manager" ||
    text === "ceo" ||
    text === "chief of staff" ||
    text === "leadership development" ||
    text === "enablement manager" ||
    text.includes("vice president") ||
    text.includes("director of") ||
    text.includes("head of") ||
    text.includes("chief ")
  );
}

function pickPrimaryCompanyCategory(value: unknown): string {
  const candidates = splitCompanyCategoryCandidates(value);
  const allText = normalizeIndustryText(candidates.join(" "));

  if (!allText) return "";

  const hasAny = (keywords: string[]) =>
    keywords.some((keyword) => allText.includes(keyword));

  if (
    hasAny([
      "fintech",
      "finance",
      "financial",
      "payment",
      "payments",
      "banking",
      "bank",
      "credit",
      "lending",
      "insurance",
      "accounting",
      "crypto",
      "wallet",
    ])
  ) {
    return "Finance";
  }

  if (hasAny(["crm", "customer relationship"])) return "CRM";

  if (
    hasAny([
      "artificial intelligence",
      "machine learning",
      "generative ai",
      "ai ",
      " ai",
    ]) ||
    candidates.some((item) => normalizeIndustryText(item) === "ai")
  ) {
    return "AI";
  }

  if (hasAny(["e commerce", "ecommerce", "retail", "shopify"])) {
    return "E-commerce";
  }

  if (hasAny(["sales automation", "sales enablement", "sales intelligence", "sales tech"])) {
    return "Sales tech";
  }

  if (hasAny(["marketing", "advertising", "social media", "copywriting", "content marketing"])) {
    return "Marketing";
  }

  if (hasAny(["analytics", "data", "business intelligence", "database", "warehouse"])) {
    return "Data";
  }

  if (hasAny(["saas", "software", "cloud", "developer tools", "enterprise software"])) {
    return "SaaS";
  }

  if (hasAny(["productivity", "collaboration", "workflow", "project management"])) {
    return "Productivity";
  }

  const firstRealCategory = candidates.find((candidate) => !isRoleLikeCategory(candidate));

  return firstRealCategory || "";
}

function pickLeadCategory(
  targetData: DocumentData,
  eventData?: DocumentData,
  campaignData?: DocumentData,
): string {
  const crunchbaseCategory = pickText(
    targetData.companyEnrichment?.industry,
    targetData.companyEnrichment?.category,
    targetData.companyEnrichment?.categories,
    targetData.companyEnrichment?.categoryGroups,
    targetData.companyEnrichment?.category_groups,
    targetData.companyEnrichment?.categoryIdentifiers,
    targetData.companyEnrichment?.category_identifiers,
    targetData.industry,
    targetData.businessCategory,
    targetData.companyCategory,
    targetData.companyIndustry,
    pickNestedText(targetData, [
      "companyEnrichment.industry",
      "companyEnrichment.category",
      "companyEnrichment.categories",
      "companyEnrichment.categoryGroups",
      "companyEnrichment.category_groups",
      "company.industry",
      "company.category",
      "lead.companyIndustry",
      "lead.companyCategory",
      "target.companyIndustry",
      "target.companyCategory",
      "raw.industry",
      "raw.Industry",
      "raw.companyIndustry",
      "raw.Company Industry",
      "raw.companyCategory",
      "raw.Company Category",
      "originalRow.industry",
      "originalRow.Industry",
      "originalRow.companyIndustry",
      "originalRow.Company Industry",
      "originalRow.companyCategory",
      "originalRow.Company Category",
    ]),
  );

  const crunchbaseCategoryTags = splitCompanyCategoryCandidates(crunchbaseCategory)
    .map((tag) => tag.trim())
    .filter(Boolean)
    .filter((tag) => !isRoleLikeCategory(tag));

  if (crunchbaseCategoryTags.length > 0) {
    return Array.from(
      new Map(
        crunchbaseCategoryTags.map((tag) => [tag.toLowerCase(), tag]),
      ).values(),
    ).join(", ");
  }

  const localBusinessCategory = pickText(
    targetData.trade,
    targetData.tradeType,
    targetData.vertical,
    eventData?.trade,
    campaignData?.targetCategory,
    campaignData?.category,
    pickNestedText(targetData, [
      "lead.trade",
      "target.trade",
      "raw.trade",
      "raw.Trade",
      "originalRow.trade",
      "originalRow.Trade",
    ]),
  );

  if (localBusinessCategory && !isRoleLikeCategory(localBusinessCategory)) {
    return localBusinessCategory;
  }

  return "";
}

function pickLeadLocation(targetData: DocumentData, eventData?: DocumentData): string {
  const directCompanyLocation = pickText(
    targetData.companyLocation,
    targetData.location,
    targetData.companyEnrichment?.location,
    targetData.companyEnrichment?.companyLocation,
    pickNestedText(targetData, [
      "company.location",
      "company.companyLocation",
      "companyEnrichment.location",
      "companyEnrichment.companyLocation",
      "lead.companyLocation",
      "lead.location",
      "target.companyLocation",
      "target.location",
      "raw.companyLocation",
      "raw.Location",
      "raw.location",
      "originalRow.companyLocation",
      "originalRow.Location",
      "originalRow.location",
    ]),
    pickDeepTextByKeys(targetData, [
      "companyLocation",
      "Company Location",
      "location",
      "Location",
    ]),
  );

  if (directCompanyLocation) return directCompanyLocation;

  const city = pickText(
    targetData.city,
    targetData.town,
    targetData.area,
    targetData.neighborhood,
    targetData.district,
    eventData?.city,
    eventData?.area,
    pickNestedText(targetData, [
      "lead.city",
      "lead.area",
      "target.city",
      "target.area",
      "company.city",
      "company.area",
      "raw.city",
      "raw.City",
      "raw.area",
      "raw.Area",
      "originalRow.city",
      "originalRow.City",
      "originalRow.area",
      "originalRow.Area",
    ]),
    pickDeepTextByKeys(targetData, [
      "city",
      "City",
      "town",
      "area",
      "Area",
      "neighborhood",
      "district",
    ]),
  );

  const country = pickText(
    targetData.country,
    targetData.countryCode,
    eventData?.country,
    pickNestedText(targetData, [
      "lead.country",
      "target.country",
      "company.country",
      "raw.country",
      "raw.Country",
      "originalRow.country",
      "originalRow.Country",
    ]),
    pickDeepTextByKeys(targetData, ["country", "Country", "countryCode"]),
  );

  if (city && country && city.toLowerCase() !== country.toLowerCase()) {
    return `${city}, ${country}`;
  }

  return city || country || "";
}

function pickLeadWebsite(targetData: DocumentData, eventData?: DocumentData): string {
  return cleanWebsiteLabel(
    pickText(
      targetData.website,
      targetData.websiteUrl,
      targetData.companyWebsite,
      targetData.companyUrl,
      targetData.domain,
      targetData.companyDomain,
      eventData?.website,
      eventData?.domain,
      pickNestedText(targetData, [
        "lead.website",
        "lead.websiteUrl",
        "target.website",
        "target.websiteUrl",
        "company.website",
        "company.domain",
        "raw.website",
        "raw.Website",
        "raw.domain",
        "raw.Domain",
        "raw.Company Website",
        "originalRow.website",
        "originalRow.Website",
        "originalRow.domain",
        "originalRow.Domain",
        "originalRow.Company Website",
      ]),
      pickDeepTextByKeys(targetData, [
        "website",
        "Website",
        "websiteUrl",
        "companyWebsite",
        "Company Website",
        "domain",
        "Domain",
        "companyDomain",
      ]),
    ),
  );
}

function pickCompanyEmployees(
  targetData: DocumentData,
  eventData?: DocumentData,
): string {
  return pickText(
    targetData.companyEmployees,
    targetData.employees,
    targetData.employeeCount,
    targetData.employee_count,
    targetData.employeeRange,
    targetData.employee_range,
    targetData.employeeSize,
    targetData.companySize,
    targetData.company_size,
    targetData.headcount,
    targetData.staffCount,
    targetData.teamSize,
    targetData.numberOfEmployees,
    targetData.linkedinEmployeeCount,
    targetData.linkedinEmployees,
    eventData?.companyEmployees,
    eventData?.employees,
    eventData?.employeeCount,
    eventData?.employeeRange,
    pickNestedText(targetData, [
      "lead.companyEmployees",
      "lead.employees",
      "lead.employeeCount",
      "lead.employeeRange",
      "target.companyEmployees",
      "target.employees",
      "target.employeeCount",
      "target.employeeRange",
      "company.employees",
      "company.employeeCount",
      "company.employeeRange",
      "company.companySize",
      "raw.companyEmployees",
      "raw.Company Employees",
      "raw.employees",
      "raw.Employees",
      "raw.employeeCount",
      "raw.Employee Count",
      "raw.employeeRange",
      "raw.Employee Range",
      "raw.companySize",
      "raw.Company Size",
      "originalRow.companyEmployees",
      "originalRow.Company Employees",
      "originalRow.employees",
      "originalRow.Employees",
      "originalRow.employeeCount",
      "originalRow.Employee Count",
      "originalRow.employeeRange",
      "originalRow.Employee Range",
      "originalRow.companySize",
      "originalRow.Company Size",
    ]),
    pickDeepTextByKeys(targetData, [
      "companyEmployees",
      "Company Employees",
      "employees",
      "Employees",
      "employeeCount",
      "Employee Count",
      "employeeRange",
      "Employee Range",
      "employeeSize",
      "Employee Size",
      "companySize",
      "Company Size",
      "headcount",
      "Headcount",
      "staffCount",
      "teamSize",
      "numberOfEmployees",
      "linkedinEmployeeCount",
      "linkedinEmployees",
    ]),
  );
}

function pickLeadEmail(targetData: DocumentData, eventData?: DocumentData): string {
  return pickText(
    targetData.email,
    targetData.workEmail,
    targetData.businessEmail,
    targetData.companyEmail,
    targetData.targetEmail,
    eventData?.email,
    eventData?.workEmail,
    pickNestedText(targetData, [
      "lead.email",
      "lead.workEmail",
      "target.email",
      "target.workEmail",
      "contact.email",
      "raw.email",
      "raw.Email",
      "raw.Work Email",
      "originalRow.email",
      "originalRow.Email",
      "originalRow.Work Email",
    ]),
    pickDeepTextByKeys(targetData, [
      "email",
      "Email",
      "workEmail",
      "Work Email",
      "businessEmail",
      "companyEmail",
    ]),
  );
}

function pickLeadPhone(targetData: DocumentData, eventData?: DocumentData): string {
  return pickText(
    targetData.phone,
    targetData.phoneNumber,
    targetData.mobile,
    targetData.telephone,
    targetData.targetPhone,
    eventData?.phone,
    eventData?.phoneNumber,
    pickNestedText(targetData, [
      "lead.phone",
      "lead.phoneNumber",
      "target.phone",
      "target.phoneNumber",
      "company.phone",
      "raw.phone",
      "raw.Phone",
      "raw.Phone Number",
      "originalRow.phone",
      "originalRow.Phone",
      "originalRow.Phone Number",
    ]),
    pickDeepTextByKeys(targetData, [
      "phone",
      "Phone",
      "phoneNumber",
      "Phone Number",
      "mobile",
      "telephone",
    ]),
  );
}

function pickLeadLinkedIn(targetData: DocumentData, eventData?: DocumentData): string {
  return pickText(
    targetData.linkedin,
    targetData.linkedinUrl,
    targetData.linkedinProfile,
    targetData.profileUrl,
    eventData?.linkedin,
    eventData?.linkedinUrl,
    pickNestedText(targetData, [
      "lead.linkedin",
      "lead.linkedinUrl",
      "target.linkedin",
      "target.linkedinUrl",
      "contact.linkedin",
      "raw.linkedin",
      "raw.LinkedIn",
      "raw.linkedinUrl",
      "raw.LinkedIn URL",
      "originalRow.linkedin",
      "originalRow.LinkedIn",
      "originalRow.linkedinUrl",
      "originalRow.LinkedIn URL",
    ]),
    pickDeepTextByKeys(targetData, [
      "linkedin",
      "LinkedIn",
      "linkedinUrl",
      "LinkedIn URL",
      "linkedinProfile",
      "profileUrl",
    ]),
  );
}

function pickLeadPosition(targetData: DocumentData, eventData?: DocumentData): string {
  return pickText(
    targetData.position,
    targetData.jobTitle,
    targetData.title,
    targetData.role,
    targetData.headline,
    targetData.seniority,
    eventData?.position,
    eventData?.jobTitle,
    eventData?.title,
    eventData?.role,
    eventData?.headline,
    pickNestedText(targetData, [
      "lead.position",
      "lead.jobTitle",
      "lead.title",
      "lead.role",
      "target.position",
      "target.jobTitle",
      "target.title",
      "target.role",
      "contact.position",
      "contact.jobTitle",
      "raw.position",
      "raw.Position",
      "raw.jobTitle",
      "raw.Job Title",
      "raw.Title",
      "originalRow.position",
      "originalRow.Position",
      "originalRow.jobTitle",
      "originalRow.Job Title",
      "originalRow.Title",
    ]),
    pickDeepTextByKeys(targetData, [
      "position",
      "Position",
      "jobTitle",
      "Job Title",
      "title",
      "Title",
      "role",
      "Role",
      "headline",
      "Headline",
      "seniority",
      "Seniority",
    ]),
  );
}

function pickLeadFitScore(targetData: DocumentData): string {
  const raw = pickText(
    targetData.fitScore,
    targetData.aiFitScore,
    targetData.score,
    targetData.matchScore,
    targetData.relevanceScore,
    targetData.leadScore,
    pickNestedText(targetData, [
      "lead.fitScore",
      "target.fitScore",
      "ai.fitScore",
      "enrichment.fitScore",
      "raw.fitScore",
      "raw.Fit Score",
      "originalRow.fitScore",
      "originalRow.Fit Score",
    ]),
    pickDeepTextByKeys(targetData, [
      "fitScore",
      "aiFitScore",
      "score",
      "matchScore",
      "relevanceScore",
      "leadScore",
      "Fit Score",
    ]),
  );

  if (!raw) return "";

  const numeric = Number(raw);
  if (Number.isFinite(numeric)) {
    return String(Math.max(0, Math.min(100, Math.round(numeric))));
  }

  return raw;
}


function pickCompanyRevenueEstimate(
  targetData: DocumentData,
  eventData?: DocumentData,
): string {
  return pickText(
    targetData.revenueEstimate,
    targetData.revenueRange,
    targetData.estimatedRevenue,
    targetData.estimatedRevenueRange,
    targetData.companyRevenue,
    targetData.annualRevenue,
    targetData.revenue,
    targetData.mrrRevenue,
    targetData.monthlyRevenue,
    targetData.arr,
    targetData.dealValue,
    targetData.value,
    eventData?.revenueEstimate,
    eventData?.revenueRange,
    eventData?.estimatedRevenue,
    pickNestedText(targetData, [
      "companyEnrichment.revenueEstimate",
      "companyEnrichment.revenueRange",
      "companyEnrichment.estimatedRevenue",
      "company.revenueEstimate",
      "company.revenueRange",
      "company.annualRevenue",
      "crunchbase.revenueRange",
      "crunchbase.revenueEstimate",
      "enrichment.revenueEstimate",
      "enrichment.revenueRange",
      "raw.revenueEstimate",
      "raw.Revenue Estimate",
      "raw.Revenue Range",
      "originalRow.revenueEstimate",
      "originalRow.Revenue Estimate",
      "originalRow.Revenue Range",
    ]),
    pickDeepTextByKeys(targetData, [
      "revenueEstimate",
      "Revenue Estimate",
      "revenueRange",
      "Revenue Range",
      "estimatedRevenue",
      "annualRevenue",
      "revenue",
      "Revenue",
    ]),
  );
}

function pickCompanyFundingStage(
  targetData: DocumentData,
  eventData?: DocumentData,
): string {
  return pickText(
    targetData.fundingStage,
    targetData.lastFundingType,
    targetData.lastFunding,
    targetData.fundingType,
    targetData.companyStage,
    targetData.stage,
    eventData?.fundingStage,
    eventData?.lastFundingType,
    pickNestedText(targetData, [
      "companyEnrichment.fundingStage",
      "companyEnrichment.lastFundingType",
      "companyEnrichment.lastFunding",
      "company.fundingStage",
      "company.lastFundingType",
      "crunchbase.fundingStage",
      "crunchbase.lastFundingType",
      "crunchbase.lastFunding",
      "enrichment.fundingStage",
      "enrichment.lastFundingType",
      "raw.fundingStage",
      "raw.Funding Stage",
      "raw.Last Funding Type",
      "originalRow.fundingStage",
      "originalRow.Funding Stage",
      "originalRow.Last Funding Type",
    ]),
    pickDeepTextByKeys(targetData, [
      "fundingStage",
      "Funding Stage",
      "lastFundingType",
      "Last Funding Type",
      "lastFunding",
      "stage",
    ]),
  );
}

function pickCompanyLastFunding(
  targetData: DocumentData,
  eventData?: DocumentData,
): string {
  return pickText(
    targetData.lastFunding,
    targetData.lastFundingType,
    targetData.fundingStage,
    targetData.lastFundingDate,
    eventData?.lastFunding,
    eventData?.lastFundingType,
    pickNestedText(targetData, [
      "companyEnrichment.lastFunding",
      "companyEnrichment.lastFundingType",
      "companyEnrichment.lastFundingDate",
      "companyEnrichment.fundingStage",
      "crunchbase.lastFunding",
      "crunchbase.lastFundingType",
      "crunchbase.lastFundingDate",
      "enrichment.lastFunding",
      "enrichment.lastFundingType",
      "raw.Last Funding",
      "raw.Last Funding Type",
      "originalRow.Last Funding",
      "originalRow.Last Funding Type",
    ]),
    pickDeepTextByKeys(targetData, [
      "lastFunding",
      "Last Funding",
      "lastFundingType",
      "Last Funding Type",
      "lastFundingDate",
      "Last Funding Date",
    ]),
  );
}

function pickCompanyTotalFunding(
  targetData: DocumentData,
  eventData?: DocumentData,
): string {
  return pickText(
    targetData.totalFunding,
    targetData.totalFundingAmount,
    targetData.fundingTotal,
    targetData.fundingAmount,
    eventData?.totalFunding,
    eventData?.totalFundingAmount,
    pickNestedText(targetData, [
      "companyEnrichment.totalFunding",
      "companyEnrichment.totalFundingAmount",
      "companyEnrichment.fundingTotal",
      "crunchbase.totalFunding",
      "crunchbase.totalFundingAmount",
      "enrichment.totalFunding",
      "enrichment.totalFundingAmount",
      "raw.totalFunding",
      "raw.Total Funding",
      "raw.Total Funding Amount",
      "originalRow.totalFunding",
      "originalRow.Total Funding",
      "originalRow.Total Funding Amount",
    ]),
    pickDeepTextByKeys(targetData, [
      "totalFunding",
      "Total Funding",
      "totalFundingAmount",
      "Total Funding Amount",
      "fundingTotal",
      "fundingAmount",
    ]),
  );
}

function pickCompanyFoundedYear(
  targetData: DocumentData,
  eventData?: DocumentData,
): string {
  return pickText(
    targetData.foundedYear,
    targetData.founded,
    targetData.yearFounded,
    eventData?.foundedYear,
    pickNestedText(targetData, [
      "companyEnrichment.foundedYear",
      "companyEnrichment.founded",
      "company.foundedYear",
      "crunchbase.foundedYear",
      "enrichment.foundedYear",
      "raw.foundedYear",
      "raw.Founded Year",
      "raw.Year Founded",
      "originalRow.foundedYear",
      "originalRow.Founded Year",
      "originalRow.Year Founded",
    ]),
    pickDeepTextByKeys(targetData, [
      "foundedYear",
      "Founded Year",
      "yearFounded",
      "Year Founded",
      "founded",
      "Founded",
    ]),
  );
}

function pickCompanyType(targetData: DocumentData, eventData?: DocumentData): string {
  return pickText(
    targetData.companyType,
    targetData.organizationType,
    targetData.ownershipType,
    targetData.companyStatus,
    targetData.operatingStatus,
    eventData?.companyType,
    pickNestedText(targetData, [
      "companyEnrichment.companyType",
      "companyEnrichment.organizationType",
      "companyEnrichment.operatingStatus",
      "company.companyType",
      "crunchbase.companyType",
      "crunchbase.operatingStatus",
      "enrichment.companyType",
      "raw.companyType",
      "raw.Company Type",
      "raw.Operating Status",
      "originalRow.companyType",
      "originalRow.Company Type",
      "originalRow.Operating Status",
    ]),
    pickDeepTextByKeys(targetData, [
      "companyType",
      "Company Type",
      "organizationType",
      "ownershipType",
      "operatingStatus",
      "Operating Status",
    ]),
  );
}

function pickCompanyTechStack(targetData: DocumentData, eventData?: DocumentData): string {
  return pickText(
    targetData.techStack,
    targetData.technologies,
    targetData.tools,
    targetData.stack,
    eventData?.techStack,
    pickNestedText(targetData, [
      "companyEnrichment.techStack",
      "companyEnrichment.technologies",
      "company.techStack",
      "enrichment.techStack",
      "raw.techStack",
      "raw.Tech Stack",
      "raw.Technologies",
      "originalRow.techStack",
      "originalRow.Tech Stack",
      "originalRow.Technologies",
    ]),
    pickDeepTextByKeys(targetData, [
      "techStack",
      "Tech Stack",
      "technologies",
      "Technologies",
      "tools",
      "Tools",
    ]),
  );
}

function pickCompanyHiringSignal(targetData: DocumentData, eventData?: DocumentData): string {
  return pickText(
    targetData.hiringSignal,
    targetData.hiringStatus,
    targetData.openRoles,
    targetData.jobsCount,
    targetData.jobOpenings,
    eventData?.hiringSignal,
    pickNestedText(targetData, [
      "companyEnrichment.hiringSignal",
      "companyEnrichment.hiringStatus",
      "companyEnrichment.openRoles",
      "companyEnrichment.jobsCount",
      "company.hiringSignal",
      "company.hiringStatus",
      "enrichment.hiringSignal",
      "raw.hiringSignal",
      "raw.Hiring Signal",
      "raw.Open Roles",
      "originalRow.hiringSignal",
      "originalRow.Hiring Signal",
      "originalRow.Open Roles",
    ]),
    pickDeepTextByKeys(targetData, [
      "hiringSignal",
      "Hiring Signal",
      "hiringStatus",
      "Open Roles",
      "jobsCount",
      "jobOpenings",
    ]),
  );
}

function pickLeadSeniority(targetData: DocumentData, eventData?: DocumentData): string {
  return pickText(
    targetData.seniority,
    targetData.seniorityLevel,
    targetData.level,
    eventData?.seniority,
    pickNestedText(targetData, [
      "lead.seniority",
      "target.seniority",
      "contact.seniority",
      "person.seniority",
      "raw.seniority",
      "raw.Seniority",
      "originalRow.seniority",
      "originalRow.Seniority",
    ]),
    pickDeepTextByKeys(targetData, ["seniority", "Seniority", "seniorityLevel", "level"]),
  );
}

function pickLeadDepartment(targetData: DocumentData, eventData?: DocumentData): string {
  return pickText(
    targetData.department,
    targetData.dept,
    targetData.function,
    eventData?.department,
    pickNestedText(targetData, [
      "lead.department",
      "target.department",
      "contact.department",
      "person.department",
      "raw.department",
      "raw.Department",
      "originalRow.department",
      "originalRow.Department",
    ]),
    pickDeepTextByKeys(targetData, ["department", "Department", "dept", "function"]),
  );
}

function pickLeadRoleType(targetData: DocumentData, eventData?: DocumentData): string {
  return pickText(
    targetData.roleType,
    targetData.buyerRole,
    targetData.persona,
    targetData.decisionMakerType,
    eventData?.roleType,
    pickNestedText(targetData, [
      "lead.roleType",
      "target.roleType",
      "contact.roleType",
      "person.roleType",
      "enrichment.roleType",
      "raw.roleType",
      "raw.Role Type",
      "originalRow.roleType",
      "originalRow.Role Type",
    ]),
    pickDeepTextByKeys(targetData, [
      "roleType",
      "Role Type",
      "buyerRole",
      "persona",
      "decisionMakerType",
    ]),
  );
}

function pickLeadEmailStatus(targetData: DocumentData, eventData?: DocumentData): string {
  return pickText(
    targetData.emailStatus,
    targetData.emailVerificationStatus,
    targetData.verificationStatus,
    eventData?.emailStatus,
    pickNestedText(targetData, [
      "lead.emailStatus",
      "target.emailStatus",
      "contact.emailStatus",
      "email.status",
      "email.verificationStatus",
      "raw.emailStatus",
      "raw.Email Status",
      "originalRow.emailStatus",
      "originalRow.Email Status",
    ]),
    pickDeepTextByKeys(targetData, [
      "emailStatus",
      "Email Status",
      "emailVerificationStatus",
      "verificationStatus",
    ]),
  );
}

function pickLeadProvider(targetData: DocumentData, eventData?: DocumentData): string {
  return pickText(
    targetData.sourceProvider,
    targetData.provider,
    targetData.emailProvider,
    targetData.source,
    targetData.sourceType,
    eventData?.sourceProvider,
    eventData?.provider,
    pickNestedText(targetData, [
      "companyEnrichment.provider",
      "enrichment.provider",
      "lead.provider",
      "target.provider",
      "raw.provider",
      "raw.Provider",
      "originalRow.provider",
      "originalRow.Provider",
    ]),
  );
}

function normalizeRangeFilterText(value: unknown): string {
  return normalizeFilterMatchText(value)
    .replace(/[,+]/g, "")
    .replace(/–/g, "-")
    .replace(/to/g, "-")
    .replace(/employees?/g, "")
    .replace(/people/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function parseLeadMoneyAmount(value: unknown): number | null {
  const text = asText(value).toLowerCase();
  if (!text) return null;

  const match = text.replace(/,/g, "").match(/([0-9]+(?:\.[0-9]+)?)/);
  if (!match) return null;

  let amount = Number(match[1]);
  if (!Number.isFinite(amount)) return null;

  if (text.includes("b")) amount *= 1_000_000_000;
  else if (text.includes("m")) amount *= 1_000_000;
  else if (text.includes("k")) amount *= 1_000;

  return amount;
}

function moneyMatchesRange(value: unknown, range: string): boolean {
  const text = normalizeRangeFilterText(value);
  const amount = parseLeadMoneyAmount(value);

  if (range === "missing") return !text;
  if (!text) return false;

  if (text.includes(normalizeRangeFilterText(range))) return true;

  if (range === "less_than_1m") return amount !== null && amount < 1_000_000;
  if (range === "1m_10m") return amount !== null && amount >= 1_000_000 && amount < 10_000_000;
  if (range === "10m_50m") return amount !== null && amount >= 10_000_000 && amount < 50_000_000;
  if (range === "50m_100m") return amount !== null && amount >= 50_000_000 && amount < 100_000_000;
  if (range === "100m_500m") return amount !== null && amount >= 100_000_000 && amount < 500_000_000;
  if (range === "500m_plus") return amount !== null && amount >= 500_000_000;

  return leadTextIncludesValue(text, range);
}

function headcountMatchesRange(value: unknown, range: string): boolean {
  const text = normalizeRangeFilterText(value);

  if (range === "missing") return !text;
  if (!text) return false;

  const normalizedRange = normalizeRangeFilterText(range);
  if (text.includes(normalizedRange)) return true;

  const numbers = text.match(/\d+/g)?.map((item) => Number(item)) || [];
  const largest = numbers.length ? Math.max(...numbers) : null;

  if (largest === null || !Number.isFinite(largest)) {
    return leadTextIncludesValue(text, range);
  }

  if (range === "1-10") return largest <= 10;
  if (range === "11-50") return largest >= 11 && largest <= 50;
  if (range === "51-200") return largest >= 51 && largest <= 200;
  if (range === "201-500") return largest >= 201 && largest <= 500;
  if (range === "501-1000") return largest >= 501 && largest <= 1000;
  if (range === "1001-5000") return largest >= 1001 && largest <= 5000;
  if (range === "5001-10000") return largest >= 5001 && largest <= 10000;
  if (range === "10000+") return largest >= 10000;

  return leadTextIncludesValue(text, range);
}

function foundedYearMatches(value: unknown, filterValue: string): boolean {
  const text = asText(value);

  if (filterValue === "missing") return !text;
  if (!text) return false;

  const year = Number(text.match(/\d{4}/)?.[0]);
  const minYear = Number(filterValue);

  if (Number.isFinite(year) && Number.isFinite(minYear)) {
    return year >= minYear;
  }

  return leadTextIncludesValue(text, filterValue);
}

function hashCategoryTag(value: string) {
  let hash = 0;
  const key = value.trim().toLowerCase();

  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) >>> 0;
  }

  return hash;
}

function getCategoryTagColor(tag: string) {
  return CATEGORY_TAG_COLORS[
    hashCategoryTag(tag) % CATEGORY_TAG_COLORS.length
  ];
}

function getEmployeeRangeColor(value: string) {
  const clean = cleanString(value);

  return (
    EMPLOYEE_RANGE_COLORS.find((item) => item.match.test(clean)) ||
    EMPLOYEE_RANGE_COLORS[0]
  );
}

function splitCategoryTags(value?: string) {
  const raw = cleanString(value);

  if (!raw) return [];

  return Array.from(
    new Map(
      raw
        .split(/[,;|/]+/)
        .map((tag) => tag.trim())
        .filter(Boolean)
        .map((tag) => [tag.toLowerCase(), tag]),
    ).values(),
  );
}

function getCompanyCategoryTags(value?: string) {
  return splitCategoryTags(value)
    .map((tag) => tag.trim())
    .filter(Boolean)
    .filter((tag) => !isRoleLikeCategory(tag));
}

function normalizeLeadStatusText(value: unknown) {
  return asText(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function getLeadComputedStatus(params: {
  row: MentionRow;
  leadMeta?: LeadMeta;
  followUpStatus?: FollowUpStatus | null;
  dateContacted?: string;
  email?: string;
  phone?: string;
  linkedinUrl?: string;
}): LeadComputedStatus {
  const {
    row,
    leadMeta,
    followUpStatus,
    dateContacted,
    email,
    phone,
    linkedinUrl,
  } = params;

  const sequenceStatus = normalizeLeadStatusText(leadMeta?.sequenceStatus);
  const outreachStatus = normalizeLeadStatusText(leadMeta?.outreachStatus);
  const aiStatus = normalizeLeadStatusText(leadMeta?.aiStatus);
  const savedStatus = normalizeLeadStatusText(leadMeta?.status || followUpStatus);
  const statusText = [sequenceStatus, outreachStatus, aiStatus, savedStatus]
    .filter(Boolean)
    .join(" ");

  const hasContact = Boolean(email || phone || linkedinUrl);
  const wasReachedOut = Boolean(dateContacted) || savedStatus === "reached_out";

  if (leadMeta?.deleted || statusText.includes("not_fit")) {
    return "Not fit";
  }

  if (
    savedStatus === "became_client" ||
    statusText.includes("became_client") ||
    statusText.includes("converted") ||
    row.status === "Paid" ||
    row.status === "Signed up"
  ) {
    return "Became client";
  }

  if (
    statusText.includes("booked") ||
    statusText.includes("meeting") ||
    statusText.includes("call_booked")
  ) {
    return "Booked";
  }

  if (
    savedStatus === "in_conversation" ||
    statusText.includes("interested") ||
    statusText.includes("positive_reply") ||
    statusText.includes("conversation")
  ) {
    return "Interested";
  }

  if (
    savedStatus === "replied" ||
    statusText.includes("replied") ||
    statusText.includes("reply") ||
    statusText.includes("responded")
  ) {
    return "Replied";
  }

  if (statusText.includes("paused")) {
    return "Paused";
  }

  if (
    statusText.includes("running") ||
    statusText.includes("sending") ||
    statusText.includes("sent") ||
    statusText.includes("reaching_out") ||
    statusText.includes("contacted") ||
    wasReachedOut ||
    row.status === "Clicked" ||
    row.status === "Visited" ||
    row.status === "Pricing" ||
    row.status === "Started"
  ) {
    return "AI reaching out";
  }

  if (statusText.includes("scheduled")) {
    return "Scheduled";
  }

  if (
    statusText.includes("draft_ready") ||
    statusText.includes("drafted") ||
    statusText.includes("draft") ||
    statusText.includes("sequence_ready")
  ) {
    return "AI draft ready";
  }

  if (hasContact) return "Ready to contact";

  return "Needs contact";
}

function buildDefaultNextStep(params: {
  status: MentionStatus;
  email?: string;
  phone?: string;
  linkedinUrl?: string;
}) {
  const { status, email, phone, linkedinUrl } = params;

  if (status === "Paid" || status === "Signed up") return "Convert to client";
  if (status === "Started" || status === "Pricing") return "Follow up today";
  if (status === "Visited" || status === "Clicked") return "Send follow-up";
  if (email) return "Send first email";
  if (phone) return "Call";
  if (linkedinUrl) return "Send connection request";

  return "Find email";
}
function parseLeadNumber(value?: string): number {
  const clean = cleanString(value).toLowerCase();
  if (!clean) return -1;

  const multipliers: Record<string, number> = { k: 1000, m: 1000000 };
  const matches = Array.from(clean.matchAll(/(\d+(?:\.\d+)?)(\s*[km])?/g));

  if (matches.length === 0) return -1;

  const values = matches.map((match) => {
    const rawNumber = Number(match[1]);
    const suffix = String(match[2] || "").trim();
    return rawNumber * (multipliers[suffix] || 1);
  });

  return Math.max(...values);
}

function compareLeadSortValues(a: string | number, b: string | number) {
  if (typeof a === "number" || typeof b === "number") {
    return Number(a) - Number(b);
  }

  return String(a).localeCompare(String(b), undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

function normalizeFilterMatchText(value: unknown) {
  return asText(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function leadDateIsAfterRelativeDays(timestampMs: number, daysText: string) {
  const days = Number(daysText);
  if (!Number.isFinite(days) || !timestampMs) return true;

  return timestampMs >= Date.now() - days * 24 * HOUR_MS;
}

function leadTextIncludesValue(source: string, value: string) {
  const sourceText = normalizeFilterMatchText(source);
  const valueText = normalizeFilterMatchText(value);

  if (!valueText) return true;
  if (!sourceText) return false;

  return sourceText.includes(valueText);
}

function FitScoreBadge({ value }: { value?: string }) {
  const clean = cleanString(value);

  if (!clean) {
    return <span className="text-sm text-zinc-400">—</span>;
  }

  return (
    <span className="inline-flex h-6 min-w-[34px] items-center justify-center rounded-full border border-zinc-200 bg-white px-2 text-xs font-semibold text-zinc-700">
      {clean}
    </span>
  );
}

function CategoryTag({ label }: { label: string }) {
  const color = getCategoryTagColor(label);

  return (
    <span
      className="inline-flex h-[22px] max-w-[135px] shrink-0 items-center rounded-[5px] px-2 text-[12px] font-medium leading-none"
      style={{
        backgroundColor: color.bg,
        color: color.text,
      }}
      title={label}
    >
      <span className="truncate">{label}</span>
    </span>
  );
}

function CategoryCell({ value }: { value?: string }) {
  const tags = getCompanyCategoryTags(value);

  if (tags.length === 0) {
    return <span className="text-sm text-zinc-400">—</span>;
  }

  return (
    <div className="flex min-w-0 flex-nowrap items-center gap-1.5 overflow-hidden">
      {tags.map((tag) => (
        <CategoryTag key={`${tag.toLowerCase()}-${tag}`} label={tag} />
      ))}
    </div>
  );
}

function EmployeeRangeBadge({ value }: { value?: string }) {
  const clean = cleanString(value);

  if (!clean) {
    return <span className="text-sm text-zinc-400">Employees</span>;
  }

  const color = getEmployeeRangeColor(clean);

  return (
    <span
      className="inline-flex h-[22px] max-w-[120px] items-center rounded-[5px] px-2 text-[12px] font-medium leading-none"
      style={{
        backgroundColor: color.bg,
        color: color.text,
      }}
      title={clean}
    >
      <span className="truncate">{clean}</span>
    </span>
  );
}

function inferCountryCodeFromLocation(value?: string) {
  const text = cleanString(value).toLowerCase();

  if (!text || text === "location") return "";

  const rules: Array<{ code: string; matches: string[] }> = [
    { code: "us", matches: ["united states", "usa", "u.s.", "u.s.a", " us", ", us"] },
    { code: "de", matches: ["germany", "deutschland", " de", ", de"] },
    { code: "gb", matches: ["united kingdom", "great britain", "england", "london", " uk", ", uk", " gb", ", gb"] },
    { code: "fr", matches: ["france", "paris", " fr", ", fr"] },
    { code: "ca", matches: ["canada", "toronto", "vancouver", " ca", ", ca"] },
    { code: "in", matches: ["india", "bangalore", "mumbai", "delhi", " in", ", in"] },
    { code: "ae", matches: ["united arab emirates", "dubai", " ae", ", ae"] },
    { code: "jp", matches: ["japan", "tokyo", " jp", ", jp"] },
    { code: "sn", matches: ["senegal", "dakar", " sn", ", sn"] },
    { code: "ng", matches: ["nigeria", "lagos", " ng", ", ng"] },
    { code: "pt", matches: ["portugal", "lisbon", " pt", ", pt"] },
    { code: "ie", matches: ["ireland", "dublin", " ie", ", ie"] },
    { code: "it", matches: ["italy", "milan", "rome", " it", ", it"] },
  ];

  const padded = ` ${text} `;

  for (const rule of rules) {
    if (rule.matches.some((match) => padded.includes(match))) {
      return rule.code;
    }
  }

  return "";
}

function shortLocationLabel(value?: string) {
  const clean = cleanString(value);

  if (!clean || clean.toLowerCase() === "location") return "";

  const parts = clean
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

  const countryCode = inferCountryCodeFromLocation(clean).toUpperCase();

  if (parts.length === 0) return clean;

  const city = parts[0] || "";

  if (!countryCode) {
    return parts.slice(0, 2).join(", ") || clean;
  }

  if (!city) return countryCode;

  return `${city}, ${countryCode}`;
}

function LocationCell({ value }: { value?: string }) {
  const clean = cleanString(value);
  const countryCode = inferCountryCodeFromLocation(clean);
  const label = shortLocationLabel(clean);

  if (!label) {
    return <span className="text-sm text-zinc-400">Location</span>;
  }

  return (
    <span className="inline-flex min-w-0 items-center gap-2 text-sm font-medium text-zinc-700" title={clean}>
      {countryCode ? (
        <img
          src={`https://hatscripts.github.io/circle-flags/flags/${countryCode}.svg`}
          alt={countryCode.toUpperCase()}
          className="h-4 w-4 shrink-0 rounded-full object-cover"
          loading="lazy"
          decoding="async"
        />
      ) : null}
      <span className="truncate">{label}</span>
    </span>
  );
}

function normalizeContactType(value?: string): "lead" | "client" | "partner" | "prospect" | "churned" {
  const raw = cleanString(value).toLowerCase().replace(/[^a-z0-9]+/g, "_");

  if (raw.includes("client") || raw.includes("customer")) return "client";
  if (raw.includes("partner")) return "partner";
  if (raw.includes("prospect")) return "prospect";
  if (raw.includes("churn")) return "churned";

  return "lead";
}

function ContactTypeBadge({ type }: { type?: string }) {
  const normalized = normalizeContactType(type);
  const tone: Record<
    ReturnType<typeof normalizeContactType>,
    { bg: string; text: string; label: string }
  > = {
    lead: { bg: "#CFE1FF", text: "#274D80", label: "Lead" },
    client: { bg: "#B9DFAE", text: "#2E6133", label: "Client" },
    partner: { bg: "#F0C9A8", text: "#754628", label: "Partner" },
    prospect: { bg: "#D9C3EF", text: "#56356F", label: "Prospect" },
    churned: { bg: "#ECECF1", text: "#4E5563", label: "Churned" },
  };

  const style = tone[normalized];

  return (
    <span
      className="inline-flex h-[22px] max-w-[120px] items-center rounded-[5px] px-2 text-[12px] font-medium leading-none"
      style={{ backgroundColor: style.bg, color: style.text }}
      title={style.label}
    >
      <span className="truncate">{style.label}</span>
    </span>
  );
}

function PaymentStatusBadge({ status }: { status?: string }) {
  const clean = cleanString(status) || "Draft";
  const key = clean.toLowerCase();
  const style = key.includes("paid") && !key.includes("unpaid")
    ? { bg: "#D9EBDD", text: "#2F684A" }
    : key.includes("overdue") || key.includes("failed")
      ? { bg: "#F0D5D1", text: "#86483F" }
      : key.includes("unpaid") || key.includes("open")
        ? { bg: "#F0D7BE", text: "#74462A" }
        : { bg: "#F4F4F2", text: "#77736C" };

  return (
    <span
      className="inline-flex h-6 max-w-[120px] items-center rounded-full px-2.5 text-[12px] font-medium"
      style={{ backgroundColor: style.bg, color: style.text }}
      title={clean}
    >
      <span className="truncate">{clean}</span>
    </span>
  );
}

function normalizeExternalHref(value?: string, fallbackProtocol = "https://") {
  const clean = cleanString(value);
  if (!clean) return "";
  if (/^https?:\/\//i.test(clean)) return clean;
  return `${fallbackProtocol}${clean.replace(/^\/+/, "")}`;
}

function normalizeLinkedInHref(value?: string) {
  const clean = cleanString(value)
    .replace(/^https?:\/\/localhost:\d+\//i, "")
    .replace(/^\/+/, "")
    .trim();

  if (!clean) return "";

  const linkedinMatch = clean.match(
    /^(?:https?:\/\/)?(?:www\.)?linkedin\.com\/(.+)$/i,
  );

  if (linkedinMatch?.[1]) {
    return `https://www.linkedin.com/${linkedinMatch[1].replace(/^\/+/, "")}`;
  }

  if (/^https?:\/\//i.test(clean)) return clean;

  const withoutAt = clean.replace(/^@+/, "");
  const lower = withoutAt.toLowerCase();

  if (lower.startsWith("/in/")) {
    return `https://www.linkedin.com${withoutAt}`;
  }

  if (lower.startsWith("in/")) {
    return `https://www.linkedin.com/${withoutAt}`;
  }

  if (!withoutAt.includes(".") && !withoutAt.includes("/")) {
    return `https://www.linkedin.com/in/${withoutAt}`;
  }

  return `https://${withoutAt}`;
}

function normalizeEmailHref(value?: string) {
  const clean = cleanString(value);
  if (!clean || !clean.includes("@")) return "";
  return `mailto:${clean}`;
}

function LinkValueCell({
  value,
  href,
  placeholder,
  icon,
  onCommit,
  disabled,
  selected,
  autoFocus,
}: {
  value: string;
  href?: string;
  placeholder: string;
  icon?: React.ReactNode;
  onCommit: (value: string) => void;
  disabled?: boolean;
  selected?: boolean;
  autoFocus?: boolean;
}) {
  if (selected) {
    return (
      <div className="flex min-w-0 items-center gap-2">
        {icon ? <span className="shrink-0">{icon}</span> : null}
        <div className="min-w-0 flex-1">
          <LeadInlineField
            value={value}
            placeholder={placeholder}
            autoFocus={autoFocus}
            disabled={disabled}
            tone="link"
            onCommit={onCommit}
          />
        </div>
      </div>
    );
  }

  if (!value) return <span className="text-sm text-zinc-400">{placeholder}</span>;

  const content = (
    <>
      {icon ? <span className="shrink-0">{icon}</span> : null}
      <span className="min-w-0 flex-1 truncate">{value}</span>
    </>
  );

  if (!href) {
    return <div className="flex min-w-0 items-center gap-2 text-sm font-medium text-[#315BEF]">{content}</div>;
  }

  return (
    <a
      href={href}
      target={href.startsWith("mailto:") ? undefined : "_blank"}
      rel={href.startsWith("mailto:") ? undefined : "noreferrer"}
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      className="flex min-w-0 items-center gap-2 text-sm font-medium text-[#315BEF] transition hover:text-[#2448D8] hover:underline"
      title={value}
    >
      {content}
    </a>
  );
}
function LeadComputedStatusBadge({
  status,
}: {
  status: LeadComputedStatus;
}) {
  const tone: Record<LeadComputedStatus, { bg: string; text: string }> = {
    New: { bg: "#ECECF1", text: "#5F626A" },
    "Needs contact": { bg: "#F0C9A8", text: "#6D482B" },
    "Ready to contact": { bg: "#CFE1FF", text: "#31527D" },
    "AI draft ready": { bg: "#D9C3EF", text: "#5A3E78" },
    Scheduled: { bg: "#EADFA3", text: "#5E5429" },
    "AI reaching out": { bg: "#D9C3EF", text: "#5A3E78" },
    Paused: { bg: "#ECECF1", text: "#5F626A" },
    Replied: { bg: "#C9E9DD", text: "#2F5D52" },
    Interested: { bg: "#B9DFAE", text: "#315A2B" },
    Booked: { bg: "#D9C3EF", text: "#5A3E78" },
    "Became client": { bg: "#D9C3EF", text: "#5A3E78" },
    "Not fit": { bg: "#ECECF1", text: "#5F626A" },
  };

  const style = tone[status] || tone.New;

  return (
    <span
      className="inline-flex h-[22px] max-w-[150px] items-center rounded-[5px] px-2 text-[12px] font-medium leading-none"
      style={{
        backgroundColor: style.bg,
        color: style.text,
      }}
      title={status}
    >
      <span className="truncate">{status}</span>
    </span>
  );
}
function ContactMethodPill({
  label,
  icon,
  href,
}: {
  label: string;
  icon?: React.ReactNode;
  href?: string;
}) {
  const className = "inline-flex h-6 max-w-[125px] items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-2 text-[12px] font-medium text-zinc-600 transition hover:border-[#C9C2FF] hover:text-[#315BEF]";
  const content = (
    <>
      {icon ? (
        <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
          {icon}
        </span>
      ) : null}
      <span className="truncate">{label}</span>
    </>
  );

  if (href) {
    return (
      <a
        href={href}
        target={href.startsWith("mailto:") ? undefined : "_blank"}
        rel={href.startsWith("mailto:") ? undefined : "noreferrer"}
        className={className}
        title={label}
        onClick={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
      >
        {content}
      </a>
    );
  }

  return <span className={className}>{content}</span>;
}

function ContactAvailabilityCell({
  email,
  phone,
  linkedinUrl,
  website,
}: {
  email?: string;
  phone?: string;
  linkedinUrl?: string;
  website?: string;
}) {
  const methods: Array<{
    key: string;
    label: string;
    icon?: React.ReactNode;
    href?: string;
  }> = [];

  if (email) {
    methods.push({
      key: "email",
      label: "Email",
      href: normalizeEmailHref(email),
      icon: <SourceLogoMark label="Gmail" domain="gmail.com" size={14} />,
    });
  }

  if (phone) {
    methods.push({
      key: "phone",
      label: "Phone",
    });
  }

  if (linkedinUrl) {
    methods.push({
      key: "linkedin",
      label: "LinkedIn",
      href: normalizeLinkedInHref(linkedinUrl),
      icon: (
        <SourceLogoMark label="LinkedIn" domain="linkedin.com" size={14} />
      ),
    });
  }

  if (methods.length === 0 && website) {
    methods.push({
      key: "website",
      label: "Website",
      href: normalizeExternalHref(website),
      icon: <WebsiteLogoIcon website={website} size={14} />,
    });
  }

  if (methods.length === 0) {
    return <span className="text-sm text-zinc-400">Missing</span>;
  }

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      {methods.slice(0, 3).map((method) => (
        <ContactMethodPill
          key={method.key}
          label={method.label}
          icon={method.icon}
          href={method.href}
        />
      ))}
    </div>
  );
}

function buildTargetLeadRow({
  campaignId,
  targetId,
  targetData,
  campaignData,
  events,
  scopeQuery,
}: {
  campaignId: string;
  targetId: string;
  targetData: DocumentData;
  campaignData?: DocumentData;
  events: TargetEventDoc[];
  scopeQuery: string;
}): MentionRow {
  const nonNoiseEvents = events.filter((event) => !isNoiseEvent(event.data));
  const latestEvent = [...nonNoiseEvents].sort(
    (a, b) => b.timestampMs - a.timestampMs,
  )[0];

  const { status, latestEventMs } = getBestStatus(targetData, nonNoiseEvents);

  const sourceMeta = getSourceMeta(targetData, campaignData, latestEvent?.data);
  const campaignName = getCampaignName(
    campaignData,
    targetData,
    latestEvent?.data,
  );
  const leadName = getLeadLabel(targetData, latestEvent?.data, campaignData);
  const { companyName, companyDomain } = getCompanyFromData(targetData);

  const page = getPageFromTargetOrEvent(targetData, latestEvent?.data);
  const category = pickLeadCategory(targetData, latestEvent?.data, campaignData);
  const location = pickLeadLocation(targetData, latestEvent?.data);
  const website = pickLeadWebsite(targetData, latestEvent?.data);
  const companyEmployees = pickCompanyEmployees(targetData, latestEvent?.data);
  const position = pickLeadPosition(targetData, latestEvent?.data);
  const email = pickLeadEmail(targetData, latestEvent?.data);
  const phone = pickLeadPhone(targetData, latestEvent?.data);
  const linkedinUrl = pickLeadLinkedIn(targetData, latestEvent?.data);
  const fitScore = pickLeadFitScore(targetData);
  const revenueEstimate = pickCompanyRevenueEstimate(targetData, latestEvent?.data);
  const fundingStage = pickCompanyFundingStage(targetData, latestEvent?.data);
  const lastFunding = pickCompanyLastFunding(targetData, latestEvent?.data);
  const totalFunding = pickCompanyTotalFunding(targetData, latestEvent?.data);
  const foundedYear = pickCompanyFoundedYear(targetData, latestEvent?.data);
  const companyType = pickCompanyType(targetData, latestEvent?.data);
  const techStack = pickCompanyTechStack(targetData, latestEvent?.data);
  const hiringSignal = pickCompanyHiringSignal(targetData, latestEvent?.data);
  const seniority = pickLeadSeniority(targetData, latestEvent?.data);
  const department = pickLeadDepartment(targetData, latestEvent?.data);
  const roleType = pickLeadRoleType(targetData, latestEvent?.data);
  const emailStatus = pickLeadEmailStatus(targetData, latestEvent?.data);
  const provider = pickLeadProvider(targetData, latestEvent?.data);
  const contactType =
    cleanString(
      targetData.contactType ||
        targetData.type ||
        targetData.lifecycleStage ||
        campaignData?.contactType ||
        campaignData?.type,
    ) || "lead";
  const revenue = pickText(
    revenueEstimate,
    targetData.revenue,
    targetData.mrrRevenue,
    targetData.monthlyRevenue,
    targetData.arr,
    targetData.dealValue,
    targetData.value,
    campaignData?.revenue,
  );
  const paymentStatus =
    pickText(
      targetData.paymentStatus,
      targetData.payment_status,
      targetData.invoiceStatus,
      targetData.billingStatus,
      campaignData?.paymentStatus,
    ) || "Draft";

  const targetActivityMs = readTimestampMs(
    targetData,
    [
      "lastSeenAt",
      "lastSeen",
      "lastActivityAt",
      "lastEventAt",
      "lastVisitedAt",
      "visitedAt",
      "pricingViewedAt",
      "signedUpAt",
      "paidAt",
      "clickedAt",
      "lastClickedAt",
    ],
    0,
  );

  const hasRealActivity =
    status !== "Not visited" || latestEventMs > 0 || targetActivityMs > 0;

  const lastSeenMs = hasRealActivity
    ? Math.max(latestEventMs, targetActivityMs)
    : 0;

  const timestampMs =
    lastSeenMs ||
    readCreatedTimestampMs(
      targetData,
      `campaign:${campaignId}:target:${targetId}:created`,
    );

  const href = `/campaigns/targeted/${campaignId}/${targetId}`;

  return createMentionRow({
    id: `campaign:${campaignId}:target:${targetId}`,
    title: buildEventTitle(status, leadName),
    description: buildEventDescription({
      status,
      campaignName,
      page,
      source: sourceMeta.label,
    }),
    leadName,
    campaignName,
    source: sourceMeta.label,
    sourceKey: sourceMeta.key,
    type: "campaign",
    status,
    timestampMs,
    lastSeenMs,
    impact: STATUS_RANK[status],
    logoDomain: sourceMeta.domain,
    href: appendScopeToHref(href, scopeQuery),
    avatarSeed: targetId,
    companyName: companyName || undefined,
    companyDomain: companyDomain || undefined,
    companyEmployees: companyEmployees || undefined,
    position: position || undefined,
    category: category || undefined,
    location: location || undefined,
    website: website || undefined,
    email: email || undefined,
    phone: phone || undefined,
    linkedinUrl: linkedinUrl || undefined,
    fitScore: fitScore || undefined,
    contactType,
    revenue: revenue || undefined,
    paymentStatus,
    revenueEstimate: revenueEstimate || revenue || undefined,
    fundingStage: fundingStage || undefined,
    lastFunding: lastFunding || fundingStage || undefined,
    totalFunding: totalFunding || undefined,
    foundedYear: foundedYear || undefined,
    companyLocation: location || undefined,
    companyType: companyType || undefined,
    techStack: techStack || undefined,
    hiringSignal: hiringSignal || undefined,
    seniority: seniority || undefined,
    department: department || undefined,
    roleType: roleType || undefined,
    emailStatus: emailStatus || undefined,
    provider: provider || undefined,
    nextStep: buildDefaultNextStep({
      status,
      email,
      phone,
      linkedinUrl,
    }),
  });
}

function buildProjectLeadRow({
  leadId,
  leadData,
  scopeQuery,
}: {
  leadId: string;
  leadData: DocumentData;
  scopeQuery: string;
}): MentionRow {
  const sourceMeta = sourceMetaFromText(
    pickText(
      leadData.source,
      leadData.sourceType,
      leadData.emailProvider,
      leadData.importSource,
      "hunter",
    ),
  );

  const companyName = pickText(
    leadData.companyName,
    leadData.company,
    leadData.organization,
    leadData.businessName,
    pickDeepTextByKeys(leadData, [
      "companyName",
      "Company Name",
      "company",
      "Company",
      "organization",
    ]),
  );

  const companyDomain = resolveCompanyDomain(
    companyName,
    pickText(
      leadData.companyDomain,
      leadData.domain,
      leadData.website,
      leadData.websiteUrl,
      leadData.companyWebsite,
      leadData.email,
      leadData.workEmail,
    ),
  );

  const fullNameFromParts = [leadData.firstName, leadData.lastName]
    .map(asText)
    .filter(Boolean)
    .join(" ");

  const leadName =
    pickCleanLeadLabel(
      leadData.fullName,
      leadData.personName,
      leadData.name,
      leadData.leadName,
      leadData.contactName,
      fullNameFromParts,
      leadData.email,
      leadData.workEmail,
    ) || "Lead";

  const email = pickLeadEmail(leadData);
  const phone = pickLeadPhone(leadData);
  const linkedinUrl = pickLeadLinkedIn(leadData);
  const website = pickLeadWebsite(leadData);
  const position = pickLeadPosition(leadData);
  const companyEmployees = pickCompanyEmployees(leadData);
  const category = pickLeadCategory(leadData);
  const location = pickLeadLocation(leadData);
  const fitScore = pickLeadFitScore(leadData);
  const revenueEstimate = pickCompanyRevenueEstimate(leadData);
  const fundingStage = pickCompanyFundingStage(leadData);
  const lastFunding = pickCompanyLastFunding(leadData);
  const totalFunding = pickCompanyTotalFunding(leadData);
  const foundedYear = pickCompanyFoundedYear(leadData);
  const companyType = pickCompanyType(leadData);
  const techStack = pickCompanyTechStack(leadData);
  const hiringSignal = pickCompanyHiringSignal(leadData);
  const seniority = pickLeadSeniority(leadData);
  const department = pickLeadDepartment(leadData);
  const roleType = pickLeadRoleType(leadData);
  const emailStatus = pickLeadEmailStatus(leadData);
  const provider = pickLeadProvider(leadData);
  const contactType = cleanString(leadData.contactType || leadData.type || leadData.lifecycleStage) || "lead";
  const revenue = revenueEstimate || cleanString(leadData.revenue || leadData.mrrRevenue || leadData.monthlyRevenue || leadData.value || "");
  const paymentStatus = cleanString(leadData.paymentStatus || leadData.paymentState || leadData.billingStatus || "Draft");

  const timestampMs = readTimestampMs(
    leadData,
    [
      "createdAt",
      "emailFoundAt",
      "emailLastCheckedAt",
      "updatedAt",
      "addedAt",
      "importedAt",
    ],
    getStableFallbackTimestamp(`lead:${leadId}:created`),
  );

  const lastSeenMs = readTimestampMs(
    leadData,
    [
      "lastSeenAt",
      "lastSeen",
      "lastActivityAt",
      "lastEventAt",
      "updatedAt",
      "emailLastCheckedAt",
    ],
    0,
  );

  const status: MentionStatus = "Not visited";
  const href = appendScopeToHref(`/leads/${leadId}`, scopeQuery);

  return createMentionRow({
    id: `lead:${leadId}`,
    title: `${leadName} is ready to contact`,
    description: `${companyName || "Lead"} · saved from ${sourceMeta.label}`,
    leadName,
    campaignName: "Leads",
    source: sourceMeta.label,
    sourceKey: sourceMeta.key,
    type: "lead",
    status,
    timestampMs,
    lastSeenMs,
    impact: email ? 2 : 0,
    logoDomain: companyDomain || sourceMeta.domain,
    href,
    avatarSeed: leadId,
    companyName: companyName || undefined,
    companyDomain: companyDomain || undefined,
    companyEmployees: companyEmployees || undefined,
    position: position || undefined,
    category: category || undefined,
    location: location || undefined,
    website: website || undefined,
    email: email || undefined,
    phone: phone || undefined,
    linkedinUrl: linkedinUrl || undefined,
    fitScore: fitScore || undefined,
    contactType,
    revenue: revenue || undefined,
    paymentStatus,
    revenueEstimate: revenueEstimate || revenue || undefined,
    fundingStage: fundingStage || undefined,
    lastFunding: lastFunding || fundingStage || undefined,
    totalFunding: totalFunding || undefined,
    foundedYear: foundedYear || undefined,
    companyLocation: location || undefined,
    companyType: companyType || undefined,
    techStack: techStack || undefined,
    hiringSignal: hiringSignal || undefined,
    seniority: seniority || undefined,
    department: department || undefined,
    roleType: roleType || undefined,
    emailStatus: emailStatus || undefined,
    provider: provider || undefined,
    nextStep: buildDefaultNextStep({
      status,
      email,
      phone,
      linkedinUrl,
    }),
  });
}

function getDisplayLeadName(row: MentionRow): string {
  const direct = cleanLeadLabel(row.leadName);
  if (direct) return direct;

  const cleaned = row.title
    .replace(/^Someone from\s+/i, "")
    .replace(/\s+opened your website$/i, "")
    .replace(/\s+visited your website$/i, "")
    .replace(/\s+opened your campaign link$/i, "")
    .replace(/\s+clicked on your website$/i, "")
    .replace(/\s+became a paying customer$/i, "")
    .replace(/\s+signed up$/i, "")
    .replace(/\s+started signup$/i, "")
    .replace(/\s+reached pricing$/i, "")
    .replace(/\s+is in your lead list$/i, "")
    .trim();

  const safeCleaned = cleanLeadLabel(cleaned);
  if (safeCleaned) return safeCleaned;

  return "Lead";
}

function getDisplayCampaignName(row: MentionRow): string {
  if (row.campaignName) return row.campaignName;

  const firstDescriptionPart = row.description.split("·")[0]?.trim();

  if (
    firstDescriptionPart &&
    firstDescriptionPart !== row.source &&
    firstDescriptionPart !== row.companyName
  ) {
    return firstDescriptionPart;
  }

  return "Campaign";
}

function sourceToFilterValue(
  sourceKey: MentionRow["sourceKey"],
): SourceFilter | string {
  return sourceKey || "website";
}

function brandfetchIcon(domain: string) {
  return `https://cdn.brandfetch.io/domain/${domain}/w/400/h/400/icon?c=${BRANDFETCH_KEY}`;
}

function normalizeSourceLabel(
  source?: string,
  sourcePlatform?: string,
  sourceSlug?: string,
): string {
  const raw = source || sourcePlatform || sourceSlug || "";
  const lower = raw.trim().toLowerCase();

  if (!raw) return "Direct";
  if (lower === "manual") return "Manual";
  if (lower === "csv") return "CSV";
  if (lower === "direct") return "Direct";
  if (lower === "google_maps" || lower === "google maps") return "Google Maps";
  if (lower === "google") return "Google";
  if (lower === "reddit") return "Reddit";
  if (lower === "linkedin") return "LinkedIn";
  if (lower === "instagram") return "Instagram";
  if (lower === "facebook") return "Facebook";
  if (lower === "youtube") return "YouTube";
  if (lower === "tiktok") return "TikTok";
  if (lower === "x") return "X";
  if (lower === "twitter") return "X";
  if (lower === "email") return "Email";
  if (lower === "whatsapp") return "WhatsApp";
  if (lower === "slack") return "Slack";
  if (lower === "discord") return "Discord";
  if (lower === "apollo") return "Apollo";
  if (lower === "clay") return "Clay";
  if (lower === "lusha") return "Lusha";
  if (lower === "hubspot") return "HubSpot";
  if (lower === "bantico") return "Bantico";

  return raw;
}

function getSourceLogoDomain(source?: string): string {
  const lower = String(source || "").trim().toLowerCase();

  if (!lower || lower === "manual" || lower === "direct") return "";
  if (lower.includes("csv")) return "";
  if (lower.includes("google maps") || lower.includes("google_maps")) return "google.com";
  if (lower.includes("bantico")) return "bantico.com";
  if (lower.includes("apollo")) return "apollo.io";
  if (lower.includes("lusha")) return "lusha.com";
  if (lower.includes("clay")) return "clay.com";
  if (lower.includes("hubspot")) return "hubspot.com";
  if (lower.includes("instantly")) return "instantly.ai";
  if (lower.includes("smartlead")) return "smartlead.ai";
  if (lower.includes("lemlist")) return "lemlist.com";
  if (lower.includes("linkedin") || lower.includes("linked in")) {
    return "linkedin.com";
  }
  if (lower.includes("reddit")) return "reddit.com";
  if (lower.includes("google")) return "google.com";
  if (lower.includes("instagram")) return "instagram.com";
  if (lower.includes("facebook") || lower === "meta") return "facebook.com";
  if (lower.includes("youtube")) return "youtube.com";
  if (lower.includes("tiktok") || lower.includes("tik tok")) return "tiktok.com";
  if (lower === "x" || lower.includes("twitter")) return "x.com";
  if (
    lower.includes("email") ||
    lower.includes("gmail") ||
    lower.includes("mail")
  ) {
    return "gmail.com";
  }
  if (lower.includes("whatsapp")) return "whatsapp.com";
  if (lower.includes("slack")) return "slack.com";
  if (lower.includes("discord")) return "discord.com";

  const possibleDomain = lower
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0]
    .split("?")[0]
    .split("#")[0]
    .trim();

  if (possibleDomain.includes(".") && !possibleDomain.includes(" ")) {
    return possibleDomain;
  }

  return "";
}

function SourceLogoIcon({
  source,
  size = 16,
}: {
  source?: string;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);

  const label = normalizeSourceLabel(source);
  const domain = getSourceLogoDomain(source || label);

  useEffect(() => {
    setFailed(false);
  }, [domain, label]);

  if (!domain || failed) {
    return (
      <span
        className="grid shrink-0 place-items-center overflow-hidden rounded-full bg-white text-[var(--fg-3)] ring-1 ring-black/10"
        style={{ width: size, height: size }}
      >
        <ArrowRight size={Math.max(10, size - 5)} strokeWidth={2} />
      </span>
    );
  }

  return (
    <span
      className="grid shrink-0 place-items-center overflow-hidden rounded-full bg-white ring-1 ring-black/10"
      style={{ width: size, height: size }}
    >
      <img
        src={brandfetchIcon(domain)}
        alt=""
        className="block h-full w-full object-contain p-[2px]"
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
      />
    </span>
  );
}

function cleanCompanyNameForLogoDomain(companyName = ""): string {
  return companyName
    .toLowerCase()
    .replace(/\s+(inc|llc|ltd|gmbh|co|corp|group|agency|ug)\.?\s*$/i, "")
    .trim();
}

function guessCompanyLogoDomains(
  companyName = "",
  explicitDomain = "",
): string[] {
  const domains: string[] = [];

  const addDomain = (domain: string) => {
    const cleanDomain = normalizeDomain(domain);

    if (cleanDomain && !domains.includes(cleanDomain)) {
      domains.push(cleanDomain);
    }
  };

  addDomain(explicitDomain);

  const cleanName = cleanCompanyNameForLogoDomain(companyName);
  const compactName = cleanName.replace(/[^a-z0-9]/g, "");

  if (!compactName) return domains;

  if (/ai/i.test(cleanName)) {
    const withoutAi = cleanName.replace(/ai/gi, "").trim();
    const compactWithoutAi = withoutAi.replace(/[^a-z0-9]/g, "");

    if (compactWithoutAi) {
      addDomain(`${compactWithoutAi}.ai`);
      addDomain(`${compactWithoutAi}.com`);
    }
  }

  addDomain(`${compactName}.com`);
  addDomain(`${compactName}.io`);
  addDomain(`${compactName}.ai`);

  return domains;
}

function CompanyLogo({
  companyName,
  fallbackName,
  explicitDomain = "",
  size = 16,
}: {
  companyName: string;
  fallbackName?: string;
  explicitDomain?: string;
  size?: number;
}) {
  const domains = useMemo(
    () => guessCompanyLogoDomains(companyName, explicitDomain),
    [companyName, explicitDomain],
  );

  const normalizedCompanyName = companyName.trim().toLowerCase();
  const [attemptIndex, setAttemptIndex] = useState(0);

  useEffect(() => {
    setAttemptIndex(0);
  }, [domains.join("|"), normalizedCompanyName]);

  if (
    normalizedCompanyName === "apple" ||
    normalizedCompanyName === "apple inc" ||
    normalizedCompanyName.startsWith("apple inc ")
  ) {
    return (
      <span
        className="grid shrink-0 place-items-center overflow-hidden rounded-full bg-white ring-1 ring-black/10"
        style={{ width: size, height: size }}
      >
        <img
          src="https://www.google.com/s2/favicons?domain=apple.com&sz=64"
          alt=""
          width={size}
          height={size}
          className="block h-full w-full object-contain"
          loading="lazy"
          decoding="async"
        />
      </span>
    );
  }

  if (!companyName || domains.length === 0) {
    return (
      <BoringAvatar
        name={fallbackName || companyName || "company"}
        size={size}
      />
    );
  }

  const totalAttempts = domains.length * 2;

  if (attemptIndex >= totalAttempts) {
    return (
      <BoringAvatar
        name={fallbackName || companyName || "company"}
        size={size}
      />
    );
  }

  const domainIndex = Math.floor(attemptIndex / 2);
  const providerIndex = attemptIndex % 2;
  const domain = domains[domainIndex];

  const src =
    providerIndex === 0
      ? `https://www.google.com/s2/favicons?domain=${domain}&sz=64`
      : brandfetchIcon(domain);

  return (
    <span
      className="grid shrink-0 place-items-center overflow-hidden rounded-full bg-white ring-1 ring-black/10"
      style={{ width: size, height: size }}
    >
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        className="block h-full w-full object-contain p-[2px]"
        loading="lazy"
        decoding="async"
        onError={() => {
          setAttemptIndex((currentIndex) => currentIndex + 1);
        }}
      />
    </span>
  );
}

function SourceLogoMark({
  label,
  domain,
  size = 14,
}: {
  label: string;
  domain: string;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [domain, label]);

  if (!domain || failed) {
    return (
      <span
        className="inline-flex shrink-0 items-center justify-center rounded-full bg-[var(--bg-3)] text-[8px] font-semibold text-[var(--fg-3)] ring-1 ring-black/5"
        style={{ width: size, height: size }}
      >
        {label.slice(0, 1).toUpperCase()}
      </span>
    );
  }

  return (
    <span
      className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-white ring-1 ring-black/5"
      style={{ width: size, height: size }}
    >
      <img
        src={brandfetchIcon(domain)}
        alt={label}
        className="block h-full w-full object-contain"
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
      />
    </span>
  );
}

function WebsiteLogoIcon({
  website,
  size = 16,
}: {
  website?: string;
  size?: number;
}) {
  const domain = normalizeDomain(website);
  const [attemptIndex, setAttemptIndex] = useState(0);

  useEffect(() => {
    setAttemptIndex(0);
  }, [domain]);

  if (!domain) {
    return (
      <span
        className="grid shrink-0 place-items-center overflow-hidden rounded-full bg-white text-zinc-400 ring-1 ring-black/10"
        style={{ width: size, height: size }}
      >
        <ArrowRight size={Math.max(10, size - 5)} strokeWidth={2} />
      </span>
    );
  }

  const src =
    attemptIndex === 0
      ? `https://www.google.com/s2/favicons?domain=${domain}&sz=64`
      : brandfetchIcon(domain);

  if (attemptIndex > 1) {
    return (
      <span
        className="inline-flex shrink-0 items-center justify-center rounded-full bg-[var(--bg-3)] text-[8px] font-semibold text-[var(--fg-3)] ring-1 ring-black/5"
        style={{ width: size, height: size }}
      >
        {domain.slice(0, 1).toUpperCase()}
      </span>
    );
  }

  return (
    <span
      className="grid shrink-0 place-items-center overflow-hidden rounded-full bg-white ring-1 ring-black/10"
      style={{ width: size, height: size }}
    >
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        className="block h-full w-full object-contain p-[2px]"
        loading="lazy"
        decoding="async"
        onError={() => setAttemptIndex((currentIndex) => currentIndex + 1)}
      />
    </span>
  );
}

function CompanyCell({
  companyName,
  companyDomain,
}: {
  companyName?: string;
  companyDomain?: string;
}) {
  const name = cleanString(companyName);

  if (!name) {
    return <span className="text-sm text-zinc-400">—</span>;
  }

  return (
    <div className="flex min-w-0 items-center gap-2">
      <CompanyLogo
        companyName={name}
        explicitDomain={companyDomain}
        fallbackName={name}
        size={22}
      />

      <span className="truncate text-sm font-medium text-zinc-700">
        {name}
      </span>
    </div>
  );
}

function BoringAvatar({ name, size = 22 }: { name: string; size?: number }) {
  const reactId = React.useId();
  const hash = [...String(name || "mention")].reduce(
    (acc, char) => acc + char.charCodeAt(0),
    0,
  );

  const variants = [
    {
      bg: "#43BCCD",
      p1: "#2D3047",
      p2: "#FF6B6B",
      t1: "translate(0 0) rotate(256 40 40) scale(1.2)",
      t2: "translate(0 0) rotate(-24 40 40) scale(1.2)",
    },
    {
      bg: "#F86624",
      p1: "#EA3546",
      p2: "#43BCCD",
      t1: "translate(0 0) rotate(352 40 40) scale(1.2)",
      t2: "translate(0 0) rotate(-168 40 40) scale(1.2)",
    },
    {
      bg: "#6BCB77",
      p1: "#4D96FF",
      p2: "#845EC2",
      t1: "translate(0 0) rotate(-304 40 40) scale(1.2)",
      t2: "translate(0 0) rotate(96 40 40) scale(1.2)",
    },
    {
      bg: "#FF6B6B",
      p1: "#FFD93D",
      p2: "#6BCB77",
      t1: "translate(-4 4) rotate(-220 40 40) scale(1.4)",
      t2: "translate(2 -2) rotate(330 40 40) scale(1.4)",
    },
    {
      bg: "#4D96FF",
      p1: "#845EC2",
      p2: "#F9C80E",
      t1: "translate(-6 6) rotate(-166 40 40) scale(1.3)",
      t2: "translate(-5 5) rotate(-69 40 40) scale(1.3)",
    },
    {
      bg: "#845EC2",
      p1: "#F9C80E",
      p2: "#F86624",
      t1: "translate(-4 4) rotate(-348 40 40) scale(1.4)",
      t2: "translate(-2 2) rotate(-162 40 40) scale(1.4)",
    },
    {
      bg: "#4D96FF",
      p1: "#845EC2",
      p2: "#F9C80E",
      t1: "translate(-2 2) rotate(-146 40 40) scale(1.5)",
      t2: "translate(7 -7) rotate(39 40 40) scale(1.5)",
    },
    {
      bg: "#EA3546",
      p1: "#43BCCD",
      p2: "#2D3047",
      t1: "translate(2 2) rotate(234 40 40) scale(1.5)",
      t2: "translate(3 -3) rotate(171 40 40) scale(1.5)",
    },
    {
      bg: "#F9C80E",
      p1: "#4D96FF",
      p2: "#EA3546",
      t1: "translate(-5 3) rotate(118 40 40) scale(1.35)",
      t2: "translate(4 -4) rotate(-72 40 40) scale(1.35)",
    },
    {
      bg: "#2D3047",
      p1: "#43BCCD",
      p2: "#F86624",
      t1: "translate(-3 5) rotate(-288 40 40) scale(1.45)",
      t2: "translate(5 -1) rotate(44 40 40) scale(1.45)",
    },
    {
      bg: "#FFD93D",
      p1: "#FF6B6B",
      p2: "#845EC2",
      t1: "translate(3 3) rotate(205 40 40) scale(1.3)",
      t2: "translate(-4 -2) rotate(-115 40 40) scale(1.3)",
    },
    {
      bg: "#00C2A8",
      p1: "#4D96FF",
      p2: "#F9C80E",
      t1: "translate(-6 2) rotate(310 40 40) scale(1.4)",
      t2: "translate(4 4) rotate(128 40 40) scale(1.4)",
    },
    {
      bg: "#C34A36",
      p1: "#F9C80E",
      p2: "#43BCCD",
      t1: "translate(2 -4) rotate(-42 40 40) scale(1.45)",
      t2: "translate(-3 3) rotate(244 40 40) scale(1.45)",
    },
    {
      bg: "#B5B3F9",
      p1: "#FC00DF",
      p2: "#4D96FF",
      t1: "translate(-4 2) rotate(156 40 40) scale(1.35)",
      t2: "translate(3 -5) rotate(-186 40 40) scale(1.35)",
    },
    {
      bg: "#FC00DF",
      p1: "#F5B8FF",
      p2: "#43BCCD",
      t1: "translate(2 2) rotate(88 40 40) scale(1.4)",
      t2: "translate(-4 4) rotate(-256 40 40) scale(1.4)",
    },
    {
      bg: "#181925",
      p1: "#FC00DF",
      p2: "#F9C80E",
      t1: "translate(-3 4) rotate(-128 40 40) scale(1.45)",
      t2: "translate(4 -4) rotate(214 40 40) scale(1.45)",
    },
  ];

  const variant = variants[hash % variants.length];
  const safeId = `${reactId.replace(/[^a-zA-Z0-9_-]/g, "")}-${hash}`;
  const maskId = `mention-avatar-mask-${safeId}`;
  const filterId = `mention-avatar-filter-${safeId}`;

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

function MentionIdentityMark({
  source,
  domain,
  type,
  seed,
  avatarKey,
}: {
  source: string;
  domain: string;
  type: MentionType;
  seed: string;
  avatarKey?: string;
}) {
  const resolvedAvatarKey =
    avatarKey ||
    getMentionAvatarKey({
      type,
      seed,
      source,
    });

  return (
    <div className="flex h-[24px] w-[38px] shrink-0 items-center overflow-visible pl-[3px]">
      <div className="relative z-10 h-[20px] w-[20px] shrink-0 overflow-hidden rounded-full shadow-[0_0_0_1px_rgba(0,0,0,0.06)]">
        <BoringAvatar name={resolvedAvatarKey} size={18} />
      </div>
    </div>
  );
}



function StatusBadge({ status }: { status: MentionStatus }) {
  let Icon = MessageCircle;
  let toneClass = "text-[var(--fg-3)]";

  if (status === "Not visited") {
    Icon = Clock3;
    toneClass = "text-[var(--fg-2)]";
  } else if (status === "Clicked") {
    Icon = MousePointerClick;
  } else if (status === "Visited") {
    Icon = Eye;
  } else if (status === "Pricing") {
    Icon = DollarSign;
    toneClass = "text-[var(--fg-4)]";
  } else if (status === "Started") {
    Icon = Sparkles;
    toneClass = "text-[var(--fg-4)]";
  } else if (status === "Signed up") {
    Icon = BadgeCheck;
    toneClass = "text-[var(--fg-4)]";
  } else if (status === "Paid") {
    Icon = CreditCard;
    toneClass = "text-[var(--fg-4)]";
  }

  return (
    <span
      className={[
        "inline-flex h-6 items-center gap-1.5 rounded-full border border-[var(--fg-4-10)] bg-white pl-1.5 pr-2.5 text-xs",
        toneClass,
      ].join(" ")}
    >
      <span className="flex h-4 w-4 items-center justify-center rounded-full">
        <Icon size={11} strokeWidth={2.2} />
      </span>
      <span className="truncate">{status}</span>
    </span>
  );
}

function RowSelectionCheckbox({
  checked,
  indeterminate = false,
  label,
  disabled = false,
  onToggle,
}: {
  checked: boolean;
  indeterminate?: boolean;
  label: string;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={indeterminate ? "mixed" : checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!disabled) onToggle();
      }}
      className={[
        "grid size-[18px] shrink-0 place-items-center rounded-[5px] border text-[11px] outline-none transition-none",
        checked || indeterminate
          ? "border-[#8677FF] bg-[#8677FF] text-white"
          : "border-[var(--bg-a3)] bg-white text-transparent",
        disabled ? "cursor-not-allowed opacity-40" : "cursor-default",
      ].join(" ")}
    >
      {checked ? (
        <Check size={13} strokeWidth={2.2} />
      ) : indeterminate ? (
        <span className="h-[1.5px] w-2.5 rounded-full bg-current" />
      ) : null}
    </button>
  );
}

function MiniSegment({
  active,
  onClick,
  children,
  groupId,
}: {
  active?: boolean;
  onClick?: () => void;
  children: React.ReactNode;
  groupId: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "relative z-10 flex h-[30px] min-w-[30px] items-center justify-center rounded-full px-2 text-[13px]",
        active
          ? "text-[var(--fg-4)]"
          : "text-[var(--fg-2)] transition-colors hover:text-[var(--fg-4)]",
      ].join(" ")}
    >
      {active ? (
        <motion.span
          layoutId={`segment-pill-${groupId}`}
          className="absolute inset-0 rounded-full bg-white shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)]"
          transition={{
            type: "spring",
            stiffness: 420,
            damping: 34,
            mass: 0.7,
          }}
        />
      ) : null}

      <span className="relative z-10 flex items-center justify-center">
        {children}
      </span>
    </button>
  );
}

function FollowUpStatusControl({
  status,
  open,
  saving,
  onToggle,
  onSelect,
}: {
  status: FollowUpStatus;
  open: boolean;
  saving: boolean;
  onToggle: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onSelect: (status: FollowUpStatus) => void;
}) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const [menuPosition, setMenuPosition] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);

  const label = FOLLOW_UP_STATUS_LABELS[status];

  const statusClass =
    status === "became_client"
      ? "text-emerald-700"
      : status === "in_conversation"
        ? "text-blue-700"
        : status === "replied"
          ? "text-violet-700"
          : "text-amber-700";

  useEffect(() => {
    if (!open) return;

    function updateMenuPosition() {
      const button = buttonRef.current;
      if (!button) return;

      const rect = button.getBoundingClientRect();
      const menuWidth = 180;
      const viewportPadding = 8;

      const left = Math.min(
        Math.max(viewportPadding, rect.right - menuWidth),
        window.innerWidth - menuWidth - viewportPadding,
      );

      const top = Math.min(
        rect.bottom + 6,
        window.innerHeight - 170 - viewportPadding,
      );

      setMenuPosition({
        top: Math.max(viewportPadding, top),
        left,
        width: menuWidth,
      });
    }

    updateMenuPosition();

    window.addEventListener("resize", updateMenuPosition);
    window.addEventListener("scroll", updateMenuPosition, true);

    return () => {
      window.removeEventListener("resize", updateMenuPosition);
      window.removeEventListener("scroll", updateMenuPosition, true);
    };
  }, [open]);

  const menu =
    open && typeof document !== "undefined"
      ? createPortal(
          <div
            data-lead-status-menu
            onMouseDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            onClick={(event) => {
              event.stopPropagation();
            }}
            className="fixed z-[9999] overflow-hidden rounded-[14px] bg-white p-1 shadow-[0_12px_40px_rgba(0,0,0,0.10),0_0_0_1px_rgba(0,0,0,0.06)]"
            style={{
              top: menuPosition?.top ?? 0,
              left: menuPosition?.left ?? 0,
              width: menuPosition?.width ?? 180,
              opacity: menuPosition ? 1 : 0,
            }}
          >
            {([
              "reached_out",
              "replied",
              "in_conversation",
              "became_client",
            ] as FollowUpStatus[]).map((item) => (
              <button
                key={item}
                type="button"
                onMouseDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                }}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  onSelect(item);
                }}
                className="flex h-9 w-full items-center justify-between rounded-[10px] px-2.5 text-left text-sm font-medium text-zinc-800 transition hover:bg-zinc-100"
              >
                <span>{FOLLOW_UP_STATUS_LABELS[item]}</span>
                {item === status ? <Check size={14} /> : null}
              </button>
            ))}
          </div>,
          document.body,
        )
      : null;

  return (
    <div data-lead-status-menu className="relative inline-flex">
      <button
        ref={buttonRef}
        type="button"
        onMouseDown={(event) => {
          event.stopPropagation();
        }}
        onClick={onToggle}
        disabled={saving}
        className={[
          "inline-flex h-7 min-w-[138px] items-center justify-between gap-2 rounded-md bg-white px-2.5 text-xs font-medium",
          "transition hover:bg-zinc-50 active:scale-[0.98] disabled:opacity-50",
          statusClass,
        ].join(" ")}
      >
        <span className="truncate">{saving ? "Saving..." : label}</span>
        <ChevronsUpDown size={13} className="shrink-0 text-zinc-400" />
      </button>

      {menu}
    </div>
  );
}
function LeadInlineField({
  value,
  placeholder,
  type = "text",
  autoFocus = false,
  disabled,
  tone = "default",
  onCommit,
}: {
  value: string;
  placeholder: string;
  type?: "text" | "date";
  autoFocus?: boolean;
  disabled?: boolean;
  tone?: "default" | "link";
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  function commit() {
    const cleanDraft = draft.trim();

    if (cleanDraft === value) return;

    onCommit(cleanDraft);
  }

  return (
    <input
      type={type}
      value={draft}
      autoFocus={autoFocus}
      disabled={disabled}
      placeholder={placeholder}
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        event.stopPropagation();

        if (event.key === "Enter") {
          event.currentTarget.blur();
        }

        if (event.key === "Escape") {
          setDraft(value);
          event.currentTarget.blur();
        }
      }}
      className={[
        "block h-full w-full min-w-0 rounded-none border-0 bg-transparent px-2 text-sm font-medium outline-none ring-0 shadow-none transition-none",
        tone === "link" ? "text-[#315BEF] hover:text-[#2448D8]" : "text-zinc-700",
        "placeholder:text-zinc-400 hover:border-0 hover:bg-transparent focus:border-0 focus:bg-transparent focus:outline-none focus:ring-0 focus:shadow-none",
        type === "date"
          ? "lead-inline-date-input appearance-none text-zinc-600 [color-scheme:light] [&::-webkit-calendar-picker-indicator]:hidden [&::-webkit-clear-button]:hidden [&::-webkit-inner-spin-button]:hidden"
          : "",
        disabled ? "cursor-not-allowed opacity-50" : "",
      ].join(" ")}
    />
  );
}

function MentionsPageContent({
  initialRecordType = "all",
  initialListId = "",
}: LeadsClientProps) {
  const banticoScope = useBanticoScope();

  const normalizedInitialRecordType: LeadRecordType =
    initialRecordType === "company" || initialRecordType === "person"
      ? initialRecordType
      : "all";
  const selectedRouteListId = cleanString(initialListId);

  const filterMenuRef = useRef<HTMLDivElement | null>(null);
  const sortMenuRef = useRef<HTMLDivElement | null>(null);
  const addColumnMenuRef = useRef<HTMLDivElement | null>(null);
  const leadListMenuRef = useRef<HTMLDivElement | null>(null);
  const sortButtonRef = useRef<HTMLButtonElement | null>(null);
  const filterButtonRef = useRef<HTMLButtonElement | null>(null);
  const addColumnButtonRef = useRef<HTMLButtonElement | null>(null);
  const leadListButtonRef = useRef<HTMLButtonElement | null>(null);
  const bulkActionMenuRef = useRef<HTMLDivElement | null>(null);
  const leadTableScrollRef = useRef<HTMLDivElement | null>(null);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const lastAuthUidRef = useRef<string | null | undefined>(undefined);
  const convertedClientWorkBackfillRef = useRef<Set<string>>(new Set());

  const [authReady, setAuthReady] = useState(false);
  const [authUid, setAuthUid] = useState<string | null>(null);

  const [campaignRows, setCampaignRows] = useState<MentionRow[]>([]);
  const [firebaseLeadRows, setFirebaseLeadRows] = useState<MentionRow[]>([]);
  const [campaignLoading, setCampaignLoading] = useState(false);

  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE_ROWS);
  const [searchQuery, setSearchQuery] = useState("");
  const [mentionFilter, setMentionFilter] = useState<MentionFilter>("all");
  const [sortMode, setSortMode] = useState<SortMode>("recent");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [activeLeadFilters, setActiveLeadFilters] = useState<ActiveLeadFilter[]>([]);
  const [activeFilterKey, setActiveFilterKey] = useState<LeadFilterKey>("industry");
  const [filterSearchQuery, setFilterSearchQuery] = useState("");
  const [leadSortField, setLeadSortField] = useState<LeadSortField>("lastContacted");
  const [leadSortDirection, setLeadSortDirection] = useState<LeadSortDirection>("desc");
  const [isFilterMenuOpen, setIsFilterMenuOpen] = useState(false);
  const [isSortMenuOpen, setIsSortMenuOpen] = useState(false);
  const [isAddColumnMenuOpen, setIsAddColumnMenuOpen] = useState(false);
  const [isLeadListMenuOpen, setIsLeadListMenuOpen] = useState(false);
  const [isAddLeadsModalOpen, setIsAddLeadsModalOpen] = useState(false);
  const [addLeadsPrompt, setAddLeadsPrompt] = useState("");
  const [addLeadsMode, setAddLeadsMode] = useState<"companies" | "people">("companies");
  const [sortMenuPosition, setSortMenuPosition] = useState({ top: 0, left: 0 });
  const [filterMenuPosition, setFilterMenuPosition] = useState({ top: 0, left: 0 });
  const [addColumnMenuPosition, setAddColumnMenuPosition] = useState({ top: 0, left: 0 });
  const [leadListMenuPosition, setLeadListMenuPosition] = useState({ top: 0, left: 0 });
  const [columnSearchQuery, setColumnSearchQuery] = useState("");

  useEffect(() => {
    if (!isAddLeadsModalOpen) return;

    const handleAddLeadsModalKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsAddLeadsModalOpen(false);
      }
    };

    window.addEventListener("keydown", handleAddLeadsModalKeyDown);

    return () => {
      window.removeEventListener("keydown", handleAddLeadsModalKeyDown);
    };
  }, [isAddLeadsModalOpen]);

  const [followUpStatuses, setFollowUpStatuses] = useState<
    Record<string, FollowUpStatus>
  >({});
  const [leadMetaById, setLeadMetaById] = useState<Record<string, LeadMeta>>({});
  const [openFollowUpMenuId, setOpenFollowUpMenuId] = useState<string | null>(
    null,
  );
  const [savingFollowUpId, setSavingFollowUpId] = useState<string | null>(null);
  const [savingLeadMetaId, setSavingLeadMetaId] = useState<string | null>(null);
  const [selectedLeadCell, setSelectedLeadCell] = useState<LeadSelectedCell>(null);
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [hiddenLeadColumnKeys, setHiddenLeadColumnKeys] = useState<string[]>(
    () => [...DEFAULT_HIDDEN_LEAD_COLUMN_KEYS],
  );
  const [leadColumnWidths, setLeadColumnWidths] = useState<Record<string, number>>({});
  const [openLeadColumnMenuKey, setOpenLeadColumnMenuKey] = useState<string | null>(null);
  const [openLeadRowMenuId, setOpenLeadRowMenuId] = useState<string | null>(null);
  const [isLeadTableScrolled, setIsLeadTableScrolled] = useState(false);
  const [isBulkActionMenuOpen, setIsBulkActionMenuOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const ownerUidForProjectReads =
    cleanString(banticoScope.ownerUidForReads) ||
    cleanString(banticoScope.ownerUid) ||
    cleanString(banticoScope.businessId) ||
    cleanString(banticoScope.workspaceId) ||
    authUid ||
    "";

  const projectId =
    cleanProjectId(banticoScope.projectIdForReads) ||
    cleanProjectId(banticoScope.projectId) ||
    "";

  const accessScope = banticoScope.accessScope;
  const allowedProjectIds = normalizeProjectIds(banticoScope.projectIds);

  const hasProjectAccess = canReadProject({
    projectIdForReads: projectId,
    accessScope,
    projectIds: allowedProjectIds,
  });

  const scopeReady =
    authReady &&
    Boolean(authUid) &&
    !banticoScope.loading &&
    Boolean(ownerUidForProjectReads) &&
    Boolean(projectId) &&
    hasProjectAccess;

  const scopeKey = `${ownerUidForProjectReads || "no-owner"}:${
    projectId || "no-project"
  }`;

  const scopeQuery = useMemo(
    () => buildScopeQueryFromScope(banticoScope),
    [
      banticoScope.ownerUidForReads,
      banticoScope.ownerUid,
      banticoScope.workspaceId,
      banticoScope.businessId,
      banticoScope.projectIdForReads,
      banticoScope.projectId,
    ],
  );


  function getFloatingMenuPosition(
    anchor: HTMLElement | null,
    width: number,
    align: "left" | "right" = "right",
  ) {
    if (typeof window === "undefined" || !anchor) {
      return { top: 0, left: 0 };
    }

    const rect = anchor.getBoundingClientRect();
    const safeGap = 12;
    const rawLeft = align === "right" ? rect.right - width : rect.left;
    const left = Math.max(
      safeGap,
      Math.min(Math.round(rawLeft), window.innerWidth - width - safeGap),
    );
    const top = Math.max(safeGap, Math.round(rect.bottom + 8));

    return { top, left };
  }

  function syncFloatingMenuPositions() {
    if (isSortMenuOpen) {
      setSortMenuPosition(
        getFloatingMenuPosition(sortButtonRef.current, 430, "right"),
      );
    }

    if (isFilterMenuOpen) {
      setFilterMenuPosition(
        getFloatingMenuPosition(filterButtonRef.current, 460, "right"),
      );
    }

    if (isAddColumnMenuOpen) {
      setAddColumnMenuPosition(
        getFloatingMenuPosition(addColumnButtonRef.current, 292, "right"),
      );
    }

    if (isLeadListMenuOpen) {
      setLeadListMenuPosition(
        getFloatingMenuPosition(leadListButtonRef.current, 300, "left"),
      );
    }
  }

  useEffect(() => {
    setVisibleLimit(INITIAL_VISIBLE_ROWS);
    setCampaignRows([]);
    setFirebaseLeadRows([]);
    setFollowUpStatuses({});
    setLeadMetaById({});
    setSelectedLeadCell(null);
    setSelectedLeadIds([]);
    setActiveLeadFilters([]);
    setSourceFilter("all");
    setIsBulkActionMenuOpen(false);
    setOpenFollowUpMenuId(null);
    convertedClientWorkBackfillRef.current.clear();
  }, [scopeKey]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      const uid = user?.uid ?? null;

      setAuthReady(true);

      if (lastAuthUidRef.current === uid) return;

      lastAuthUidRef.current = uid;
      setAuthUid(uid);

      if (!uid) {
        setCampaignRows([]);
        setFirebaseLeadRows([]);
        setFollowUpStatuses({});
        setLeadMetaById({});
        setCampaignLoading(false);
      }
    });

    return unsubscribe;
  }, []);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as HTMLElement | null;

      if (
        filterMenuRef.current &&
        !filterMenuRef.current.contains(event.target as Node) &&
        !target?.closest("[data-lead-filter-menu]")
      ) {
        setIsFilterMenuOpen(false);
      }

      if (
        sortMenuRef.current &&
        !sortMenuRef.current.contains(event.target as Node) &&
        !target?.closest("[data-lead-sort-menu]")
      ) {
        setIsSortMenuOpen(false);
      }

      if (
        addColumnMenuRef.current &&
        !addColumnMenuRef.current.contains(event.target as Node) &&
        !target?.closest("[data-lead-add-column-menu]")
      ) {
        setIsAddColumnMenuOpen(false);
      }

      if (
        leadListMenuRef.current &&
        !leadListMenuRef.current.contains(event.target as Node) &&
        !target?.closest("[data-lead-list-menu]")
      ) {
        setIsLeadListMenuOpen(false);
      }

      if (
        bulkActionMenuRef.current &&
        !bulkActionMenuRef.current.contains(event.target as Node)
      ) {
        setIsBulkActionMenuOpen(false);
      }

      if (!target?.closest("[data-lead-column-menu]")) {
        setOpenLeadColumnMenuKey(null);
      }

      if (!target?.closest("[data-lead-row-action-menu]")) {
        setOpenLeadRowMenuId(null);
      }

      if (!target?.closest("[data-lead-status-menu]")) {
        setOpenFollowUpMenuId(null);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  useEffect(() => {
    setVisibleLimit(INITIAL_VISIBLE_ROWS);
  }, [searchQuery, mentionFilter, sortMode, sourceFilter, activeLeadFilters]);

  useEffect(() => {
    if (!scopeReady) {
      setFollowUpStatuses({});
      setLeadMetaById({});
      return;
    }

    const statusesRef = projectCollection(
      ownerUidForProjectReads,
      projectId,
      "LeadSignalStatuses",
    );

    const unsubscribe = onSnapshot(
      statusesRef,
      (snapshot) => {
        const next: Record<string, FollowUpStatus> = {};
        const nextMeta: Record<string, LeadMeta> = {};

        snapshot.docs.forEach((statusDoc) => {
          const data = statusDoc.data();
          const rowId = cleanString(data.rowId);

          if (!rowId) return;

          const rawStatus = cleanString(data.status);
          const status = rawStatus ? normalizeFollowUpStatus(rawStatus) : undefined;

          if (status) next[rowId] = status;
          const savedSourceMeta = sourceMetaFromText(data.source);

          nextMeta[rowId] = {
            status,
            leadName: cleanString(data.leadName),
            companyName: cleanString(data.companyName),
            companyEmployees: cleanString(
              data.companyEmployees ||
                data.employees ||
                data.employeeCount ||
                data.employeeRange ||
                data.companySize ||
                data.headcount,
            ),
            position: cleanString(
              data.position ||
                data.jobTitle ||
                data.title ||
                data.role ||
                data.headline,
            ),
            category: cleanString(data.category || data.trade || data.role),
            location: cleanString(data.location || data.city || data.area || data.country),
            website: cleanWebsiteLabel(data.website || data.websiteUrl || data.domain),
            email: cleanString(data.email || data.workEmail),
            phone: cleanString(data.phone || data.phoneNumber),
            linkedinUrl: cleanString(data.linkedinUrl || data.linkedin),
            fitScore: cleanString(data.fitScore || data.aiFitScore || data.score),
            source: cleanString(data.source),
            sourceKey:
              cleanString(data.sourceKey) ||
              String(savedSourceMeta.key || ""),
            logoDomain:
              cleanString(data.logoDomain) ||
              String(savedSourceMeta.domain || ""),
            lastTouch: cleanString(data.lastTouch || data.note || data.notes),
            dateContacted: getDateContactedValue(data, 0),
            contactType: cleanString(data.contactType || data.type || data.lifecycleStage),
            revenue: cleanString(data.revenue || data.mrrRevenue || data.monthlyRevenue || data.value),
            paymentStatus: cleanString(data.paymentStatus || data.paymentState || data.billingStatus),
            revenueEstimate: cleanString(data.revenueEstimate || data.revenueRange || data.estimatedRevenue || data.revenue || data.value),
            fundingStage: cleanString(data.fundingStage || data.lastFundingType || data.companyStage || data.stage),
            lastFunding: cleanString(data.lastFunding || data.lastFundingType || data.lastFundingDate || data.fundingStage),
            totalFunding: cleanString(data.totalFunding || data.totalFundingAmount || data.fundingTotal || data.fundingAmount),
            foundedYear: cleanString(data.foundedYear || data.yearFounded || data.founded),
            companyLocation: cleanString(data.companyLocation || data.headquarters || data.hqLocation || data.location || data.city || data.country),
            companyType: cleanString(data.companyType || data.organizationType || data.ownershipType || data.operatingStatus),
            techStack: cleanString(data.techStack || data.technologies || data.tools),
            hiringSignal: cleanString(data.hiringSignal || data.hiringStatus || data.openRoles || data.jobsCount),
            seniority: cleanString(data.seniority || data.seniorityLevel || data.level),
            department: cleanString(data.department || data.dept || data.function),
            roleType: cleanString(data.roleType || data.buyerRole || data.persona || data.decisionMakerType),
            emailStatus: cleanString(data.emailStatus || data.emailVerificationStatus || data.verificationStatus),
            provider: cleanString(data.provider || data.sourceProvider || data.emailProvider || data.source),
            sequenceStatus: cleanString(
              data.sequenceStatus ||
                data.emailSequenceStatus ||
                data.aiSequenceStatus ||
                data.sequenceState,
            ),
            outreachStatus: cleanString(
              data.outreachStatus || data.emailStatus || data.outreachState,
            ),
            aiStatus: cleanString(
              data.aiStatus || data.aiOutreachStatus || data.aiDraftStatus,
            ),
            deleted: data.deleted === true || data.archived === true,
          };
        });

        setFollowUpStatuses(next);
        setLeadMetaById(nextMeta);
      },
      (error) => {
        console.error("Failed to load lead statuses", error);
        setFollowUpStatuses({});
        setLeadMetaById({});
      },
    );

    return unsubscribe;
  }, [scopeReady, ownerUidForProjectReads, projectId]);

  useEffect(() => {
    if (!scopeReady) {
      setFirebaseLeadRows([]);
      return;
    }

    const normalizeSnapshotRows = (snapshot: QuerySnapshot<DocumentData>) =>
      snapshot.docs
        .map((leadDoc) => {
          const data = leadDoc.data();

          if (data.deleted === true || data.archived === true) return null;

          return buildProjectLeadRow({
            leadId: leadDoc.id,
            leadData: data,
            scopeQuery,
          });
        })
        .filter((row): row is MentionRow => Boolean(row));

    const sortRows = (rows: MentionRow[]) =>
      rows
        .sort((a, b) => {
          const activityDiff = b.timestampMs - a.timestampMs;
          if (activityDiff !== 0) return activityDiff;
          return getDisplayLeadName(a).localeCompare(getDisplayLeadName(b));
        })
        .slice(0, MAX_ROWS_IN_MEMORY);

    if (selectedRouteListId) {
      const sourceRows = new Map<string, MentionRow[]>();
      const unsubscribes: Unsubscribe[] = [];

      const flushListRows = () => {
        const merged = new Map<string, MentionRow>();

        Array.from(sourceRows.values())
          .flat()
          .forEach((row) => {
            if (!merged.has(row.id)) {
              merged.set(row.id, row);
            }
          });

        setFirebaseLeadRows(sortRows(Array.from(merged.values())));
      };

      const listenToListCollection = (
        key: string,
        ref: CollectionReference<DocumentData>,
      ) => {
        const unsubscribe = onSnapshot(
          ref,
          (snapshot) => {
            sourceRows.set(key, normalizeSnapshotRows(snapshot));
            flushListRows();
          },
          (error) => {
            console.error("Failed to listen to selected company list rows", {
              ownerUidForReads: ownerUidForProjectReads,
              projectId,
              listId: selectedRouteListId,
              key,
              error,
            });

            sourceRows.set(key, []);
            flushListRows();
          },
        );

        unsubscribes.push(unsubscribe);
      };

      listenToListCollection(
        "projectRows",
        projectCollection(
          ownerUidForProjectReads,
          projectId,
          "LeadLists",
          selectedRouteListId,
          "Rows",
        ),
      );

      listenToListCollection(
        "projectCompanies",
        projectCollection(
          ownerUidForProjectReads,
          projectId,
          "LeadLists",
          selectedRouteListId,
          "Companies",
        ),
      );

      listenToListCollection(
        "rootRows",
        collection(
          db,
          "businesses",
          ownerUidForProjectReads,
          "LeadLists",
          selectedRouteListId,
          "Rows",
        ),
      );

      listenToListCollection(
        "rootCompanies",
        collection(
          db,
          "businesses",
          ownerUidForProjectReads,
          "LeadLists",
          selectedRouteListId,
          "Companies",
        ),
      );

      return () => {
        unsubscribes.forEach((unsubscribe) => unsubscribe());
      };
    }

    const leadsRef = projectCollection(
      ownerUidForProjectReads,
      projectId,
      "Leads",
    );

    const unsubscribe = onSnapshot(
      leadsRef,
      (snapshot) => {
        setFirebaseLeadRows(sortRows(normalizeSnapshotRows(snapshot)));
      },
      (error) => {
        console.error("Failed to listen to project leads", {
          ownerUidForReads: ownerUidForProjectReads,
          projectId,
          error,
        });

        setFirebaseLeadRows([]);
      },
    );

    return unsubscribe;
  }, [
    scopeReady,
    ownerUidForProjectReads,
    projectId,
    scopeQuery,
    selectedRouteListId,
  ]);

  useEffect(() => {
    if (!scopeReady || selectedRouteListId) {
      setCampaignRows([]);
      setCampaignLoading(false);
      return;
    }

    setCampaignRows([]);
    setCampaignLoading(true);

    const rowMap = new Map<string, MentionRow>();
    const campaignTargetUnsubs = new Map<string, Unsubscribe>();
    const targetEventUnsubs = new Map<string, Unsubscribe>();
    const campaignDataById = new Map<string, DocumentData>();
    const targetDataByKey = new Map<string, DocumentData>();
    const targetEventsByKey = new Map<string, Map<string, TargetEventDoc[]>>();

    const flushRows = () => {
      const rows = Array.from(rowMap.values())
        .sort((a, b) => {
          const activityDiff = b.timestampMs - a.timestampMs;
          if (activityDiff !== 0) return activityDiff;
          return getDisplayLeadName(a).localeCompare(getDisplayLeadName(b));
        })
        .slice(0, MAX_ROWS_IN_MEMORY);

      setCampaignRows(rows);
    };

    const getAllEventsForTarget = (targetKey: string) => {
      const byCollection = targetEventsByKey.get(targetKey);
      if (!byCollection) return [];

      return Array.from(byCollection.values()).flat();
    };

    const rebuildTargetRow = ({
      campaignId,
      targetId,
      targetKey,
    }: {
      campaignId: string;
      targetId: string;
      targetKey: string;
    }) => {
      const targetData = targetDataByKey.get(targetKey);
      if (!targetData) return;

      const row = buildTargetLeadRow({
        campaignId,
        targetId,
        targetData,
        campaignData: campaignDataById.get(campaignId) ?? {},
        events: getAllEventsForTarget(targetKey),
        scopeQuery,
      });

      rowMap.set(row.id, row);
      flushRows();
    };

    const removeTargetRows = (targetKey: string) => {
      for (const key of Array.from(rowMap.keys())) {
        if (key === targetKey) rowMap.delete(key);
      }
    };

    const stopTargetEvents = (targetKey: string) => {
      for (const [key, unsubscribe] of Array.from(
        targetEventUnsubs.entries(),
      )) {
        if (key.startsWith(`${targetKey}::`)) {
          unsubscribe();
          targetEventUnsubs.delete(key);
        }
      }

      targetEventsByKey.delete(targetKey);
      targetDataByKey.delete(targetKey);
      removeTargetRows(targetKey);
      flushRows();
    };

    const listenToTargetEvents = ({
      campaignId,
      targetId,
      targetKey,
    }: {
      campaignId: string;
      targetId: string;
      targetKey: string;
    }) => {
      TARGET_EVENT_COLLECTION_NAMES.forEach((eventCollectionName) => {
        const eventUnsubKey = `${targetKey}::${eventCollectionName}`;

        if (targetEventUnsubs.has(eventUnsubKey)) return;

        const eventsRef = projectCollection(
          ownerUidForProjectReads,
          projectId,
          "Campaigns",
          campaignId,
          "Targets",
          targetId,
          eventCollectionName,
        );

        const unsubscribe = onSnapshot(
          eventsRef,
          (eventsSnapshot) => {
            const normalizedEvents = eventsSnapshot.docs
              .map((eventDoc) =>
                normalizeTargetEvent(eventDoc.id, eventDoc.data()),
              )
              .filter((event) => !isNoiseEvent(event.data));

            const byCollection =
              targetEventsByKey.get(targetKey) ||
              new Map<string, TargetEventDoc[]>();

            byCollection.set(eventCollectionName, normalizedEvents);
            targetEventsByKey.set(targetKey, byCollection);

            rebuildTargetRow({ campaignId, targetId, targetKey });
          },
          (error) => {
            console.error("Failed to listen to target events", {
              ownerUidForReads: ownerUidForProjectReads,
              projectId,
              campaignId,
              targetId,
              eventCollectionName,
              error,
            });

            const byCollection =
              targetEventsByKey.get(targetKey) ||
              new Map<string, TargetEventDoc[]>();

            byCollection.set(eventCollectionName, []);
            targetEventsByKey.set(targetKey, byCollection);

            rebuildTargetRow({ campaignId, targetId, targetKey });
          },
        );

        targetEventUnsubs.set(eventUnsubKey, unsubscribe);
      });
    };

    const campaignsRef = projectCollection(
      ownerUidForProjectReads,
      projectId,
      "Campaigns",
    );

    const unsubscribeCampaigns = onSnapshot(
      campaignsRef,
      (campaignsSnapshot) => {
        const activeCampaignIds = new Set<string>();

        campaignsSnapshot.docs.forEach((campaignDoc) => {
          const campaignId = campaignDoc.id;
          const campaignData = campaignDoc.data();

          activeCampaignIds.add(campaignId);
          campaignDataById.set(campaignId, campaignData);

          if (campaignTargetUnsubs.has(campaignId)) return;

          const targetsRef = projectCollection(
            ownerUidForProjectReads,
            projectId,
            "Campaigns",
            campaignId,
            "Targets",
          );

          const unsubscribeTargets = onSnapshot(
            targetsRef,
            (targetsSnapshot) => {
              const activeTargetKeys = new Set<string>();

              targetsSnapshot.docs.forEach((targetDoc) => {
                const targetId = targetDoc.id;
                const targetData = targetDoc.data();
                const targetKey = `campaign:${campaignId}:target:${targetId}`;

                activeTargetKeys.add(targetKey);
                targetDataByKey.set(targetKey, targetData);

                rebuildTargetRow({ campaignId, targetId, targetKey });

                listenToTargetEvents({
                  campaignId,
                  targetId,
                  targetKey,
                });
              });

              for (const key of Array.from(targetDataByKey.keys())) {
                if (
                  key.startsWith(`campaign:${campaignId}:target:`) &&
                  !activeTargetKeys.has(key)
                ) {
                  stopTargetEvents(key);
                }
              }

              setCampaignLoading(false);
            },
            (error) => {
              console.error("Failed to listen to campaign targets", {
                ownerUidForReads: ownerUidForProjectReads,
                projectId,
                campaignId,
                error,
              });
              setCampaignLoading(false);
            },
          );

          campaignTargetUnsubs.set(campaignId, unsubscribeTargets);
        });

        for (const [campaignId, unsubscribeTargets] of Array.from(
          campaignTargetUnsubs.entries(),
        )) {
          if (activeCampaignIds.has(campaignId)) continue;

          unsubscribeTargets();
          campaignTargetUnsubs.delete(campaignId);
          campaignDataById.delete(campaignId);

          for (const key of Array.from(targetDataByKey.keys())) {
            if (key.startsWith(`campaign:${campaignId}:target:`)) {
              stopTargetEvents(key);
            }
          }
        }

        if (campaignsSnapshot.empty) {
          setCampaignRows([]);
          setCampaignLoading(false);
        }
      },
      (error) => {
        console.error("Failed to listen to project campaigns", {
          ownerUidForReads: ownerUidForProjectReads,
          projectId,
          error,
        });

        setCampaignRows([]);
        setCampaignLoading(false);
      },
    );

    return () => {
      unsubscribeCampaigns();

      campaignTargetUnsubs.forEach((unsubscribe) => unsubscribe());
      targetEventUnsubs.forEach((unsubscribe) => unsubscribe());

      campaignTargetUnsubs.clear();
      targetEventUnsubs.clear();
      campaignDataById.clear();
      targetDataByKey.clear();
      targetEventsByKey.clear();
    };
  }, [
    scopeReady,
    ownerUidForProjectReads,
    projectId,
    scopeQuery,
    selectedRouteListId,
  ]);

  const allRows = useMemo(() => {
    return firebaseLeadRows.slice().sort((a, b) => {
      const activityDiff = b.timestampMs - a.timestampMs;
      if (activityDiff !== 0) return activityDiff;
      return getDisplayLeadName(a).localeCompare(getDisplayLeadName(b));
    });
  }, [firebaseLeadRows]);



  function normalizeLeadValue(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function isPlaceholderLeadText(value: unknown): boolean {
  const text = normalizeLeadValue(value);

  if (!text) return true;

  return (
    text === "business" ||
    text === "company" ||
    text === "lead" ||
    text === "contact" ||
    text === "missing" ||
    text === "unknown" ||
    text === "no company" ||
    text === "no lead" ||
    text === "position" ||
    text === "location" ||
    text === "employees" ||
    text === "—" ||
    text === "-" ||
    text.startsWith("lead is ready")
  );
}

function hasRealLeadRowContent(row: MentionRow, meta?: LeadMeta): boolean {
  const companyName = meta?.companyName || row.companyName || "";
  const leadName = meta?.leadName || row.leadName || row.title || "";
  const email = meta?.email || row.email || "";
  const phone = meta?.phone || row.phone || "";
  const linkedinUrl = meta?.linkedinUrl || row.linkedinUrl || "";
  const website = meta?.website || row.website || "";
  const position = meta?.position || row.position || "";
  const category = meta?.category || row.category || "";

  if (email || phone || linkedinUrl) return true;

  if (website && !isPlaceholderLeadText(website)) return true;
  if (position && !isPlaceholderLeadText(position)) return true;
  if (category && !isPlaceholderLeadText(category)) return true;

  if (companyName && !isPlaceholderLeadText(companyName)) return true;
  if (leadName && !isPlaceholderLeadText(leadName)) return true;

  return false;
}




  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    let nextRows = allRows.filter((row) => {
      if (leadMetaById[row.id]?.deleted) return false;

      const leadName =
        leadMetaById[row.id]?.leadName || getDisplayLeadName(row);
      const campaignName = getDisplayCampaignName(row);

      const matchesQuery =
        !q ||
        leadName.toLowerCase().includes(q) ||
        campaignName.toLowerCase().includes(q) ||
        row.title.toLowerCase().includes(q) ||
        row.description.toLowerCase().includes(q) ||
        row.source.toLowerCase().includes(q) ||
        row.status.toLowerCase().includes(q) ||
        (leadMetaById[row.id]?.companyEmployees || row.companyEmployees || "").toLowerCase().includes(q) ||
        (leadMetaById[row.id]?.revenueEstimate || row.revenueEstimate || row.revenue || "").toLowerCase().includes(q) ||
        (leadMetaById[row.id]?.fundingStage || row.fundingStage || "").toLowerCase().includes(q) ||
        (leadMetaById[row.id]?.totalFunding || row.totalFunding || "").toLowerCase().includes(q) ||
        (leadMetaById[row.id]?.seniority || row.seniority || "").toLowerCase().includes(q) ||
        (leadMetaById[row.id]?.department || row.department || "").toLowerCase().includes(q) ||
        (leadMetaById[row.id]?.emailStatus || row.emailStatus || "").toLowerCase().includes(q) ||
        (leadMetaById[row.id]?.provider || row.provider || "").toLowerCase().includes(q) ||
        (leadMetaById[row.id]?.position || row.position || "").toLowerCase().includes(q) ||
        (row.companyName || "").toLowerCase().includes(q);

      const matchesMentionType =
        mentionFilter === "all"
          ? true
          : mentionFilter === "not_visited"
            ? row.status === "Not visited"
            : mentionFilter === "clicked"
              ? row.status === "Clicked"
              : mentionFilter === "visited"
                ? row.status !== "Not visited"
                : mentionFilter === "pricing"
                  ? row.status === "Pricing"
                  : row.status === "Started" ||
                    row.status === "Signed up" ||
                    row.status === "Paid";

      const matchesSource =
        sourceFilter === "all"
          ? true
          : sourceToFilterValue(row.sourceKey) === sourceFilter;

      const meta = leadMetaById[row.id];
      const email = meta?.email || row.email || "";
      const phone = meta?.phone || row.phone || "";
      const linkedinUrl = meta?.linkedinUrl || row.linkedinUrl || "";
      const website = meta?.website || row.website || "";
      const employees = meta?.companyEmployees || row.companyEmployees || "";
      const position = meta?.position || row.position || "";
      const category = meta?.category || row.category || "";
      const fitScore = meta?.fitScore || row.fitScore || "";
      const revenueEstimate = meta?.revenueEstimate || row.revenueEstimate || row.revenue || "";
      const fundingStage = meta?.fundingStage || row.fundingStage || "";
      const lastFunding = meta?.lastFunding || row.lastFunding || fundingStage || "";
      const totalFunding = meta?.totalFunding || row.totalFunding || "";
      const foundedYear = meta?.foundedYear || row.foundedYear || "";
      const companyLocation = meta?.companyLocation || row.companyLocation || row.location || "";
      const companyType = meta?.companyType || row.companyType || "";
      const techStack = meta?.techStack || row.techStack || "";
      const hiringSignal = meta?.hiringSignal || row.hiringSignal || "";
      const seniority = meta?.seniority || row.seniority || "";
      const department = meta?.department || row.department || "";
      const roleType = meta?.roleType || row.roleType || "";
      const emailStatus = meta?.emailStatus || row.emailStatus || "";
      const provider = meta?.provider || row.provider || row.source || "";
      const dateContacted = meta?.dateContacted || "";
      const computedStatus = getLeadComputedStatus({
        row,
        leadMeta: meta,
        followUpStatus: meta?.status || followUpStatuses[row.id] || null,
        dateContacted,
        email,
        phone,
        linkedinUrl,
      });

      const matchesActiveFilters = activeLeadFilters.every((filter) => {
        if (filter.key === "source") {
          return sourceToFilterValue(row.sourceKey) === filter.value;
        }

        if (filter.key === "industry") {
          return leadTextIncludesValue(category, filter.value);
        }

        if (filter.key === "revenue") {
          return moneyMatchesRange(revenueEstimate, filter.value);
        }

        if (filter.key === "headcount") {
          return headcountMatchesRange(employees, filter.value);
        }

        if (filter.key === "fundingStage") {
          if (filter.value === "missing") return !fundingStage;
          return leadTextIncludesValue(fundingStage, filter.value);
        }

        if (filter.key === "lastFunding") {
          if (filter.value === "missing") return !lastFunding;
          return leadTextIncludesValue(lastFunding, filter.value);
        }

        if (filter.key === "totalFunding") {
          return moneyMatchesRange(totalFunding, filter.value);
        }

        if (filter.key === "foundedYear") {
          return foundedYearMatches(foundedYear, filter.value);
        }

        if (filter.key === "companyLocation") {
          if (filter.value === "missing") return !companyLocation;
          return leadTextIncludesValue(companyLocation, filter.value);
        }

        if (filter.key === "companyType") {
          if (filter.value === "missing") return !companyType;
          return leadTextIncludesValue(companyType, filter.value);
        }

        if (filter.key === "techStack") {
          if (filter.value === "missing") return !techStack;
          return leadTextIncludesValue(techStack, filter.value);
        }

        if (filter.key === "hiringSignal") {
          if (filter.value === "missing") return !hiringSignal;
          return leadTextIncludesValue(hiringSignal, filter.value);
        }

        if (filter.key === "seniority") {
          if (filter.value === "missing") return !seniority;
          return leadTextIncludesValue(`${seniority} ${position}`, filter.value);
        }

        if (filter.key === "department") {
          if (filter.value === "missing") return !department;
          return leadTextIncludesValue(`${department} ${category}`, filter.value);
        }

        if (filter.key === "roleType") {
          if (filter.value === "missing") return !roleType;
          return leadTextIncludesValue(`${roleType} ${position} ${seniority}`, filter.value);
        }

        if (filter.key === "emailStatus") {
          if (filter.value === "missing") return !emailStatus;
          return leadTextIncludesValue(emailStatus, filter.value);
        }

        if (filter.key === "status") {
          return computedStatus === filter.value;
        }

        if (filter.key === "contact") {
          if (filter.value === "has_email") return Boolean(email);
          if (filter.value === "has_phone") return Boolean(phone);
          if (filter.value === "has_linkedin") return Boolean(linkedinUrl);
          if (filter.value === "has_website") return Boolean(website);
          if (filter.value === "missing") return !email && !phone && !linkedinUrl;
          return true;
        }

        if (filter.key === "fit") {
          const score = Number(fitScore);
          if (filter.value === "missing") return !fitScore;
          if (filter.value === "under_60") return Number.isFinite(score) && score < 60;
          return Number.isFinite(score) && score >= Number(filter.value);
        }

        if (filter.key === "lastInteraction") {
          return leadDateIsAfterRelativeDays(row.lastSeenMs || row.timestampMs, filter.value);
        }

        if (filter.key === "createdAt") {
          return leadDateIsAfterRelativeDays(row.timestampMs, filter.value);
        }

        if (filter.key === "sequence") {
          const text = normalizeFilterMatchText(
            [meta?.sequenceStatus, meta?.outreachStatus, meta?.aiStatus].filter(Boolean).join(" "),
          );

          if (filter.value === "none") return !text;
          return text.includes(normalizeFilterMatchText(filter.value));
        }

        if (filter.key === "signals") {
          const signalText = normalizeFilterMatchText(`${row.status} ${computedStatus} ${row.description}`);
          return signalText.includes(normalizeFilterMatchText(filter.value));
        }

        const rowText = normalizeFilterMatchText(
          [
            row.title,
            row.description,
            row.source,
            row.status,
            row.companyName,
            category,
            employees,
            revenueEstimate,
            fundingStage,
            lastFunding,
            totalFunding,
            foundedYear,
            companyLocation,
            companyType,
            techStack,
            hiringSignal,
            seniority,
            department,
            roleType,
            emailStatus,
            provider,
            position,
            meta?.companyName,
          ].filter(Boolean).join(" "),
        );

        return leadTextIncludesValue(rowText, filter.value);
      });

      return matchesQuery && matchesMentionType && matchesSource && matchesActiveFilters;
    });

    nextRows = [...nextRows].sort((a, b) => {
      if (sortMode === "impact" && leadSortField === "record") {
        const impactDiff = b.impact - a.impact;
        if (impactDiff !== 0) return impactDiff;

        const statusDiff = STATUS_RANK[b.status] - STATUS_RANK[a.status];
        if (statusDiff !== 0) return statusDiff;
      }

      const getSortValue = (row: MentionRow): string | number => {
        const meta = leadMetaById[row.id];

        if (leadSortField === "business") {
          return meta?.companyName || row.companyName || getDisplayLeadName(row);
        }

        if (leadSortField === "employees") {
          return parseLeadNumber(meta?.companyEmployees || row.companyEmployees || "");
        }

        if (leadSortField === "keyPerson") {
          return meta?.leadName || getDisplayLeadName(row);
        }

        if (leadSortField === "position") {
          return meta?.position || row.position || "";
        }

        if (leadSortField === "fit") {
          return parseLeadNumber(meta?.fitScore || row.fitScore || "");
        }

        if (leadSortField === "lastContacted") {
          const dateValue = meta?.dateContacted || "";
          const parsed = dateValue ? Date.parse(dateValue) : 0;
          return Number.isFinite(parsed) ? parsed : row.timestampMs;
        }

        return row.timestampMs;
      };

      const directionMultiplier = leadSortDirection === "asc" ? 1 : -1;
      const diff = compareLeadSortValues(getSortValue(a), getSortValue(b));

      if (diff !== 0) return diff * directionMultiplier;

      return (b.timestampMs - a.timestampMs) || a.id.localeCompare(b.id);
    });

    return nextRows.slice(0, MAX_ROWS_IN_MEMORY);
  }, [allRows, mentionFilter, searchQuery, sortMode, sourceFilter, activeLeadFilters, leadMetaById, followUpStatuses, leadSortField, leadSortDirection]);

  const isLoading =
    !authReady ||
    banticoScope.loading;

  const showEmptyLoading = isLoading && filteredRows.length === 0;

  const visibleRows = useMemo(
    () => filteredRows.slice(0, visibleLimit),
    [filteredRows, visibleLimit],
  );

  const hasMoreRows = visibleLimit < filteredRows.length;

  const leadTableBaseColumns = useMemo(
    () => [
      { key: "leadBusiness", label: "Business", width: LEAD_BUSINESS_COLUMN_WIDTH, border: true, group: "Company attributes" },
      { key: "companyEmployees", label: "Employees", width: LEAD_EMPLOYEES_COLUMN_WIDTH, border: true, group: "Company attributes" },
      { key: "keyPerson", label: "Key person", width: LEAD_KEY_PERSON_COLUMN_WIDTH, border: true, group: "Person attributes" },
      { key: "position", label: "Position", width: LEAD_POSITION_COLUMN_WIDTH, border: true, group: "Person attributes" },
      { key: "category", label: "Category", width: 330, border: true, group: "Company attributes" },
      { key: "location", label: "Location", width: 185, border: true, group: "Company attributes" },
      { key: "type", label: "Type", width: 150, border: true, group: "Contact attributes" },
      { key: "contact", label: "Contact", width: 190, border: true, group: "Contact attributes" },
      { key: "email", label: "Email", width: 300, border: true, group: "Contact attributes" },
      { key: "phone", label: "Phone", width: 180, border: true, group: "Contact attributes" },
      { key: "linkedinUrl", label: "LinkedIn", width: 260, border: true, group: "Contact attributes" },
      { key: "website", label: "Website", width: 250, border: true, group: "Company attributes" },
      { key: "source", label: "Source", width: 170, border: true, group: "Company attributes" },
      { key: "fit", label: "Fit", width: 100, border: true, group: "AI enrichment" },
      { key: "status", label: "Status", width: 210, border: true, group: "Outreach" },
      { key: "revenue", label: "Revenue estimate", width: 170, border: true, group: "Company enrichment" },
      { key: "fundingStage", label: "Funding stage", width: 160, border: true, group: "Company enrichment" },
      { key: "totalFunding", label: "Total funding", width: 160, border: true, group: "Company enrichment" },
      { key: "foundedYear", label: "Founded", width: 130, border: true, group: "Company enrichment" },
      { key: "companyType", label: "Company type", width: 160, border: true, group: "Company enrichment" },
      { key: "techStack", label: "Tech stack", width: 190, border: true, group: "Company enrichment" },
      { key: "hiringSignal", label: "Hiring", width: 150, border: true, group: "Company enrichment" },
      { key: "seniority", label: "Seniority", width: 150, border: true, group: "Person enrichment" },
      { key: "department", label: "Department", width: 150, border: true, group: "Person enrichment" },
      { key: "roleType", label: "Role type", width: 160, border: true, group: "Person enrichment" },
      { key: "emailStatus", label: "Email status", width: 150, border: true, group: "Person enrichment" },
      { key: "provider", label: "Provider", width: 150, border: true, group: "Source filters" },
      { key: "payment", label: "Payment", width: 140, border: true, group: "Finance" },
      { key: "nextStep", label: "Next step", width: 250, border: true, group: "Outreach" },
      { key: "lastContacted", label: "Last contacted", width: 180, border: true, group: "Outreach" },
      { key: "campaignName", label: "Campaign", width: 190, border: false, group: "Signals" },
    ],
    [],
  );

  const leadTableColumns = useMemo(
    () =>
      leadTableBaseColumns.map((column) => ({
        ...column,
        width: leadColumnWidths[column.key] || column.width,
      })),
    [leadColumnWidths, leadTableBaseColumns],
  );

  useEffect(() => {
    setHiddenLeadColumnKeys((previous) => {
      const next = new Set(previous);

      DEFAULT_HIDDEN_LEAD_COLUMN_KEYS.forEach((columnKey) => {
        next.add(columnKey);
      });

      const merged = Array.from(next);

      if (merged.length === previous.length) return previous;

      return merged;
    });
  }, [scopeKey]);

  const visibleLeadColumns = useMemo(
    () => leadTableColumns.filter((column) => !hiddenLeadColumnKeys.includes(column.key)),
    [hiddenLeadColumnKeys, leadTableColumns],
  );

  const leadTableMinWidth = useMemo(
    () => LEAD_SELECTION_COLUMN_WIDTH + visibleLeadColumns.reduce((total, column) => total + column.width, 0) + LEAD_ADD_COLUMN_WIDTH,
    [visibleLeadColumns],
  );

  const hiddenLeadColumns = useMemo(
    () => leadTableColumns.filter((column) => hiddenLeadColumnKeys.includes(column.key)),
    [hiddenLeadColumnKeys, leadTableColumns],
  );

  const filteredHiddenLeadColumns = useMemo(() => {
    const query = columnSearchQuery.trim().toLowerCase();

    if (!query) return hiddenLeadColumns;

    return hiddenLeadColumns.filter((column) =>
      `${column.label} ${column.group}`.toLowerCase().includes(query),
    );
  }, [columnSearchQuery, hiddenLeadColumns]);

  const hiddenLeadColumnGroups = useMemo(() => {
    const groups = new Map<string, typeof filteredHiddenLeadColumns>();

    filteredHiddenLeadColumns.forEach((column) => {
      const current = groups.get(column.group) || [];
      groups.set(column.group, [...current, column]);
    });

    return Array.from(groups.entries());
  }, [filteredHiddenLeadColumns]);

  const sortFieldLabels: Record<LeadSortField, string> = {
    record: "Record ID",
    business: "Business",
    employees: "Employees",
    keyPerson: "Key person",
    position: "Position",
    fit: "Fit",
    lastContacted: "Last contacted",
  };

  const baseLeadListLabel =
    normalizedInitialRecordType === "company"
      ? "Companies"
      : normalizedInitialRecordType === "person"
        ? "People"
        : "All leads";

  const activeLeadListLabel =
    sourceFilter === "all"
      ? baseLeadListLabel
      : SOURCE_FILTER_OPTIONS.find((option) => option.value === sourceFilter)
          ?.label || baseLeadListLabel;

  useEffect(() => {
    if (!isSortMenuOpen && !isFilterMenuOpen && !isAddColumnMenuOpen && !isLeadListMenuOpen) return;

    syncFloatingMenuPositions();

    const handleWindowChange = () => {
      syncFloatingMenuPositions();
    };

    window.addEventListener("resize", handleWindowChange);
    window.addEventListener("scroll", handleWindowChange, true);

    return () => {
      window.removeEventListener("resize", handleWindowChange);
      window.removeEventListener("scroll", handleWindowChange, true);
    };
  }, [isSortMenuOpen, isFilterMenuOpen, isAddColumnMenuOpen, isLeadListMenuOpen, visibleLeadColumns.length, leadTableMinWidth]);

  useEffect(() => {
    const node = leadTableScrollRef.current;
    if (!node) return;

    const syncScrolledState = () => {
      setIsLeadTableScrolled(node.scrollLeft > 1);
    };

    syncScrolledState();
    node.addEventListener("scroll", syncScrolledState, { passive: true });

    return () => {
      node.removeEventListener("scroll", syncScrolledState);
    };
  }, [visibleLeadColumns.length, leadTableMinWidth]);

  function isLeadColumnVisible(columnKey: string) {
    return !hiddenLeadColumnKeys.includes(columnKey);
  }

  function hideLeadColumn(columnKey: string) {
    if (visibleLeadColumns.length <= 1) return;

    setHiddenLeadColumnKeys((previous) =>
      previous.includes(columnKey) ? previous : [...previous, columnKey],
    );
    setOpenLeadColumnMenuKey(null);
    setSelectedLeadCell(null);
  }

  function resetLeadColumns() {
    setHiddenLeadColumnKeys([...DEFAULT_HIDDEN_LEAD_COLUMN_KEYS]);
    setLeadColumnWidths({});
    setOpenLeadColumnMenuKey(null);
    setIsAddColumnMenuOpen(false);
  }

  function showLeadColumn(columnKey: string) {
    setHiddenLeadColumnKeys((previous) =>
      previous.filter((key) => key !== columnKey),
    );
    setColumnSearchQuery("");
    setIsAddColumnMenuOpen(false);
  }

  function getLeadTableColumnWidth(columnKey: string) {
    return (
      leadTableColumns.find((column) => column.key === columnKey)?.width ||
      LEAD_BUSINESS_COLUMN_WIDTH
    );
  }

  function startLeadColumnResize(
    columnKey: string,
    startWidth: number,
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    event.preventDefault();
    event.stopPropagation();

    const startX = event.clientX;
    const minWidth = Math.max(LEAD_COLUMN_MIN_WIDTH, columnKey === "email" ? 220 : 0, columnKey === "linkedinUrl" ? 180 : 0);
    const maxWidth = LEAD_COLUMN_MAX_WIDTH;

    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;

    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const delta = moveEvent.clientX - startX;
      const nextWidth = Math.max(
        minWidth,
        Math.min(maxWidth, Math.round(startWidth + delta)),
      );

      setLeadColumnWidths((previous) => ({
        ...previous,
        [columnKey]: nextWidth,
      }));
    };

    const handleMouseUp = () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  }

  function renderLeadColumnHeader(columnKey: string, label: string, withBorder = true) {
    if (!isLeadColumnVisible(columnKey)) return null;

    const isMenuOpen = openLeadColumnMenuKey === columnKey;
    const isStickyLeadBusiness = columnKey === "leadBusiness";
    const columnWidth = getLeadTableColumnWidth(columnKey);

    return (
      <th
        key={columnKey}
        className={[
          "group/header sticky top-0 relative h-10 px-3 text-left text-[11px] font-medium text-zinc-500 bg-white",
          isStickyLeadBusiness ? "z-[60] client-table-sticky-left-cell" : "z-40",
          isStickyLeadBusiness && isLeadTableScrolled
            ? "client-table-sticky-scroll-edge"
            : "",
          withBorder ? "border-r border-zinc-200" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        style={
          isStickyLeadBusiness
            ? {
                position: "sticky",
                left: LEAD_SELECTION_COLUMN_WIDTH,
                width: columnWidth,
                minWidth: columnWidth,
                backgroundColor: "#FFFFFF",
              }
            : undefined
        }
      >
        <div className="flex h-full min-w-0 items-center justify-between gap-2 pr-1">
          <span className="truncate">{label}</span>

          <div data-lead-column-menu className="relative flex shrink-0 items-center">
            <button
              type="button"
              aria-label={`${label} column actions`}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setOpenLeadColumnMenuKey((current) =>
                  current === columnKey ? null : columnKey,
                );
              }}
              className={[
                "grid h-6 w-6 place-items-center rounded-md text-zinc-400 opacity-0 transition-none hover:bg-zinc-100 hover:text-zinc-700 group-hover/header:opacity-100",
                isMenuOpen ? "bg-zinc-100 text-zinc-700 opacity-100" : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <span className="text-[18px] leading-none">⋯</span>
            </button>

            {isMenuOpen ? (
              <div
                className="absolute right-0 top-7 z-[9999] w-[190px] overflow-hidden rounded-[14px] bg-white p-1.5 shadow-[0_12px_40px_rgba(0,0,0,0.12),0_0_0_1px_rgba(0,0,0,0.06)]"
                onClick={(event) => event.stopPropagation()}
              >
                <button
                  type="button"
                  disabled={visibleLeadColumns.length <= 1}
                  onClick={() => hideLeadColumn(columnKey)}
                  className="flex w-full items-center justify-between rounded-[10px] px-2.5 py-2 text-left text-sm font-medium text-red-600 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <span>Delete column</span>
                </button>

                <button
                  type="button"
                  onClick={resetLeadColumns}
                  className="mt-1 flex w-full items-center justify-between rounded-[10px] px-2.5 py-2 text-left text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-100"
                >
                  <span>Reset columns</span>
                </button>
              </div>
            ) : null}
          </div>
        </div>

        <button
          type="button"
          aria-label={`Resize ${label} column`}
          title="Drag to resize column"
          className="lead-column-resize-handle opacity-0 transition-opacity group-hover/header:opacity-100"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
          onMouseDown={(event) =>
            startLeadColumnResize(columnKey, columnWidth, event)
          }
        />
      </th>
    );
  }

  const selectedVisibleLeadCount = useMemo(() => {
    return visibleRows.filter((row) => selectedLeadIds.includes(row.id)).length;
  }, [selectedLeadIds, visibleRows]);

  const allVisibleLeadsSelected =
    visibleRows.length > 0 && selectedVisibleLeadCount === visibleRows.length;

  const someVisibleLeadsSelected =
    selectedVisibleLeadCount > 0 && !allVisibleLeadsSelected;

  useEffect(() => {
    const filteredIdSet = new Set(filteredRows.map((row) => row.id));

    setSelectedLeadIds((previous) =>
      previous.filter((id) => filteredIdSet.has(id)),
    );
  }, [filteredRows]);

  useEffect(() => {
    if (!hasMoreRows) return;

    const node = loadMoreRef.current;
    if (!node) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const firstEntry = entries[0];
        if (!firstEntry?.isIntersecting) return;

        setVisibleLimit((current) =>
          Math.min(current + LOAD_MORE_ROWS, filteredRows.length),
        );
      },
      {
        root: null,
        rootMargin: "260px",
        threshold: 0,
      },
    );

    observer.observe(node);

    return () => {
      observer.disconnect();
    };
  }, [filteredRows.length, hasMoreRows]);

  const hasActiveMenuFilter = sourceFilter !== "all" || activeLeadFilters.length > 0;

  const activeSourceLabel =
    SOURCE_FILTER_OPTIONS.find((item) => item.value === sourceFilter)?.label ??
    "";

  const filteredLeadFilterDefinitions = useMemo(() => {
    const query = filterSearchQuery.trim().toLowerCase();

    if (!query) return LEAD_FILTER_DEFINITIONS;

    return LEAD_FILTER_DEFINITIONS.filter((filter) =>
      `${filter.label} ${filter.group}`.toLowerCase().includes(query),
    );
  }, [filterSearchQuery]);

  const activeFilterDefinition =
    LEAD_FILTER_DEFINITIONS.find((filter) => filter.key === activeFilterKey) ||
    LEAD_FILTER_DEFINITIONS[0];

  const activeFilterOptions = activeFilterDefinition
    ? LEAD_FILTER_OPTIONS[activeFilterDefinition.key] || []
    : [];

  function applyLeadFilter(
    filter: LeadFilterDefinition,
    option: LeadFilterOption,
  ) {
    const nextFilter: ActiveLeadFilter = {
      key: filter.key,
      label: filter.label,
      operatorLabel: option.operatorLabel || (filter.key === "source" ? "is" : "is any of"),
      value: option.value,
      valueLabel: option.label,
    };

    setActiveLeadFilters((previous) => [
      ...previous.filter((item) => item.key !== filter.key),
      nextFilter,
    ]);

    if (filter.key === "source") {
      setSourceFilter(option.value as SourceFilter);
    }
  }

  function removeLeadFilter(filterKey: LeadFilterKey) {
    setActiveLeadFilters((previous) =>
      previous.filter((item) => item.key !== filterKey),
    );

    if (filterKey === "source") {
      setSourceFilter("all");
    }
  }

  function clearAllLeadFilters() {
    setActiveLeadFilters([]);
    setSourceFilter("all");
  }

  function getEmptyMessage() {
    if (showEmptyLoading) return "Loading leads...";
    if (!authUid) return "Sign in to see leads.";
    if (!ownerUidForProjectReads) return "No workspace selected.";
    if (!projectId) return "No project selected.";
    if (!hasProjectAccess) return "You do not have access to this project.";

    return "No leads found yet.";
  }

  function getConvertedClientId(row: MentionRow) {
    return getSignalStatusDocId(row.id);
  }

  function getCampaignAndTargetIds(rowId: string) {
    const match = rowId.match(/^campaign:([^:]+):target:(.+)$/);

    return {
      campaignId: match?.[1] || "",
      targetId: match?.[2] || "",
    };
  }

  async function createClientFromLead(row: MentionRow) {
    if (!scopeReady || !ownerUidForProjectReads || !projectId) return "";

    const clientId = getConvertedClientId(row);
    const workId = `${clientId}_work`;

    const existingMeta = leadMetaById[row.id];

    const leadName = existingMeta?.leadName || getDisplayLeadName(row);
    const companyName = existingMeta?.companyName || row.companyName || "";
    const companyEmployees = existingMeta?.companyEmployees || row.companyEmployees || "";
    const companyDomain = row.companyDomain || "";

    const rawSource = existingMeta?.source || row.source || "Direct";
    const sourceMeta = sourceMetaFromText(rawSource);
    const sourceLabel = sourceMeta.label || rawSource || "Direct";
    const sourceKey = String(sourceMeta.key || "");
    const sourceDomain = sourceMeta.domain || row.logoDomain || "";

    const campaignName = getDisplayCampaignName(row);
    const { campaignId, targetId } = getCampaignAndTargetIds(row.id);

    const activeWork =
      campaignName && campaignName !== "Campaign"
        ? campaignName
        : "New client work";

    const baseClientData = {
      id: clientId,
      clientId,

      name: leadName,
      clientName: leadName,
      leadName,

      companyName,
      company: companyName,
      organization: companyName,
      companyEmployees,
      employees: companyEmployees,
      employeeCount: companyEmployees,
      companyDomain,

      source: sourceLabel,
      sourceKey,
      sourcePlatform: sourceKey,
      sourceSlug: sourceKey,
      logoDomain: sourceDomain,

      campaignName,
      campaignId,
      targetId,

      convertedFromLeadId: row.id,
      convertedFromType: row.type,
      convertedFromSignalStatus: row.status,

      status: "active",
      lifecycleStatus: "client",
      active: true,
      archived: false,
      deleted: false,

      needsWorkDescription: true,

      ownerUid: ownerUidForProjectReads,
      ownerUidForReads: ownerUidForProjectReads,
      businessId: ownerUidForProjectReads,
      workspaceId: ownerUidForProjectReads,
      projectId,

      convertedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const workData = {
      id: workId,
      workId,
      clientWorkId: workId,

      clientId,
      clientName: leadName,
      client: leadName,
      customerName: leadName,
      contactName: leadName,

      companyName,
      company: companyName,
      organization: companyName,
      businessName: companyName,
      companyEmployees,
      employees: companyEmployees,
      employeeCount: companyEmployees,
      companyDomain,

      source: sourceLabel,
      sourceKey,
      sourcePlatform: sourceKey,
      sourceSlug: sourceKey,
      logoDomain: sourceDomain,

      activeWork,
      active_work: activeWork,
      currentWork: activeWork,
      currentProject: activeWork,
      currentProjectName: activeWork,
      serviceName: activeWork,
      projectName: activeWork,
      workName: activeWork,
      name: activeWork,

      paymentStatus: "unpaid",
      payment_status: "unpaid",
      stripeStatus: "unpaid",
      paid: false,

      status: "active",
      state: "active",
      workStatus: "active",
      serviceStatus: "active",
      active: true,
      archived: false,
      deleted: false,

      needsWorkDescription: true,

      campaignName,
      campaignId,
      targetId,

      convertedFromLeadId: row.id,
      convertedFromType: row.type,
      convertedFromSignalStatus: row.status,

      ownerUid: ownerUidForProjectReads,
      ownerUidForReads: ownerUidForProjectReads,
      businessId: ownerUidForProjectReads,
      workspaceId: ownerUidForProjectReads,
      projectId,

      createdAt: serverTimestamp(),
      convertedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      lastActivityAt: serverTimestamp(),
    };

    await Promise.all([
      setDoc(
        projectDoc(ownerUidForProjectReads, projectId, "Clients", clientId),
        baseClientData,
        { merge: true },
      ),

      setDoc(
        projectDoc(ownerUidForProjectReads, projectId, "ClientWorks", workId),
        workData,
        { merge: true },
      ),

      setDoc(
        projectDoc(
          ownerUidForProjectReads,
          projectId,
          "Clients",
          clientId,
          "Works",
          workId,
        ),
        workData,
        { merge: true },
      ),
    ]);

    return clientId;
  }

  async function updateFollowUpStatus(row: MentionRow, status: FollowUpStatus) {
    if (!scopeReady || !ownerUidForProjectReads || !projectId) return;

    setSavingFollowUpId(row.id);

    try {
      const statusDocId = getSignalStatusDocId(row.id);
      const convertedClientId =
        status === "became_client" ? await createClientFromLead(row) : "";

      await setDoc(
        projectDoc(
          ownerUidForProjectReads,
          projectId,
          "LeadSignalStatuses",
          statusDocId,
        ),
        {
          id: statusDocId,
          rowId: row.id,
          status,
          statusLabel: FOLLOW_UP_STATUS_LABELS[status],
          lastTouch: leadMetaById[row.id]?.lastTouch || "",
          dateContacted:
            leadMetaById[row.id]?.dateContacted ||
            formatDateInputFromMs(row.timestampMs),
          convertedClientId,
          isClient: status === "became_client",
          title: row.title,
          description: row.description,
          leadName: getDisplayLeadName(row),
          campaignName: getDisplayCampaignName(row),
          source: row.source,
          sourceKey: row.sourceKey,
          type: row.type,
          signalStatus: row.status,
          logoDomain: row.logoDomain,
          href: row.href || "",
          companyName: row.companyName || "",
          companyEmployees: leadMetaById[row.id]?.companyEmployees || row.companyEmployees || "",
          revenueEstimate: leadMetaById[row.id]?.revenueEstimate || row.revenueEstimate || row.revenue || "",
          fundingStage: leadMetaById[row.id]?.fundingStage || row.fundingStage || "",
          lastFunding: leadMetaById[row.id]?.lastFunding || row.lastFunding || row.fundingStage || "",
          totalFunding: leadMetaById[row.id]?.totalFunding || row.totalFunding || "",
          foundedYear: leadMetaById[row.id]?.foundedYear || row.foundedYear || "",
          companyLocation: leadMetaById[row.id]?.companyLocation || row.companyLocation || row.location || "",
          companyType: leadMetaById[row.id]?.companyType || row.companyType || "",
          techStack: leadMetaById[row.id]?.techStack || row.techStack || "",
          hiringSignal: leadMetaById[row.id]?.hiringSignal || row.hiringSignal || "",
          seniority: leadMetaById[row.id]?.seniority || row.seniority || "",
          department: leadMetaById[row.id]?.department || row.department || "",
          roleType: leadMetaById[row.id]?.roleType || row.roleType || "",
          emailStatus: leadMetaById[row.id]?.emailStatus || row.emailStatus || "",
          provider: leadMetaById[row.id]?.provider || row.provider || row.source || "",
          companyDomain: row.companyDomain || "",
          ownerUid: ownerUidForProjectReads,
          projectId,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    } catch (error) {
      console.error("Failed to update lead status", error);
    } finally {
      setSavingFollowUpId(null);
      setOpenFollowUpMenuId(null);
    }
  }

  useEffect(() => {
    if (!scopeReady || !ownerUidForProjectReads || !projectId) return;

    const rowsToConvert = visibleRows.filter((row) => {
      const metaStatus = leadMetaById[row.id]?.status;
      const localStatus = followUpStatuses[row.id];
      const currentStatus = metaStatus || localStatus;

      if (currentStatus !== "became_client") return false;
      if (convertedClientWorkBackfillRef.current.has(row.id)) return false;

      return true;
    });

    if (rowsToConvert.length === 0) return;

    rowsToConvert.forEach((row) => {
      convertedClientWorkBackfillRef.current.add(row.id);
    });

    void Promise.all(rowsToConvert.map((row) => createClientFromLead(row))).catch(
      (error) => {
        console.error("Failed to backfill became-client rows", error);

        rowsToConvert.forEach((row) => {
          convertedClientWorkBackfillRef.current.delete(row.id);
        });
      },
    );
  }, [
    scopeReady,
    ownerUidForProjectReads,
    projectId,
    visibleRows,
    leadMetaById,
    followUpStatuses,
  ]);


  async function updateLeadMeta(
    row: MentionRow,
    patch: Partial<
      Pick<
        LeadMeta,
        | "leadName"
        | "companyName"
        | "companyEmployees"
        | "position"
        | "category"
        | "location"
        | "website"
        | "email"
        | "phone"
        | "linkedinUrl"
        | "fitScore"
        | "source"
        | "lastTouch"
        | "dateContacted"
        | "contactType"
        | "revenue"
        | "paymentStatus"
        | "revenueEstimate"
        | "fundingStage"
        | "lastFunding"
        | "totalFunding"
        | "foundedYear"
        | "companyLocation"
        | "companyType"
        | "techStack"
        | "hiringSignal"
        | "seniority"
        | "department"
        | "roleType"
        | "emailStatus"
        | "provider"
      >
    >,
  ) {
    if (!scopeReady || !ownerUidForProjectReads || !projectId) return;

    const statusDocId = getSignalStatusDocId(row.id);
    const existingMeta = leadMetaById[row.id];
    const currentStatus = existingMeta?.status || followUpStatuses[row.id];

    const nextLeadName =
      patch.leadName !== undefined
        ? patch.leadName
        : existingMeta?.leadName || getDisplayLeadName(row);

    const nextCompanyName =
      patch.companyName !== undefined
        ? patch.companyName
        : existingMeta?.companyName || row.companyName || "";

    const nextSource =
      patch.source !== undefined
        ? sourceMetaFromText(patch.source).label
        : existingMeta?.source || row.source || "Direct";

    const nextSourceMeta = sourceMetaFromText(nextSource);

    setSavingLeadMetaId(row.id);

    try {
      await setDoc(
        projectDoc(
          ownerUidForProjectReads,
          projectId,
          "LeadSignalStatuses",
          statusDocId,
        ),
        {
          id: statusDocId,
          rowId: row.id,
          ...(currentStatus
            ? {
                status: currentStatus,
                statusLabel: FOLLOW_UP_STATUS_LABELS[currentStatus],
              }
            : {}),
          leadName: nextLeadName,
          companyName: nextCompanyName,
          companyEmployees:
            patch.companyEmployees !== undefined
              ? patch.companyEmployees
              : existingMeta?.companyEmployees || row.companyEmployees || "",
          companyDomain: row.companyDomain || "",
          position:
            patch.position !== undefined
              ? patch.position
              : existingMeta?.position || row.position || "",
          category:
            patch.category !== undefined
              ? patch.category
              : existingMeta?.category || row.category || "",
          location:
            patch.location !== undefined
              ? patch.location
              : existingMeta?.location || row.location || "",
          website:
            patch.website !== undefined
              ? cleanWebsiteLabel(patch.website)
              : existingMeta?.website || row.website || "",
          email:
            patch.email !== undefined
              ? patch.email
              : existingMeta?.email || row.email || "",
          phone:
            patch.phone !== undefined
              ? patch.phone
              : existingMeta?.phone || row.phone || "",
          linkedinUrl:
            patch.linkedinUrl !== undefined
              ? patch.linkedinUrl
              : existingMeta?.linkedinUrl || row.linkedinUrl || "",
          fitScore:
            patch.fitScore !== undefined
              ? patch.fitScore
              : existingMeta?.fitScore || row.fitScore || "",
          source: nextSource,
          sourceKey: nextSourceMeta.key,
          logoDomain: nextSourceMeta.domain,
          lastTouch:
            patch.lastTouch !== undefined
              ? patch.lastTouch
              : existingMeta?.lastTouch || "",
          dateContacted:
            patch.dateContacted !== undefined
              ? patch.dateContacted
              : existingMeta?.dateContacted || "",
          contactType:
            patch.contactType !== undefined
              ? patch.contactType
              : existingMeta?.contactType || row.contactType || "lead",
          revenue:
            patch.revenue !== undefined
              ? patch.revenue
              : existingMeta?.revenue || row.revenue || "",
          paymentStatus:
            patch.paymentStatus !== undefined
              ? patch.paymentStatus
              : existingMeta?.paymentStatus || row.paymentStatus || "Draft",
          revenueEstimate:
            patch.revenueEstimate !== undefined
              ? patch.revenueEstimate
              : patch.revenue !== undefined
                ? patch.revenue
                : existingMeta?.revenueEstimate || row.revenueEstimate || row.revenue || "",
          fundingStage:
            patch.fundingStage !== undefined
              ? patch.fundingStage
              : existingMeta?.fundingStage || row.fundingStage || "",
          lastFunding:
            patch.lastFunding !== undefined
              ? patch.lastFunding
              : patch.fundingStage !== undefined
                ? patch.fundingStage
                : existingMeta?.lastFunding || row.lastFunding || row.fundingStage || "",
          totalFunding:
            patch.totalFunding !== undefined
              ? patch.totalFunding
              : existingMeta?.totalFunding || row.totalFunding || "",
          foundedYear:
            patch.foundedYear !== undefined
              ? patch.foundedYear
              : existingMeta?.foundedYear || row.foundedYear || "",
          companyLocation:
            patch.companyLocation !== undefined
              ? patch.companyLocation
              : existingMeta?.companyLocation || row.companyLocation || row.location || "",
          companyType:
            patch.companyType !== undefined
              ? patch.companyType
              : existingMeta?.companyType || row.companyType || "",
          techStack:
            patch.techStack !== undefined
              ? patch.techStack
              : existingMeta?.techStack || row.techStack || "",
          hiringSignal:
            patch.hiringSignal !== undefined
              ? patch.hiringSignal
              : existingMeta?.hiringSignal || row.hiringSignal || "",
          seniority:
            patch.seniority !== undefined
              ? patch.seniority
              : existingMeta?.seniority || row.seniority || "",
          department:
            patch.department !== undefined
              ? patch.department
              : existingMeta?.department || row.department || "",
          roleType:
            patch.roleType !== undefined
              ? patch.roleType
              : existingMeta?.roleType || row.roleType || "",
          emailStatus:
            patch.emailStatus !== undefined
              ? patch.emailStatus
              : existingMeta?.emailStatus || row.emailStatus || "",
          provider:
            patch.provider !== undefined
              ? patch.provider
              : existingMeta?.provider || row.provider || row.source || "",
          ownerUid: ownerUidForProjectReads,
          projectId,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    } catch (error) {
      console.error("Failed to update lead meta", error);
    } finally {
      setSavingLeadMetaId(null);
    }
  }

  function isLeadCellSelected(rowId: string, columnKey: string) {
    return (
      selectedLeadCell?.rowId === rowId &&
      selectedLeadCell.columnKey === columnKey
    );
  }

  function getLeadCellClass(
    rowId: string,
    columnKey: string,
    className: string,
  ) {
    return [
      className,
      "relative",
      "transition-colors",
      isLeadCellSelected(rowId, columnKey) ? "client-table-selected-cell" : "",
    ]
      .filter(Boolean)
      .join(" ");
  }

  function selectLeadCell(rowId: string, columnKey: string) {
    setSelectedLeadCell({ rowId, columnKey });
  }

  function toggleLeadSelection(rowId: string) {
    setSelectedLeadCell(null);

    setSelectedLeadIds((previous) => {
      if (previous.includes(rowId)) {
        return previous.filter((id) => id !== rowId);
      }

      return [...previous, rowId];
    });
  }

  function toggleAllVisibleLeads() {
    setSelectedLeadCell(null);

    setSelectedLeadIds((previous) => {
      const visibleIds = visibleRows.map((row) => row.id);
      const visibleIdSet = new Set(visibleIds);

      if (allVisibleLeadsSelected) {
        return previous.filter((id) => !visibleIdSet.has(id));
      }

      const next = new Set(previous);
      visibleIds.forEach((id) => next.add(id));

      return Array.from(next);
    });
  }

  async function deleteSelectedLeads() {
    if (
      !scopeReady ||
      !ownerUidForProjectReads ||
      !projectId ||
      selectedLeadIds.length === 0
    ) {
      return;
    }

    const selectedIdSet = new Set(selectedLeadIds);
    const rowsToDelete = filteredRows.filter((row) => selectedIdSet.has(row.id));

    if (rowsToDelete.length === 0) {
      setSelectedLeadIds([]);
      setIsBulkActionMenuOpen(false);
      return;
    }

    setBulkDeleting(true);

    try {
      await Promise.all(
        rowsToDelete.map((row) => {
          const statusDocId = getSignalStatusDocId(row.id);
          const existingMeta = leadMetaById[row.id];
          const currentStatus =
            existingMeta?.status || followUpStatuses[row.id] || "reached_out";

          return setDoc(
            projectDoc(
              ownerUidForProjectReads,
              projectId,
              "LeadSignalStatuses",
              statusDocId,
            ),
            {
              id: statusDocId,
              rowId: row.id,
              status: currentStatus,
              statusLabel: FOLLOW_UP_STATUS_LABELS[currentStatus],
              leadName: existingMeta?.leadName || getDisplayLeadName(row),
              companyName: existingMeta?.companyName || row.companyName || "",
              companyDomain: row.companyDomain || "",
              source: existingMeta?.source || row.source || "Direct",
              sourceKey: existingMeta?.sourceKey || row.sourceKey,
              logoDomain: existingMeta?.logoDomain || row.logoDomain,
              lastTouch: existingMeta?.lastTouch || "",
              dateContacted:
                existingMeta?.dateContacted ||
                formatDateInputFromMs(row.timestampMs),
              deleted: true,
              archived: true,
              deletedAt: serverTimestamp(),
              ownerUid: ownerUidForProjectReads,
              projectId,
              updatedAt: serverTimestamp(),
            },
            { merge: true },
          );
        }),
      );

      setSelectedLeadIds([]);
      setSelectedLeadCell(null);
      setIsBulkActionMenuOpen(false);
    } catch (error) {
      console.error("Failed to delete selected leads", error);
    } finally {
      setBulkDeleting(false);
    }
  }

  async function deleteLeadRow(row: MentionRow) {
    if (!scopeReady || !ownerUidForProjectReads || !projectId) return;

    const existingMeta = leadMetaById[row.id];
    const currentStatus = existingMeta?.status || followUpStatuses[row.id] || "reached_out";
    const sourceMeta = sourceMetaFromText(existingMeta?.source || row.source || "Direct");
    const statusDocId = getSignalStatusDocId(row.id);

    setBulkDeleting(true);

    try {
      await setDoc(
        projectDoc(
          ownerUidForProjectReads,
          projectId,
          "LeadSignalStatuses",
          statusDocId,
        ),
        {
          id: statusDocId,
          rowId: row.id,
          status: currentStatus,
          statusLabel: FOLLOW_UP_STATUS_LABELS[currentStatus],
          leadName: existingMeta?.leadName || getDisplayLeadName(row),
          companyName: existingMeta?.companyName || row.companyName || "",
          companyEmployees: existingMeta?.companyEmployees || row.companyEmployees || "",
          position: existingMeta?.position || row.position || "",
          companyDomain: row.companyDomain || "",
          source: existingMeta?.source || row.source || "Direct",
          sourceKey: existingMeta?.sourceKey || sourceMeta.key,
          logoDomain: existingMeta?.logoDomain || sourceMeta.domain || row.logoDomain,
          lastTouch: existingMeta?.lastTouch || "",
          dateContacted:
            existingMeta?.dateContacted || formatDateInputFromMs(row.timestampMs),
          deleted: true,
          archived: true,
          deletedAt: serverTimestamp(),
          ownerUid: ownerUidForProjectReads,
          projectId,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      setSelectedLeadIds((previous) => previous.filter((id) => id !== row.id));
      setSelectedLeadCell(null);
      setOpenLeadRowMenuId(null);
    } catch (error) {
      console.error("Failed to delete lead row", error);
    } finally {
      setBulkDeleting(false);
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
        fontFamily: '"OpenRunde","Inter",ui-sans-serif,system-ui,sans-serif',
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
          OpenRunde, "Open Runde", Inter, ui-sans-serif, system-ui, sans-serif;
        letter-spacing: -0.02em;
      }

      .bantico-campaigns-shell {
        -ms-overflow-style: none;
        scrollbar-width: none;
      }

      .bantico-campaigns-shell::-webkit-scrollbar {
        width: 0px;
        height: 0px;
        display: none;
      }

      .bantico-campaigns-shell .hide-scrollbar,
      .bantico-campaigns-shell .campaign-table-scroll,
      .bantico-campaigns-shell .campaign-leads-scroll {
        -ms-overflow-style: none;
        scrollbar-width: none;
      }

      .bantico-campaigns-shell .hide-scrollbar::-webkit-scrollbar,
      .bantico-campaigns-shell .campaign-table-scroll::-webkit-scrollbar,
      .bantico-campaigns-shell .campaign-leads-scroll::-webkit-scrollbar {
        width: 0px;
        height: 0px;
        display: none;
      }

      .campaign-table-scroll {
        -ms-overflow-style: none;
        scrollbar-width: none;
      }

      .campaign-table-scroll::-webkit-scrollbar {
        width: 0px;
        height: 0px;
        display: none;
      }

      .campaign-table-scroll th.sticky,
      .campaign-table-scroll td.sticky {
        background-clip: padding-box;
      }

      .campaign-table-scroll thead th.sticky {
        background-color: #ffffff;
      }

      .campaign-table-scroll tbody td.sticky {
        background-color: #ffffff;
      }

      .client-table-sticky-left-cell {
        background-color: #ffffff;
        background-clip: padding-box;
      }

      .lead-column-resize-handle {
        position: absolute;
        top: 0;
        right: -3px;
        z-index: 90;
        height: 100%;
        width: 7px;
        cursor: col-resize;
        touch-action: none;
      }

      .lead-column-resize-handle::after {
        content: "";
        position: absolute;
        top: 8px;
        bottom: 8px;
        left: 3px;
        width: 1px;
        border-radius: 999px;
        background: transparent;
      }

      .lead-column-resize-handle:hover::after,
      .lead-column-resize-handle[data-resizing="true"]::after {
        background: #4f3bf4;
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
        background: rgba(24, 25, 37, 0.24);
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
        background: linear-gradient(90deg, rgba(24, 25, 37, 0.07), rgba(24, 25, 37, 0));
      }

      .client-table-selected-cell::after {
        z-index: 70;
      }

      .client-table-has-selected-rows thead th {
        box-shadow: inset 0 -2px 0 #4F3BF4 !important;
      }

      .client-table-selected-column-header {
        background-color: #ffffff !important;
        box-shadow: inset 0 -2px 0 #4F3BF4 !important;
      }

      .client-table-selected-column-cell {
        background-color: #f5f3ff !important;
      }

      .client-work-row-selected > .client-table-selected-column-cell {
        background-color: #f1efff !important;
      }

      .client-table-selected-cell {
        z-index: 5;
        overflow: visible;
        isolation: isolate;
        outline: none !important;
        box-shadow: none !important;
      }

      .client-table-selected-cell::after {
        content: "";
        pointer-events: none;
        position: absolute;
        top: -2px;
        right: -2px;
        bottom: -2px;
        left: -2px;
        z-index: 60;
        border: 2px solid #4F3BF4;
        border-radius: 0;
        box-sizing: border-box;
      }

      .client-work-row-selected > .client-table-selected-cell {
        border-color: transparent !important;
      }

      .client-work-row-selected > .client-table-selected-cell::after {
        top: 0;
        right: -2px;
        bottom: -2px;
        left: -2px;
        border-top-width: 0;
      }

      .client-work-row-selected > td {
        background-color: #f1efff !important;
        border-bottom-color: rgba(79, 59, 244, 0.22);
      }

      .client-work-row-selected > td.sticky {
        background-color: #f1efff !important;
      }

      .client-work-row:not(.client-work-row-selected):hover > td {
        background-color: var(--bg-a1);
      }

      .client-work-row:not(.client-work-row-selected):hover > .client-table-sticky-left-cell {
        background-color: #f7f7f7 !important;
      }

      .client-work-row:not(.client-work-row-selected):hover > td.sticky {
        background-color: #f7f7f7 !important;
      }

      .client-work-row-selected:hover > td {
        background-color: #f1efff !important;
      }

      .client-work-row-selected:hover > td.sticky {
        background-color: #f1efff !important;
      }

      .client-work-row-selected + .client-work-row-selected > td {
        border-top-color: rgba(79, 59, 244, 0.22);
      }

      .client-table-selected-cell input,
      .client-table-selected-cell input:hover,
      .client-table-selected-cell input:focus,
      .client-table-selected-cell input:focus-visible {
        border: 0 !important;
        outline: none !important;
        box-shadow: none !important;
        background: transparent !important;
      }

      .lead-inline-date-input::-webkit-calendar-picker-indicator,
      .lead-inline-date-input::-webkit-inner-spin-button,
      .lead-inline-date-input::-webkit-clear-button {
        display: none;
        -webkit-appearance: none;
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

      .lead-row-drag-dots {
        display: inline-flex;
        height: 16px;
        width: 8px;
        flex-shrink: 0;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 2px;
        color: currentColor;
      }

      .lead-row-drag-dots > span {
        display: block;
        height: 3px;
        width: 3px;
        border-radius: 9999px;
        background: currentColor;
      }
    `}</style>

    <div className="relative flex h-full min-h-0 min-w-0 cursor-default flex-col overflow-hidden text-[var(--fg-3)] antialiased">
      <header className="flex h-[64px] shrink-0 items-center gap-3 border-b border-[#F7F7F7] px-5 sm:px-6 lg:px-8">
        <button
          type="button"
          className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-[#f5f4f1]"
        >
          <UsersRound className="h-4 w-4 text-[#202020]" strokeWidth={2.1} />
        </button>

        <div className="min-w-0">
          <h1 className="text-[18px] font-semibold tracking-[-0.02em] text-[#191919]">
            Leads
          </h1>
          <p className="mt-0.5 text-[13px] leading-4 text-[#6f6b66]">
            {showEmptyLoading ? " " : filteredRows.length} leads
          </p>
        </div>
      </header>

      <main
        data-page-scroll
        className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-5 pb-24 pt-4 sm:px-6 lg:px-8 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <div className="flex w-full flex-1 flex-col gap-0 pb-32 pt-0">
          <div className="mt-0 flex h-12 w-full items-center justify-between gap-4 border-b border-zinc-200">
            <div className="flex min-w-0 flex-1 items-center gap-2">
             
             
              <div className="relative w-full md:max-w-[340px]">
                <Search
                  size={14}
                  className="pointer-events-none absolute left-2.5 top-1/2 z-10 -translate-y-1/2 text-[var(--fg-2)]"
                />

                <input
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Search leads..."
                  className="h-8 w-full rounded-[8px] bg-[var(--bg-2)] px-3 pl-8 text-sm font-medium text-[var(--fg-4)] outline-none transition-all placeholder:text-[var(--fg-1)] focus:ring-2 focus:ring-[var(--brand-ring)]"
                />
              </div>



               <div ref={leadListMenuRef} className="relative shrink-0">
                <button
                  ref={leadListButtonRef}
                  type="button"
                  onClick={() => {
                    setLeadListMenuPosition(
                      getFloatingMenuPosition(leadListButtonRef.current, 300, "left"),
                    );
                    setIsLeadListMenuOpen((current) => !current);
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-white px-2.5 text-sm font-medium text-[var(--fg-4)] shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)] transition-all hover:shadow-[0px_1px_1px_rgba(0,0,0,0.12),0px_0px_0px_1px_rgba(0,0,0,0.10)] active:scale-[0.99]"
                >
                  <span className="max-w-[170px] truncate">{activeLeadListLabel}</span>
                  <ChevronsUpDown
                    size={13}
                    className="text-[var(--fg-2)]"
                  />
                </button>

                {isLeadListMenuOpen && typeof document !== "undefined"
                  ? createPortal(
                      <div
                        data-lead-list-menu
                        className="fixed z-[99999] w-[300px] overflow-hidden rounded-[14px] bg-white p-1.5 shadow-[0_12px_40px_rgba(0,0,0,0.12),0_0_0_1px_rgba(0,0,0,0.06)]"
                        style={{
                          top: leadListMenuPosition.top,
                          left: leadListMenuPosition.left,
                        }}
                      >
                        <div className="px-2 py-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--fg-1)]">
                          Lists
                        </div>

                        {SOURCE_FILTER_OPTIONS.slice(0, 6).map((option) => {
                          const isActive = sourceFilter === option.value;

                          return (
                            <button
                              key={option.value}
                              type="button"
                              onClick={() => {
                                setSourceFilter(option.value);
                                setIsLeadListMenuOpen(false);
                              }}
                              className={[
                                "flex h-8 w-full items-center justify-between rounded-[9px] px-2 text-left text-sm font-medium transition-colors",
                                isActive
                                  ? "bg-[#F5F5F5] text-[var(--fg-4)]"
                                  : "text-[var(--fg-3)] hover:bg-[#F7F7F7] hover:text-[var(--fg-4)]",
                              ].join(" ")}
                            >
                              <span className="truncate">{option.label}</span>
                              {isActive ? (
                                <Check
                                  size={14}
                                  className="text-[var(--fg-2)]"
                                />
                              ) : null}
                            </button>
                          );
                        })}

                        <div className="my-1 h-px bg-[var(--bg-3)]" />

                        <button
                          type="button"
                          onClick={() => setIsLeadListMenuOpen(false)}
                          className="flex h-8 w-full items-center gap-2 rounded-[9px] px-2 text-left text-sm font-medium text-[var(--fg-3)] transition-colors hover:bg-[#F7F7F7] hover:text-[var(--fg-4)]"
                        >
                          <span className="text-[15px] leading-none text-[var(--fg-2)]">+</span>
                          <span>Create list</span>
                        </button>
                      </div>,
                      document.body,
                    )
                  : null}
              </div>


              <button
                type="button"
                title="Add companies or people to this list"
                onClick={() => {
                  setAddLeadsPrompt("");
                  setAddLeadsMode(
                    normalizedInitialRecordType === "person" ? "people" : "companies",
                  );
                  setIsAddLeadsModalOpen(true);
                }}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] bg-white px-2.5 text-sm font-medium text-[var(--fg-4)] shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)] transition-all hover:shadow-[0px_1px_1px_rgba(0,0,0,0.12),0px_0px_0px_1px_rgba(0,0,0,0.10)] active:scale-[0.99]"
              >
                <span className="text-[15px] leading-none text-[var(--fg-2)]">+</span>
                <span>Add Leads</span>
              </button>

              {isAddLeadsModalOpen && typeof document !== "undefined"
                ? createPortal(
                    <div
                      className="fixed inset-0 z-[99999] bg-black/[0.08] backdrop-blur-[1.5px]"
                      onClick={() => setIsAddLeadsModalOpen(false)}
                    >
                      <div
                        className="absolute left-1/2 top-[118px] w-[616px] max-w-[calc(100vw-32px)] -translate-x-1/2 overflow-hidden rounded-[10px] border border-[#E9E9E7] bg-white shadow-[0px_20px_60px_rgba(0,0,0,0.16),0px_1px_2px_rgba(0,0,0,0.08)]"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <div className="flex h-[52px] items-center justify-between border-b border-[#EFEFEB] px-[18px]">
                          <h2 className="text-[14px] font-semibold leading-none tracking-[-0.02em] text-[#202020]">
                            Add leads
                          </h2>

                          <button
                            type="button"
                            onClick={() => setIsAddLeadsModalOpen(false)}
                            className="grid h-7 w-7 place-items-center rounded-[6px] text-[18px] font-normal leading-none text-[#9A9995] hover:bg-[#F4F4F2] hover:text-[#44413C]"
                            aria-label="Close add leads modal"
                          >
                            ×
                          </button>
                        </div>

                        <div className="px-[18px] pb-[18px] pt-[16px]">
                          <div className="mb-3 inline-flex h-8 items-center gap-0.5 rounded-[5px] bg-[var(--bg-a1)] p-px">
                            <button
                              type="button"
                              onClick={() => setAddLeadsMode("companies")}
                              className={[
                                "relative z-10 flex h-[30px] items-center justify-center rounded-full px-3 text-[13px] font-medium tracking-[-0.02em]",
                                addLeadsMode === "companies"
                                  ? "text-[var(--fg-4)]"
                                  : "text-[var(--fg-2)] transition-colors hover:text-[var(--fg-4)]",
                              ].join(" ")}
                            >
                              {addLeadsMode === "companies" ? (
                                <motion.span
                                  layoutId="add-leads-mode-pill"
                                  className="absolute inset-0 rounded-[7px] bg-white shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)]"
                                  transition={{
                                    type: "spring",
                                    stiffness: 420,
                                    damping: 34,
                                    mass: 0.7,
                                  }}
                                />
                              ) : null}
                              <span className="relative z-10">Add companies</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => setAddLeadsMode("people")}
                              className={[
                                "relative z-10 flex h-[30px] items-center justify-center rounded-full px-3 text-[13px] font-medium tracking-[-0.02em]",
                                addLeadsMode === "people"
                                  ? "text-[var(--fg-4)]"
                                  : "text-[var(--fg-2)] transition-colors hover:text-[var(--fg-4)]",
                              ].join(" ")}
                            >
                              {addLeadsMode === "people" ? (
                                <motion.span
                                  layoutId="add-leads-mode-pill"
                                  className="absolute inset-0 rounded-[7px] bg-white shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)]"
                                  transition={{
                                    type: "spring",
                                    stiffness: 420,
                                    damping: 34,
                                    mass: 0.7,
                                  }}
                                />
                              ) : null}
                              <span className="relative z-10">Add people</span>
                            </button>
                          </div>

                          <label className="mb-2 block text-[12px] font-medium leading-none tracking-[-0.01em] text-[#6F6B66]">
                            What are you looking for? <span className="text-[#8677FF]">*</span>
                          </label>

                          <textarea
                            value={addLeadsPrompt}
                            onChange={(event) => setAddLeadsPrompt(event.target.value)}
                            autoFocus
                            placeholder={
                              addLeadsMode === "companies"
                                ? "Example: I'm looking for plumbing companies in New York or marketing agencies in London."
                                : "Example: I'm looking for founders at marketing agencies in London or operations managers at UK trade companies."
                            }
                            className="min-h-[112px] w-full resize-none rounded-[9px] border border-[#E3E2DE] bg-white px-3.5 py-3 text-[14px] font-medium leading-[20px] tracking-[-0.02em] text-[#202020] outline-none placeholder:text-[#A8A6A1] focus:border-[#D8D6D1] focus:ring-0"
                          />

                          <p className="mt-2 text-[12px] font-medium leading-[18px] tracking-[-0.01em] text-[#8A8781]">
                            Bantico will search and add {addLeadsMode === "companies" ? "companies" : "people"} to the current lead list.
                          </p>
                        </div>

                        <div className="flex h-[56px] items-center justify-end gap-2 border-t border-[#EFEFEB] bg-[#f5f5f5] px-[18px]">
                          <button
                            type="button"
                            onClick={() => setIsAddLeadsModalOpen(false)}
                            className="inline-flex h-8 items-center rounded-[7px] border border-[#E3E2DF] bg-white px-3 text-[13px] font-medium tracking-[-0.02em] text-[#3F3D39] shadow-[0px_1px_1px_rgba(0,0,0,0.04)] hover:bg-[#F7F7F5]"
                          >
                            cancel
                            <span className="ml-1.5 rounded-[4px]  bg-[#f5f5f5] px-1 py-[1px] text-[10px] font-semibold leading-[12px] text-[#8A8781]">
                              ESC
                            </span>
                          </button>

                          <button
                            type="button"
                            disabled={!addLeadsPrompt.trim()}
                            onClick={() => {
                              const prompt = addLeadsPrompt.trim();
                              if (!prompt) return;

                              setSearchQuery(prompt);
                              setIsAddLeadsModalOpen(false);
                            }}
                            className="inline-flex h-8 items-center rounded-[7px] bg-[#8677FF] px-3 text-[13px] font-semibold tracking-[-0.02em] text-white shadow-[0px_1px_1px_rgba(0,0,0,0.10),inset_0px_0px_0px_1px_rgba(255,255,255,0.16)] transition-colors hover:bg-[#7969F2] disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            Add leads
                            <span className="ml-1.5 rounded-[4px]  bg-white/15 px-1 py-[1px] text-[10px] font-semibold leading-[12px] text-white/80">
                              ↵
                            </span>
                          </button>
                        </div>
                      </div>
                    </div>,
                    document.body,
                  )
                : null}



            </div>

            <div className="flex shrink-0 items-center gap-2">
              {selectedLeadIds.length > 0 ? (
                <div ref={bulkActionMenuRef} className="relative">
                  <button
                    type="button"
                    onClick={() =>
                      setIsBulkActionMenuOpen((current) => !current)
                    }
                    className="inline-flex h-[30px] items-center gap-2 rounded-full bg-white px-3 text-xs font-medium text-[var(--fg-4)] shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)] transition hover:shadow-[0px_1px_1px_rgba(0,0,0,0.12),0px_0px_0px_1px_rgba(0,0,0,0.10)]"
                  >
                    <span>{selectedLeadIds.length} selected</span>
                    <ChevronsUpDown
                      size={13}
                      className="text-[var(--fg-2)]"
                    />
                  </button>

                  {isBulkActionMenuOpen ? (
                    <div className="absolute right-0 top-[38px] z-50 w-[210px] overflow-hidden rounded-[16px] bg-[var(--background)] p-1.5 shadow-[0_10px_40px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)]">
                      <button
                        type="button"
                        disabled={bulkDeleting}
                        onClick={() => {
                          void deleteSelectedLeads();
                        }}
                        className="flex w-full items-center justify-between rounded-[10px] px-2.5 py-2 text-left text-sm font-medium text-red-600 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <span>
                          {bulkDeleting ? "Deleting..." : "Delete selected"}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={bulkDeleting}
                        onClick={() => {
                          setSelectedLeadIds([]);
                          setSelectedLeadCell(null);
                          setIsBulkActionMenuOpen(false);
                        }}
                        className="mt-1 flex w-full items-center justify-between rounded-[10px] px-2.5 py-2 text-left text-sm font-medium text-[var(--fg-4)] transition-colors hover:bg-[var(--bg-2)] disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <span>Clear selection</span>
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="inline-flex h-8 items-center gap-0.5 rounded-full bg-[var(--bg-a1)] p-px">
                <MiniSegment
                  groupId="status"
                  active={mentionFilter === "all"}
                  onClick={() => setMentionFilter("all")}
                >
                  <UsersRound size={16} />
                </MiniSegment>

                <MiniSegment
                  groupId="status"
                  active={mentionFilter === "not_visited"}
                  onClick={() => setMentionFilter("not_visited")}
                >
                  <Clock3 size={16} />
                </MiniSegment>

                <MiniSegment
                  groupId="status"
                  active={mentionFilter === "visited"}
                  onClick={() => setMentionFilter("visited")}
                >
                  <Eye size={16} />
                </MiniSegment>

                <MiniSegment
                  groupId="status"
                  active={mentionFilter === "pricing"}
                  onClick={() => setMentionFilter("pricing")}
                >
                  <DollarSign size={16} />
                </MiniSegment>

                <MiniSegment
                  groupId="status"
                  active={mentionFilter === "signed_up"}
                  onClick={() => setMentionFilter("signed_up")}
                >
                  <BadgeCheck size={16} />
                </MiniSegment>
              </div>

              <div className="relative" ref={sortMenuRef}>
                <button
                  ref={sortButtonRef}
                  type="button"
                  onClick={() => {
                    if (!isSortMenuOpen) {
                      setSortMenuPosition(
                        getFloatingMenuPosition(sortButtonRef.current, 430, "right"),
                      );
                    }

                    setIsSortMenuOpen((prev) => !prev);
                  }}
                  className={[
                    "inline-flex h-[30px] items-center gap-2 rounded-[9px] bg-white px-2.5 text-sm font-medium text-[var(--fg-4)] transition-all active:scale-[0.99]",
                    isSortMenuOpen
                      ? "shadow-[0px_1px_1px_rgba(0,0,0,0.10),0px_0px_0px_1px_rgba(0,0,0,0.08)]"
                      : "shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)] hover:shadow-[0px_1px_1px_rgba(0,0,0,0.12),0px_0px_0px_1px_rgba(0,0,0,0.10)]",
                  ].join(" ")}
                >
                  <ChevronsUpDown size={14} className="text-[var(--fg-2)]" />
                  <span>Sorted by</span>
                  <span className="text-[var(--fg-3)]">{sortFieldLabels[leadSortField]}</span>
                </button>

                {isSortMenuOpen && typeof document !== "undefined" ? createPortal(
                  <div
                    data-lead-sort-menu
                    className="fixed z-[99999] w-[430px] overflow-hidden rounded-[14px] bg-white shadow-[0_12px_40px_rgba(0,0,0,0.12),0_0_0_1px_rgba(0,0,0,0.06)]"
                    style={{ top: sortMenuPosition.top, left: sortMenuPosition.left }}
                  >
                    <div className="flex items-center gap-2 border-b border-zinc-100 p-3">
                      <span className="text-sm font-medium text-zinc-400">⋮⋮</span>

                      <select
                        value={leadSortField}
                        onChange={(event) => {
                          setLeadSortField(event.target.value as LeadSortField);
                          setSortMode(event.target.value === "fit" ? "impact" : "recent");
                        }}
                        className="h-9 min-w-0 flex-1 rounded-[9px] border border-zinc-200 bg-white px-2 text-sm font-medium text-zinc-700 outline-none"
                      >
                        <option value="record">Record ID</option>
                        <option value="business">Business</option>
                        <option value="employees">Employees</option>
                        <option value="keyPerson">Key person</option>
                        <option value="position">Position</option>
                        <option value="fit">Fit</option>
                        <option value="lastContacted">Last contacted</option>
                      </select>

                      <select
                        value={leadSortDirection}
                        onChange={(event) =>
                          setLeadSortDirection(event.target.value as LeadSortDirection)
                        }
                        className="h-9 w-[140px] rounded-[9px] border border-zinc-200 bg-white px-2 text-sm font-medium text-zinc-700 outline-none"
                      >
                        <option value="asc">Ascending</option>
                        <option value="desc">Descending</option>
                      </select>

                      <button
                        type="button"
                        onClick={() => setIsSortMenuOpen(false)}
                        className="grid h-8 w-8 place-items-center rounded-[8px] text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
                      >
                        ×
                      </button>
                    </div>

                    <div className="p-3">
                      <button
                        type="button"
                        className="inline-flex h-8 items-center gap-2 rounded-[8px] border border-zinc-200 bg-white px-2.5 text-sm font-medium text-zinc-700 transition hover:bg-zinc-50"
                      >
                        <span className="text-[16px] leading-none">+</span>
                        Add sort
                      </button>
                    </div>

                    <div className="border-t border-zinc-100 px-3 py-2 text-sm font-medium text-zinc-400">
                      Learn about sorting
                    </div>
                  </div>,
                  document.body,
                ) : null}
              </div>

              <div className="relative" ref={filterMenuRef}>
                <button
                  ref={filterButtonRef}
                  type="button"
                  onClick={() => {
                    if (!isFilterMenuOpen) {
                      setFilterMenuPosition(
                        getFloatingMenuPosition(filterButtonRef.current, 460, "right"),
                      );
                    }

                    setIsFilterMenuOpen((prev) => !prev);
                  }}
                  className={[
                    "inline-flex h-[30px] items-center gap-2 rounded-[9px] bg-white px-2.5 text-sm font-medium text-[var(--fg-4)] transition-all active:scale-[0.99]",
                    isFilterMenuOpen || hasActiveMenuFilter
                      ? "shadow-[0px_1px_1px_rgba(0,0,0,0.10),0px_0px_0px_1px_rgba(0,0,0,0.08)]"
                      : "shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)] hover:shadow-[0px_1px_1px_rgba(0,0,0,0.12),0px_0px_0px_1px_rgba(0,0,0,0.10)]",
                  ].join(" ")}
                >
                  <ListFilter size={14} className="text-[var(--fg-2)]" />
                  <span>Filter</span>
                  {hasActiveMenuFilter ? (
                    <span className="rounded-full bg-zinc-100 px-1.5 py-0.5 text-[11px] text-zinc-500">{activeLeadFilters.length || 1}</span>
                  ) : null}
                </button>

                {isFilterMenuOpen && typeof document !== "undefined" ? createPortal(
                  <div
                    data-lead-filter-menu
                    className="fixed z-[99999] flex w-[460px] overflow-hidden rounded-[14px] bg-white shadow-[0_12px_40px_rgba(0,0,0,0.12),0_0_0_1px_rgba(0,0,0,0.06)]"
                    style={{ top: filterMenuPosition.top, left: filterMenuPosition.left }}
                    onClick={(event) => event.stopPropagation()}
                  >
                    <div className="w-[220px] border-r border-zinc-100 bg-white p-1.5">
                      <div className="border-b border-zinc-100 px-2 pb-2 pt-1.5">
                        <input
                          value={filterSearchQuery}
                          onChange={(event) => setFilterSearchQuery(event.target.value)}
                          placeholder="Search filters..."
                          className="h-8 w-full bg-transparent text-sm font-medium text-zinc-700 outline-none placeholder:text-zinc-400"
                        />
                      </div>

                      <div className="max-h-[330px] overflow-y-auto py-1">
                        {filteredLeadFilterDefinitions.map((filter) => {
                          const active = activeFilterKey === filter.key;
                          const applied = activeLeadFilters.some((item) => item.key === filter.key);

                          return (
                            <button
                              key={filter.key}
                              type="button"
                              onMouseEnter={() => setActiveFilterKey(filter.key)}
                              onClick={() => setActiveFilterKey(filter.key)}
                              className={[
                                "flex h-8 w-full items-center gap-2 rounded-[8px] px-2 text-left text-sm font-medium transition-colors",
                                active
                                  ? "bg-zinc-100 text-zinc-900"
                                  : "text-zinc-700 hover:bg-zinc-50",
                              ].join(" ")}
                            >
                              <span className="flex h-4 w-4 shrink-0 items-center justify-center text-zinc-500">
                                {filter.icon}
                              </span>
                              <span className="min-w-0 flex-1 truncate">{filter.label}</span>
                              {applied ? (
                                <span className="h-1.5 w-1.5 rounded-full bg-[#4F3BF4]" />
                              ) : null}
                              <ArrowRight size={13} className="text-zinc-400" />
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="w-[240px] bg-white p-1.5">
                      <div className="border-b border-zinc-100 px-2 pb-2 pt-1.5">
                        <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-zinc-400">
                          {activeFilterDefinition?.group || "Filters"}
                        </div>
                        <div className="mt-1 text-sm font-semibold text-zinc-800">
                          {activeFilterDefinition?.label || "Choose filter"}
                        </div>
                      </div>

                      <div className="max-h-[330px] overflow-y-auto py-1">
                        {activeFilterOptions.map((option) => {
                          const selected = activeLeadFilters.some(
                            (item) =>
                              item.key === activeFilterDefinition.key &&
                              item.value === option.value,
                          );

                          return (
                            <button
                              key={option.value}
                              type="button"
                              onClick={() =>
                                activeFilterDefinition &&
                                applyLeadFilter(activeFilterDefinition, option)
                              }
                              className={[
                                "flex h-8 w-full items-center justify-between rounded-[8px] px-2 text-left text-sm font-medium transition-colors",
                                selected
                                  ? "bg-[#F1EFFF] text-[#4F3BF4]"
                                  : "text-zinc-700 hover:bg-zinc-50",
                              ].join(" ")}
                            >
                              <span className="truncate">{option.label}</span>
                              {selected ? <Check size={14} /> : null}
                            </button>
                          );
                        })}
                      </div>

                      {activeLeadFilters.length > 0 ? (
                        <div className="border-t border-zinc-100 p-2">
                          <button
                            type="button"
                            onClick={clearAllLeadFilters}
                            className="h-8 rounded-[8px] px-2 text-sm font-medium text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800"
                          >
                            Clear filters
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>,
                  document.body,
                ) : null}
              </div>

              {activeLeadFilters.length > 0 ? (
                <div className="flex max-w-[520px] items-center gap-1 overflow-hidden">
                  {activeLeadFilters.slice(0, 3).map((filter) => (
                    <button
                      key={filter.key}
                      type="button"
                      onClick={() => removeLeadFilter(filter.key)}
                      className="inline-flex h-[30px] max-w-[190px] items-center gap-1.5 rounded-[8px] bg-white px-2 text-sm font-medium text-zinc-700 shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)] transition hover:bg-zinc-50"
                      title="Remove filter"
                    >
                      <span className="truncate">{filter.label}</span>
                      <span className="text-zinc-400">{filter.operatorLabel}</span>
                      <span className="truncate text-zinc-900">{filter.valueLabel}</span>
                      <span className="text-zinc-400">×</span>
                    </button>
                  ))}

                  {activeLeadFilters.length > 3 ? (
                    <span className="inline-flex h-[30px] items-center rounded-[8px] bg-zinc-100 px-2 text-sm font-medium text-zinc-500">
                      +{activeLeadFilters.length - 3}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>

          <div className="w-full px-0 pt-0">
            <div
              ref={leadTableScrollRef}
              onScroll={(event) => {
                setIsLeadTableScrolled(event.currentTarget.scrollLeft > 1);
              }}
              className={[
                "campaign-table-scroll w-full overflow-x-auto overflow-y-visible bg-white pb-3",
                isLeadTableScrolled ? "client-table-is-scrolled" : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <table
                className={[
                  "w-full table-fixed border-collapse text-left",
                  selectedVisibleLeadCount > 0
                    ? "client-table-has-selected-rows"
                    : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                style={{ minWidth: leadTableMinWidth }}
              >
                <colgroup>
                  <col style={{ width: LEAD_SELECTION_COLUMN_WIDTH }} />
                  {visibleLeadColumns.map((column) => (
                    <col key={column.key} style={{ width: column.width }} />
                  ))}
                  <col style={{ width: LEAD_ADD_COLUMN_WIDTH }} />
                </colgroup>

                <thead>
                  <tr className="border-b border-zinc-200 bg-white">
                    <th
                      className={[
                        "sticky left-0 top-0 z-[70] h-10 border-r px-0 text-center text-[11px] font-medium text-zinc-400 client-table-sticky-left-cell",
                        selectedVisibleLeadCount > 0
                          ? "border-zinc-200 bg-[#f1efff]"
                          : "border-zinc-200 bg-white",
                      ].join(" ")}
                      style={{
                        position: "sticky",
                        left: 0,
                        top: 0,
                        width: LEAD_SELECTION_COLUMN_WIDTH,
                        minWidth: LEAD_SELECTION_COLUMN_WIDTH,
                        backgroundColor:
                          selectedVisibleLeadCount > 0 ? "#F1EFFF" : "#FFFFFF",
                      }}
                      aria-label="Select leads"
                    >
                      <div className="flex h-full items-center justify-center">
                        <RowSelectionCheckbox
                          checked={allVisibleLeadsSelected}
                          indeterminate={someVisibleLeadsSelected}
                          disabled={visibleRows.length === 0}
                          label={
                            allVisibleLeadsSelected
                              ? "Deselect all leads"
                              : "Select all leads"
                          }
                          onToggle={toggleAllVisibleLeads}
                        />
                      </div>
                    </th>

                    {visibleLeadColumns.map((column) =>
                      renderLeadColumnHeader(
                        column.key,
                        column.label,
                        column.border,
                      ),
                    )}

                    <th
                      className="sticky top-0 z-40 h-10 bg-white px-2 text-left text-[11px] font-medium text-zinc-400"
                      style={{ width: LEAD_ADD_COLUMN_WIDTH, minWidth: LEAD_ADD_COLUMN_WIDTH }}
                    >
                      <div ref={addColumnMenuRef} className="relative flex h-full w-full items-center">
                        <button
                          ref={addColumnButtonRef}
                          type="button"
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();

                            if (!isAddColumnMenuOpen) {
                              setAddColumnMenuPosition(
                                getFloatingMenuPosition(addColumnButtonRef.current, 292, "right"),
                              );
                            }

                            setIsAddColumnMenuOpen((current) => !current);
                          }}
                          className="flex h-7 w-full items-center rounded-md px-2 text-[13px] font-medium leading-none text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700"
                          aria-label="Add column"
                          title="Add column"
                        >
                          <span className="text-[16px] leading-none">+</span>
                        </button>

                        {isAddColumnMenuOpen && typeof document !== "undefined" ? createPortal(
                          <div
                            data-lead-add-column-menu
                            className="fixed z-[99999] w-[292px] overflow-hidden rounded-[14px] bg-white shadow-[0_12px_40px_rgba(0,0,0,0.12),0_0_0_1px_rgba(0,0,0,0.06)]"
                            style={{ top: addColumnMenuPosition.top, left: addColumnMenuPosition.left }}
                            onClick={(event) => event.stopPropagation()}
                          >
                            <div className="border-b border-zinc-100 p-2">
                              <input
                                value={columnSearchQuery}
                                onChange={(event) => setColumnSearchQuery(event.target.value)}
                                placeholder="Search attributes..."
                                className="h-8 w-full rounded-[8px] bg-white px-2 text-sm font-medium text-zinc-700 outline-none placeholder:text-zinc-400"
                              />
                            </div>

                            <div className="max-h-[340px] overflow-y-auto p-1.5">
                              {hiddenLeadColumnGroups.length > 0 ? (
                                hiddenLeadColumnGroups.map(([group, columns]) => (
                                  <div key={group} className="mb-1 last:mb-0">
                                    <div className="px-2 py-1 text-[12px] font-medium text-zinc-500">
                                      {group}
                                    </div>

                                    {columns.map((column) => (
                                      <button
                                        key={column.key}
                                        type="button"
                                        onClick={() => showLeadColumn(column.key)}
                                        className="flex h-8 w-full items-center gap-2 rounded-[8px] px-2 text-left text-sm font-medium text-zinc-700 transition hover:bg-zinc-100"
                                      >
                                        <span className="grid h-4 w-4 place-items-center text-[15px] text-zinc-500">
                                          +
                                        </span>
                                        <span className="min-w-0 flex-1 truncate">{column.label}</span>
                                      </button>
                                    ))}
                                  </div>
                                ))
                              ) : (
                                <div className="px-2 py-6 text-center text-sm font-medium text-zinc-400">
                                  No hidden columns
                                </div>
                              )}
                            </div>
                          </div>,
                          document.body,
                        ) : null}
                      </div>
                    </th>
                  </tr>
                </thead>

                <tbody>
                  {visibleRows.length > 0 ? (
                    visibleRows.map((row, index) => {
                      const leadMeta = leadMetaById[row.id];
                      const followUpStatus =
                        leadMeta?.status || followUpStatuses[row.id] || null;

                      const leadName =
                        leadMeta?.leadName || getDisplayLeadName(row);
                      const companyName =
                        leadMeta?.companyName || row.companyName || "";
                      const businessName = companyName;
                      const leadBusinessName = businessName || leadName;
                      const companyEmployees = leadMeta?.companyEmployees || row.companyEmployees || "";
                      const position = leadMeta?.position || row.position || "";
                      const category = leadMeta?.category || row.category || "";
                      const location =
                        leadMeta?.companyLocation ||
                        leadMeta?.location ||
                        row.companyLocation ||
                        row.location ||
                        "";
                      const website = leadMeta?.website || row.website || "";
                      const email = leadMeta?.email || row.email || "";
                      const phone = leadMeta?.phone || row.phone || "";
                      const linkedinUrl =
                        leadMeta?.linkedinUrl || row.linkedinUrl || "";
                      const fitScore = leadMeta?.fitScore || row.fitScore || "";
                      const contactType = leadMeta?.contactType || row.contactType || "lead";
                      const revenue = leadMeta?.revenueEstimate || leadMeta?.revenue || row.revenueEstimate || row.revenue || "";
                      const fundingStage = leadMeta?.fundingStage || row.fundingStage || "";
                      const totalFunding = leadMeta?.totalFunding || row.totalFunding || "";
                      const foundedYear = leadMeta?.foundedYear || row.foundedYear || "";
                      const companyType = leadMeta?.companyType || row.companyType || "";
                      const techStack = leadMeta?.techStack || row.techStack || "";
                      const hiringSignal = leadMeta?.hiringSignal || row.hiringSignal || "";
                      const seniority = leadMeta?.seniority || row.seniority || "";
                      const department = leadMeta?.department || row.department || "";
                      const roleType = leadMeta?.roleType || row.roleType || "";
                      const emailStatus = leadMeta?.emailStatus || row.emailStatus || "";
                      const provider = leadMeta?.provider || row.provider || row.source || "";
                      const paymentStatus = leadMeta?.paymentStatus || row.paymentStatus || "Draft";
                      const rawSourceLabel =
                        leadMeta?.source || row.source || "Direct";
                      const sourceLabel = normalizeSourceLabel(rawSourceLabel);
                      const dateContacted = leadMeta?.dateContacted || "";
                      const leadComputedStatus = getLeadComputedStatus({
                        row,
                        leadMeta,
                        followUpStatus,
                        dateContacted,
                        email,
                        phone,
                        linkedinUrl,
                      });
                      const lastTouch =
                        leadMeta?.lastTouch ||
                        row.nextStep ||
                        buildDefaultNextStep({
                          status: row.status,
                          email,
                          phone,
                          linkedinUrl,
                        });
                      const isRowSelected = selectedLeadIds.includes(row.id);
                      const isRowMenuOpen = openLeadRowMenuId === row.id;

                      return (
                        <tr
                          key={row.id}
                          className={[
                            "client-work-row group h-10 border-b border-zinc-200 text-sm transition-colors",
                            isRowSelected ? "client-work-row-selected" : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                        >
                          <td
                            className={[
                              "sticky left-0 z-50 h-10 border-r border-zinc-200 px-0 text-center text-[12px] font-medium text-zinc-400 client-table-sticky-left-cell",
                              isRowSelected ? "bg-[#f1efff]" : "bg-white",
                            ].join(" ")}
                            style={{
                              position: "sticky",
                              left: 0,
                              width: LEAD_SELECTION_COLUMN_WIDTH,
                              minWidth: LEAD_SELECTION_COLUMN_WIDTH,
                              backgroundColor: isRowSelected
                                ? "#F1EFFF"
                                : "#FFFFFF",
                            }}
                            onClick={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                            }}
                          >
                            <div className="relative flex h-full w-full items-center justify-center">
                              <span className="hidden tabular-nums">
                                {index + 1}
                              </span>

                              <div
                                className="absolute inset-0 flex items-center justify-center"
                                onClick={(event) => {
                                  event.preventDefault();
                                  event.stopPropagation();
                                }}
                              >
                                <div className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center">
                                  <RowSelectionCheckbox
                                    checked={isRowSelected}
                                    label={
                                      isRowSelected
                                        ? `Deselect ${leadBusinessName}`
                                        : `Select ${leadBusinessName}`
                                    }
                                    onToggle={() => toggleLeadSelection(row.id)}
                                  />
                                </div>

                                <div
                                  data-lead-row-action-menu
                                  className="absolute left-[36px] top-1/2 flex -translate-y-1/2 items-center"
                                >
                                  <button
                                    type="button"
                                    data-open={isRowMenuOpen ? "true" : "false"}
                                    aria-label={`Actions for ${leadBusinessName}`}
                                    className="lead-row-action-button"
                                    onClick={(event) => {
                                      event.preventDefault();
                                      event.stopPropagation();
                                      setOpenLeadRowMenuId((current) =>
                                        current === row.id ? null : row.id,
                                      );
                                    }}
                                  >
                                    <span
                                      className="lead-row-drag-dots"
                                      aria-hidden="true"
                                    >
                                      <span />
                                      <span />
                                      <span />
                                    </span>
                                  </button>

                                  {isRowMenuOpen ? (
                                    <div
                                      className="absolute left-4 top-6 z-[9999] w-[178px] overflow-hidden rounded-[14px] bg-white p-1.5 text-left shadow-[0_12px_40px_rgba(0,0,0,0.12),0_0_0_1px_rgba(0,0,0,0.06)]"
                                      onClick={(event) =>
                                        event.stopPropagation()
                                      }
                                    >
                                      <button
                                        type="button"
                                        disabled={bulkDeleting}
                                        onClick={() => {
                                          void deleteLeadRow(row);
                                        }}
                                        className="flex w-full items-center justify-between rounded-[10px] px-2.5 py-2 text-left text-sm font-medium text-red-600 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
                                      >
                                        <span>
                                          {bulkDeleting
                                            ? "Deleting..."
                                            : "Delete row"}
                                        </span>
                                      </button>
                                    </div>
                                  ) : null}
                                </div>
                              </div>
                            </div>
                          </td>

                          {isLeadColumnVisible("leadBusiness") ? (
                            <td
                              className={getLeadCellClass(
                                row.id,
                                "leadBusiness",
                                [
                                  "sticky left-[56px] z-40 h-10 border-r border-zinc-200 px-3 client-table-sticky-left-cell",
                                  isRowSelected ? "bg-[#f1efff]" : "bg-white",
                                  isLeadTableScrolled
                                    ? "client-table-sticky-scroll-edge"
                                    : "",
                                ]
                                  .filter(Boolean)
                                  .join(" "),
                              )}
                              style={{
                                position: "sticky",
                                left: LEAD_SELECTION_COLUMN_WIDTH,
                                width: getLeadTableColumnWidth("leadBusiness"),
                                minWidth: getLeadTableColumnWidth("leadBusiness"),
                                backgroundColor: isRowSelected
                                  ? "#F1EFFF"
                                  : "#FFFFFF",
                              }}
                              onMouseDown={() =>
                                selectLeadCell(row.id, "leadBusiness")
                              }
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                {businessName ? (
                                  <CompanyLogo
                                    companyName={businessName}
                                    fallbackName={businessName}
                                    explicitDomain={row.companyDomain || website}
                                    size={22}
                                  />
                                ) : null}

                                <div className="min-w-0 flex-1">
                                  <LeadInlineField
                                    value={businessName}
                                    placeholder="Business"
                                    disabled={savingLeadMetaId === row.id}
                                    onCommit={(value) => {
                                      void updateLeadMeta(row, {
                                        companyName: value,
                                      });
                                    }}
                                  />
                                </div>
                              </div>
                            </td>
                          ) : null}

                          {isLeadColumnVisible("companyEmployees") ? (
                            <td
                              className={getLeadCellClass(
                                row.id,
                                "companyEmployees",
                                "h-10 border-r border-zinc-200 px-3",
                              )}
                              onMouseDown={() =>
                                selectLeadCell(row.id, "companyEmployees")
                              }
                            >
                              <EmployeeRangeBadge value={companyEmployees} />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("keyPerson") ? (
                            <td
                              className={getLeadCellClass(
                                row.id,
                                "keyPerson",
                                "h-10 border-r border-zinc-200 px-3",
                              )}
                              onMouseDown={() =>
                                selectLeadCell(row.id, "keyPerson")
                              }
                            >
                              <LeadInlineField
                                value={leadName}
                                placeholder="Key person"
                                disabled={savingLeadMetaId === row.id}
                                onCommit={(value) => {
                                  void updateLeadMeta(row, {
                                    leadName: value,
                                  });
                                }}
                              />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("position") ? (
                            <td
                              className={getLeadCellClass(
                                row.id,
                                "position",
                                "h-10 border-r border-zinc-200 px-3",
                              )}
                              onMouseDown={() =>
                                selectLeadCell(row.id, "position")
                              }
                            >
                              <LeadInlineField
                                value={position}
                                placeholder="Position"
                                disabled={savingLeadMetaId === row.id}
                                onCommit={(value) => {
                                  void updateLeadMeta(row, {
                                    position: value,
                                  });
                                }}
                              />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("category") ? (
                            <td
                              className={getLeadCellClass(
                                row.id,
                                "category",
                                "h-10 border-r border-zinc-200 px-3",
                              )}
                              onMouseDown={() =>
                                selectLeadCell(row.id, "category")
                              }
                            >
                              {selectedLeadCell?.rowId === row.id &&
                              selectedLeadCell.columnKey === "category" ? (
                                <LeadInlineField
                                  value={category}
                                  placeholder="Category"
                                  autoFocus
                                  disabled={savingLeadMetaId === row.id}
                                  onCommit={(value) => {
                                    void updateLeadMeta(row, {
                                      category: value,
                                    });
                                  }}
                                />
                              ) : (
                                <CategoryCell value={category} />
                              )}
                            </td>
                          ) : null}

                          {isLeadColumnVisible("location") ? (
                            <td
                              className={getLeadCellClass(
                                row.id,
                                "location",
                                "h-10 border-r border-zinc-200 px-3",
                              )}
                              onMouseDown={() =>
                                selectLeadCell(row.id, "location")
                              }
                            >
                              {selectedLeadCell?.rowId === row.id &&
                              selectedLeadCell.columnKey === "location" ? (
                                <LeadInlineField
                                  value={location}
                                  placeholder="Location"
                                  autoFocus
                                  disabled={savingLeadMetaId === row.id}
                                  onCommit={(value) => {
                                    void updateLeadMeta(row, {
                                      location: value,
                                      companyLocation: value,
                                    });
                                  }}
                                />
                              ) : (
                                <LocationCell value={location} />
                              )}
                            </td>
                          ) : null}

                          {isLeadColumnVisible("type") ? (
                            <td
                              className={getLeadCellClass(
                                row.id,
                                "type",
                                "h-10 border-r border-zinc-200 px-3",
                              )}
                              onMouseDown={() =>
                                selectLeadCell(row.id, "type")
                              }
                            >
                              <ContactTypeBadge type={contactType} />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("contact") ? (
                            <td
                              className={getLeadCellClass(
                                row.id,
                                "contact",
                                "h-10 border-r border-zinc-200 px-3",
                              )}
                              onMouseDown={() =>
                                selectLeadCell(row.id, "contact")
                              }
                            >
                              <ContactAvailabilityCell
                                email={email}
                                phone={phone}
                                linkedinUrl={linkedinUrl}
                                website={website}
                              />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("email") ? (
                            <td
                              className={getLeadCellClass(
                                row.id,
                                "email",
                                "h-10 border-r border-zinc-200 px-3",
                              )}
                              onMouseDown={() =>
                                selectLeadCell(row.id, "email")
                              }
                            >
                              <LinkValueCell
                                value={email}
                                href={normalizeEmailHref(email)}
                                placeholder="Email"
                                selected={isLeadCellSelected(row.id, "email")}
                                autoFocus={isLeadCellSelected(row.id, "email")}
                                disabled={savingLeadMetaId === row.id}
                                icon={<SourceLogoMark label="Gmail" domain="gmail.com" size={14} />}
                                onCommit={(value) => {
                                  void updateLeadMeta(row, {
                                    email: value,
                                  });
                                }}
                              />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("phone") ? (
                            <td
                              className={getLeadCellClass(
                                row.id,
                                "phone",
                                "h-10 border-r border-zinc-200 px-3",
                              )}
                              onMouseDown={() =>
                                selectLeadCell(row.id, "phone")
                              }
                            >
                              <LeadInlineField
                                value={phone}
                                placeholder="Phone"
                                disabled={savingLeadMetaId === row.id}
                                onCommit={(value) => {
                                  void updateLeadMeta(row, {
                                    phone: value,
                                  });
                                }}
                              />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("linkedinUrl") ? (
                            <td
                              className={getLeadCellClass(
                                row.id,
                                "linkedinUrl",
                                "h-10 border-r border-zinc-200 px-3",
                              )}
                              onMouseDown={() =>
                                selectLeadCell(row.id, "linkedinUrl")
                              }
                            >
                              <LinkValueCell
                                value={linkedinUrl}
                                href={normalizeLinkedInHref(linkedinUrl)}
                                placeholder="LinkedIn"
                                selected={isLeadCellSelected(row.id, "linkedinUrl")}
                                autoFocus={isLeadCellSelected(row.id, "linkedinUrl")}
                                disabled={savingLeadMetaId === row.id}
                                icon={<SourceLogoMark label="LinkedIn" domain="linkedin.com" size={14} />}
                                onCommit={(value) => {
                                  void updateLeadMeta(row, {
                                    linkedinUrl: value,
                                  });
                                }}
                              />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("website") ? (
                            <td
                              className={getLeadCellClass(
                                row.id,
                                "website",
                                "h-10 border-r border-zinc-200 px-3",
                              )}
                              onMouseDown={() =>
                                selectLeadCell(row.id, "website")
                              }
                            >
                              <LinkValueCell
                                value={website}
                                href={normalizeExternalHref(website)}
                                placeholder="Website"
                                selected={isLeadCellSelected(row.id, "website")}
                                autoFocus={isLeadCellSelected(row.id, "website")}
                                disabled={savingLeadMetaId === row.id}
                                icon={<WebsiteLogoIcon website={website || row.companyDomain || companyName} size={16} />}
                                onCommit={(value) => {
                                  void updateLeadMeta(row, {
                                    website: value,
                                  });
                                }}
                              />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("source") ? (
                            <td
                              className={getLeadCellClass(
                                row.id,
                                "source",
                                "h-10 border-r border-zinc-200 px-3",
                              )}
                              onMouseDown={() =>
                                selectLeadCell(row.id, "source")
                              }
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <SourceLogoIcon source={sourceLabel} size={16} />

                                <LeadInlineField
                                  value={sourceLabel}
                                  placeholder="Source"
                                  disabled={savingLeadMetaId === row.id}
                                  onCommit={(value) => {
                                    void updateLeadMeta(row, {
                                      source: value,
                                    });
                                  }}
                                />
                              </div>
                            </td>
                          ) : null}

                          {isLeadColumnVisible("fit") ? (
                            <td
                              className={getLeadCellClass(
                                row.id,
                                "fit",
                                "h-10 border-r border-zinc-200 px-3",
                              )}
                              onMouseDown={() =>
                                selectLeadCell(row.id, "fit")
                              }
                            >
                              <FitScoreBadge value={fitScore} />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("status") ? (
                            <td
                              className={getLeadCellClass(
                                row.id,
                                "status",
                                "h-10 border-r border-zinc-200 px-3",
                              )}
                              onMouseDown={() =>
                                selectLeadCell(row.id, "status")
                              }
                              onClick={(event) => event.stopPropagation()}
                            >
                              <LeadComputedStatusBadge
                                status={leadComputedStatus}
                              />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("revenue") ? (
                            <td
                              className={getLeadCellClass(
                                row.id,
                                "revenue",
                                "h-10 border-r border-zinc-200 px-3",
                              )}
                              onMouseDown={() =>
                                selectLeadCell(row.id, "revenue")
                              }
                            >
                              <LeadInlineField
                                value={revenue}
                                placeholder="Revenue estimate"
                                disabled={savingLeadMetaId === row.id}
                                onCommit={(value) => {
                                  void updateLeadMeta(row, {
                                    revenue: value,
                                    revenueEstimate: value,
                                  });
                                }}
                              />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("fundingStage") ? (
                            <td
                              className={getLeadCellClass(row.id, "fundingStage", "h-10 border-r border-zinc-200 px-3")}
                              onMouseDown={() => selectLeadCell(row.id, "fundingStage")}
                            >
                              <LeadInlineField
                                value={fundingStage}
                                placeholder="Funding stage"
                                disabled={savingLeadMetaId === row.id}
                                onCommit={(value) => {
                                  void updateLeadMeta(row, { fundingStage: value, lastFunding: value });
                                }}
                              />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("totalFunding") ? (
                            <td
                              className={getLeadCellClass(row.id, "totalFunding", "h-10 border-r border-zinc-200 px-3")}
                              onMouseDown={() => selectLeadCell(row.id, "totalFunding")}
                            >
                              <LeadInlineField
                                value={totalFunding}
                                placeholder="Total funding"
                                disabled={savingLeadMetaId === row.id}
                                onCommit={(value) => {
                                  void updateLeadMeta(row, { totalFunding: value });
                                }}
                              />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("foundedYear") ? (
                            <td
                              className={getLeadCellClass(row.id, "foundedYear", "h-10 border-r border-zinc-200 px-3")}
                              onMouseDown={() => selectLeadCell(row.id, "foundedYear")}
                            >
                              <LeadInlineField
                                value={foundedYear}
                                placeholder="Founded"
                                disabled={savingLeadMetaId === row.id}
                                onCommit={(value) => {
                                  void updateLeadMeta(row, { foundedYear: value });
                                }}
                              />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("companyType") ? (
                            <td
                              className={getLeadCellClass(row.id, "companyType", "h-10 border-r border-zinc-200 px-3")}
                              onMouseDown={() => selectLeadCell(row.id, "companyType")}
                            >
                              <LeadInlineField
                                value={companyType}
                                placeholder="Company type"
                                disabled={savingLeadMetaId === row.id}
                                onCommit={(value) => {
                                  void updateLeadMeta(row, { companyType: value });
                                }}
                              />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("techStack") ? (
                            <td
                              className={getLeadCellClass(row.id, "techStack", "h-10 border-r border-zinc-200 px-3")}
                              onMouseDown={() => selectLeadCell(row.id, "techStack")}
                            >
                              <LeadInlineField
                                value={techStack}
                                placeholder="Tech stack"
                                disabled={savingLeadMetaId === row.id}
                                onCommit={(value) => {
                                  void updateLeadMeta(row, { techStack: value });
                                }}
                              />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("hiringSignal") ? (
                            <td
                              className={getLeadCellClass(row.id, "hiringSignal", "h-10 border-r border-zinc-200 px-3")}
                              onMouseDown={() => selectLeadCell(row.id, "hiringSignal")}
                            >
                              <LeadInlineField
                                value={hiringSignal}
                                placeholder="Hiring"
                                disabled={savingLeadMetaId === row.id}
                                onCommit={(value) => {
                                  void updateLeadMeta(row, { hiringSignal: value });
                                }}
                              />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("seniority") ? (
                            <td
                              className={getLeadCellClass(row.id, "seniority", "h-10 border-r border-zinc-200 px-3")}
                              onMouseDown={() => selectLeadCell(row.id, "seniority")}
                            >
                              <LeadInlineField
                                value={seniority}
                                placeholder="Seniority"
                                disabled={savingLeadMetaId === row.id}
                                onCommit={(value) => {
                                  void updateLeadMeta(row, { seniority: value });
                                }}
                              />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("department") ? (
                            <td
                              className={getLeadCellClass(row.id, "department", "h-10 border-r border-zinc-200 px-3")}
                              onMouseDown={() => selectLeadCell(row.id, "department")}
                            >
                              <LeadInlineField
                                value={department}
                                placeholder="Department"
                                disabled={savingLeadMetaId === row.id}
                                onCommit={(value) => {
                                  void updateLeadMeta(row, { department: value });
                                }}
                              />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("roleType") ? (
                            <td
                              className={getLeadCellClass(row.id, "roleType", "h-10 border-r border-zinc-200 px-3")}
                              onMouseDown={() => selectLeadCell(row.id, "roleType")}
                            >
                              <LeadInlineField
                                value={roleType}
                                placeholder="Role type"
                                disabled={savingLeadMetaId === row.id}
                                onCommit={(value) => {
                                  void updateLeadMeta(row, { roleType: value });
                                }}
                              />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("emailStatus") ? (
                            <td
                              className={getLeadCellClass(row.id, "emailStatus", "h-10 border-r border-zinc-200 px-3")}
                              onMouseDown={() => selectLeadCell(row.id, "emailStatus")}
                            >
                              <LeadInlineField
                                value={emailStatus}
                                placeholder="Email status"
                                disabled={savingLeadMetaId === row.id}
                                onCommit={(value) => {
                                  void updateLeadMeta(row, { emailStatus: value });
                                }}
                              />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("provider") ? (
                            <td
                              className={getLeadCellClass(row.id, "provider", "h-10 border-r border-zinc-200 px-3")}
                              onMouseDown={() => selectLeadCell(row.id, "provider")}
                            >
                              <LeadInlineField
                                value={provider}
                                placeholder="Provider"
                                disabled={savingLeadMetaId === row.id}
                                onCommit={(value) => {
                                  void updateLeadMeta(row, { provider: value });
                                }}
                              />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("payment") ? (
                            <td
                              className={getLeadCellClass(
                                row.id,
                                "payment",
                                "h-10 border-r border-zinc-200 px-3",
                              )}
                              onMouseDown={() =>
                                selectLeadCell(row.id, "payment")
                              }
                            >
                              {isLeadCellSelected(row.id, "payment") ? (
                                <LeadInlineField
                                  value={paymentStatus}
                                  placeholder="Payment"
                                  autoFocus
                                  disabled={savingLeadMetaId === row.id}
                                  onCommit={(value) => {
                                    void updateLeadMeta(row, {
                                      paymentStatus: value,
                                    });
                                  }}
                                />
                              ) : (
                                <PaymentStatusBadge status={paymentStatus} />
                              )}
                            </td>
                          ) : null}

                          {isLeadColumnVisible("nextStep") ? (
                            <td
                              className={getLeadCellClass(
                                row.id,
                                "nextStep",
                                "h-10 border-r border-zinc-200 px-3",
                              )}
                              onMouseDown={() =>
                                selectLeadCell(row.id, "nextStep")
                              }
                            >
                              <LeadInlineField
                                value={lastTouch}
                                placeholder="Next step"
                                disabled={savingLeadMetaId === row.id}
                                onCommit={(value) => {
                                  void updateLeadMeta(row, {
                                    lastTouch: value,
                                  });
                                }}
                              />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("lastContacted") ? (
                            <td
                              className={getLeadCellClass(
                                row.id,
                                "lastContacted",
                                "h-10 border-r border-zinc-200 px-3",
                              )}
                              onMouseDown={() =>
                                selectLeadCell(row.id, "lastContacted")
                              }
                            >
                              <LeadInlineField
                                type="date"
                                value={dateContacted}
                                placeholder="No contact"
                                disabled={savingLeadMetaId === row.id}
                                onCommit={(value) => {
                                  void updateLeadMeta(row, {
                                    dateContacted: value,
                                  });
                                }}
                              />
                            </td>
                          ) : null}

                          {isLeadColumnVisible("campaignName") ? (
                            <td
                              className={getLeadCellClass(
                                row.id,
                                "campaignName",
                                "h-10 border-r border-zinc-200 px-3",
                              )}
                              onMouseDown={() =>
                                selectLeadCell(row.id, "campaignName")
                              }
                            >
                              <span className="block truncate text-sm font-medium text-zinc-600">
                                {getDisplayCampaignName(row)}
                              </span>
                            </td>
                          ) : null}

                          <td className="h-10 bg-white px-3" style={{ width: LEAD_ADD_COLUMN_WIDTH, minWidth: LEAD_ADD_COLUMN_WIDTH }} />
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td
                        colSpan={1 + visibleLeadColumns.length + 1}
                        className="h-[220px] border-b border-zinc-200 text-center text-sm text-zinc-500"
                      >
                        {getEmptyMessage()}
                      </td>
                    </tr>
                  )}
                </tbody>

                {visibleRows.length > 0 ? (
                  <tfoot>
                    <tr className="h-10 border-b border-zinc-200 text-sm text-zinc-400">
                      <td
                        className="sticky left-0 z-50 border-r border-zinc-200 bg-white px-0 text-center client-table-sticky-left-cell"
                        style={{
                          position: "sticky",
                          left: 0,
                          width: LEAD_SELECTION_COLUMN_WIDTH,
                          minWidth: LEAD_SELECTION_COLUMN_WIDTH,
                          backgroundColor: "#FFFFFF",
                        }}
                      />

                      {isLeadColumnVisible("leadBusiness") ? (
                        <td
                          className={[
                            "sticky left-[56px] z-40 border-r border-zinc-200 bg-white px-3 font-medium text-zinc-400 client-table-sticky-left-cell",
                            isLeadTableScrolled
                              ? "client-table-sticky-scroll-edge"
                              : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                          style={{
                            position: "sticky",
                            left: LEAD_SELECTION_COLUMN_WIDTH,
                            width: getLeadTableColumnWidth("leadBusiness"),
                            minWidth: getLeadTableColumnWidth("leadBusiness"),
                            backgroundColor: "#FFFFFF",
                          }}
                        >
                          {visibleRows.length} count
                        </td>
                      ) : null}

                      {visibleLeadColumns.length + 1 -
                        (isLeadColumnVisible("leadBusiness") ? 1 : 0) >
                      0 ? (
                        <td
                          colSpan={
                            visibleLeadColumns.length + 1 -
                            (isLeadColumnVisible("leadBusiness") ? 1 : 0)
                          }
                          className="px-3"
                        />
                      ) : null}
                    </tr>
                  </tfoot>
                ) : null}
              </table>

              {hasMoreRows ? (
                <div ref={loadMoreRef} className="h-px w-full" />
              ) : null}
            </div>
          </div>
        </div>
      </main>

      {hasActiveMenuFilter ? (
        <div className="sr-only">{activeSourceLabel}</div>
      ) : null}

      {selectedRouteListId ? (
        <div className="sr-only">Selected lead list: {selectedRouteListId}</div>
      ) : null}
    </div>
  </div>
);
}

function getRouteListIdFromParams(params: { listId?: string | string[] }) {
  const raw = Array.isArray(params?.listId) ? params.listId[0] : params?.listId || "";

  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export default function CompanyLeadListPage() {
  const params = useParams<{ listId?: string | string[] }>();
  const listId = getRouteListIdFromParams(params || {});

  return <MentionsPageContent initialRecordType="company" initialListId={listId} />;
}
