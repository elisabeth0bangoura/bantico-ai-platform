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
  AlignHorizontalJustifyStart,
  AlertCircle,
  FileSpreadsheet,
  Upload,
  X,
} from "lucide-react";
import type { User } from "firebase/auth";
import {
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  writeBatch,
  type DocumentData,
  type DocumentReference,
} from "firebase/firestore";

import { db } from "@/lib/firebaseClient";
import { useBanticoScope } from "@/app/(platform)/BanticoScopeProvider";

export type CampaignAudienceType = "targeted";

export type CampaignWizardStep = "intro" | "name" | "details" | "link";

type MetadataField = "source" | "medium" | "content" | "term" | null;

export type CampaignEventType = "core" | "custom";

export type DestinationTrackingType = "targeted_campaign";

export type CampaignEventItem = {
  id: string;
  type: CampaignEventType;
  eventName: string;
  label: string;
  description?: string;
};

type CsvColumnMapping = {
  fullName?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  company?: string;
  role?: string;
  website?: string;
  linkedinUrl?: string;
};

type CsvLead = {
  id: string;

  name: string;
  firstName: string;
  lastName: string;
  email: string;
  company: string;
  role: string;
  website: string;
  linkedinUrl: string;

  originalCsvHeaders: string[];
  originalCsvCells: string[];
  originalCsvRowIndex: number;
  rawCsvRow: Record<string, string>;

  columnMapping: CsvColumnMapping;

  raw: Record<string, string>;
};

type TargetDraft = {
  source: "csv" | "manual";
  name: string;
  firstName: string;
  lastName: string;
  email: string;
  company: string;
  role: string;
  website: string;
  linkedinUrl: string;
  displayName: string;

  rawCsvRow: Record<string, string> | null;
  originalCsvHeaders: string[];
  originalCsvCells: string[];
  originalCsvRowIndex: number | null;
  csvColumnMapping: CsvColumnMapping | null;
};

type CreateCampaignModalProps = {
  open: boolean;
  hasCampaigns: boolean;
  canEdit: boolean;
  user: User | null;
  ownerUidForReads: string;
  workspaceIdForReads: string;
  currentProjectId: string;
  role: string;
  accessScope: string;
  projectReady: boolean;
  campaignWebsiteBase: string;
  appDomain: string;
  resetKey: number;
  onClose: () => void;
  onCreated: () => void;
};

type CreateShortLinkPayload = {
  ownerUid: string;
  ownerId: string;
  workspaceId: string;
  businessId: string;
  projectId: string;
  campaignId: string;
  leadId: string;
  targetId: string;
  targetUrl: string;
  destinationUrl: string;
  rawDestinationUrl: string;
  longTrackingUrl: string;
  targetPath: string;
  campaignPath: string;
  projectPath: string;
  linkSlug: string;
  trackingLinkId: string;
  sourcePlatform: string;
  campaignName: string;
  targetName: string;
  targetEmail: string;
  targetCompany: string;
  targetDisplayName: string;
};

type CreateShortLinkResult = {
  shortId: string;
  shortUrl: string;
};

type CampaignWebsiteOption = {
  id: string;
  projectId: string;
  label: string;
  url: string;
  domainHost: string;
  source: "firebase" | "fallback";
};


export const CORE_EVENTS: CampaignEventItem[] = [];

const CREATE_SHORT_LINK_ENDPOINT =
  process.env.NEXT_PUBLIC_FIREBASE_FUNCTIONS_REDIRECT_SHORT_LINK_URL ||
  "https://redirectshortlink-snzoakuexq-ey.a.run.app";

const BRANDFETCH_KEY =
  process.env.NEXT_PUBLIC_BRANDFETCH_KEY || "1idHhyM4UatCQKFblcg";

const BANTICO_BRAND = "#4F3BF4";
const BANTICO_BRAND_HOVER = "#4331D6";
const BANTICO_BRAND_DISABLED = "#D8D3FF";
const BANTICO_BRAND_SOFT = "#E7E4FF";

const SOURCE_BRAND_DOMAINS: Record<string, string> = {
  email: "gmail.com",
  gmail: "gmail.com",
  apollo: "apollo.io",
  clay: "clay.com",
  linkedin: "linkedin.com",
  x: "x.com",
  twitter: "x.com",
  reddit: "reddit.com",
  whatsapp: "whatsapp.com",
  slack: "slack.com",
};

const MENU_EASE = [0.22, 1, 0.36, 1] as const;

const CONTENT_VARIANTS = {
  enter: (direction: number) => ({ opacity: 0, x: direction > 0 ? 8 : -8 }),
  center: { opacity: 1, x: 0 },
  exit: (direction: number) => ({ opacity: 0, x: direction > 0 ? -8 : 8 }),
};

const CONTENT_TRANSITION = { duration: 0.2, ease: MENU_EASE } as const;

const BUTTON_LABEL_VARIANTS = {
  initial: { opacity: 0, y: 2, filter: "blur(2px)" },
  animate: { opacity: 1, y: 0, filter: "blur(0px)" },
  exit: { opacity: 0, y: -2, filter: "blur(2px)" },
};

const BUTTON_LABEL_TRANSITION = { duration: 0.08, ease: "linear" } as const;

const LAYOUT_TRANSITION = {
  type: "spring",
  stiffness: 520,
  damping: 42,
  mass: 0.75,
} as const;

const CARD_HEIGHT_TRANSITION = {
  duration: 0.28,
  ease: MENU_EASE,
} as const;

const SOURCE_OPTIONS = [
  "Email",
  "LinkedIn",
  "Apollo",
  "Clay",
  "Direct outreach",
  "X",
  "Reddit",
  "WhatsApp",
  "Slack",
  "Other",
] as const;

const MEDIUM_OPTIONS = [
  "Cold email",
  "LinkedIn DM",
  "Follow-up",
  "Manual outreach",
  "Apollo sequence",
  "Clay workflow",
  "Referral",
  "Investor outreach",
  "Sales outreach",
  "Other",
] as const;

const CONTENT_OPTIONS = [
  "first-touch-v1",
  "follow-up-v1",
  "pricing-follow-up",
  "demo-invite",
  "investor-pitch",
  "agency-outreach",
  "founder-intro",
] as const;

const TERM_OPTIONS = [
  "pricing-interest",
  "demo-interest",
  "founders",
  "agencies",
  "sales-teams",
  "investors",
  "early-customers",
] as const;

function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/https?:\/\//g, "")
    .replace(/&/g, " and ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

function cleanDomain(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0];
}

function normalizeConfiguredWebsiteUrl(value: unknown) {
  const raw = String(value ?? "").trim();

  if (!raw || raw === "null" || raw === "undefined") return "";

  const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;

  try {
    const url = new URL(withProtocol);
    const hostname = url.hostname.trim().toLowerCase();

    if (!hostname || hostname === "localhost") return "";

    url.hash = "";

    return url.toString().replace(/\/+$/g, "");
  } catch {
    return "";
  }
}

function isActiveWebsiteProject(data: DocumentData) {
  const status = String(data.status || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

  return (
    data.active !== false &&
    data.archived !== true &&
    data.deleted !== true &&
    status !== "archived" &&
    status !== "deleted"
  );
}

function getProjectConfiguredWebsiteUrl(data: DocumentData) {
  const candidates = [
    data.websiteUrl,
    data.domain,
    data.business_domain_link,
    data.domainUrl,
    data.homepageUrl,
    data.siteUrl,
    data.url,
    data.domainHost,
  ];

  for (const candidate of candidates) {
    const normalized = normalizeConfiguredWebsiteUrl(candidate);

    if (normalized) return normalized;
  }

  return "";
}

function getConfiguredWebsiteLabel({
  projectId,
  data,
  url,
}: {
  projectId: string;
  data: DocumentData;
  url: string;
}) {
  const label = String(
    data.name ||
      data.projectName ||
      data.businessName ||
      data.companyName ||
      cleanDomain(url) ||
      projectId ||
      "Website"
  ).trim();

  return label || "Website";
}

function buildConfiguredWebsiteOption({
  docId,
  data,
  source = "firebase",
}: {
  docId: string;
  data: DocumentData;
  source?: CampaignWebsiteOption["source"];
}): CampaignWebsiteOption | null {
  const url = getProjectConfiguredWebsiteUrl(data);

  if (!url) return null;

  const projectId = normalizeProjectId(data.projectId || data.id || docId) || docId;
  const domainHost = cleanDomain(url);
  const label = getConfiguredWebsiteLabel({ projectId, data, url });

  return {
    id: `${source}:${projectId}:${url}`,
    projectId,
    label,
    url,
    domainHost,
    source,
  };
}

function dedupeWebsiteOptions(options: CampaignWebsiteOption[]) {
  const seen = new Set<string>();
  const next: CampaignWebsiteOption[] = [];

  for (const option of options) {
    const key = option.url.toLowerCase();

    if (!option.url || seen.has(key)) continue;

    seen.add(key);
    next.push(option);
  }

  return next;
}


function brandfetchUrl(domain: string) {
  return `https://cdn.brandfetch.io/${domain}/w/64/h/64?c=${BRANDFETCH_KEY}`;
}

function getSourceBrandDomain(label: string) {
  const normalized = label.trim().toLowerCase();

  if (!normalized) return null;

  if (SOURCE_BRAND_DOMAINS[normalized]) {
    return SOURCE_BRAND_DOMAINS[normalized];
  }

  const cleaned = cleanDomain(label);

  if (cleaned.includes(".") && cleaned !== "localhost") {
    return cleaned;
  }

  return null;
}

function normalizeProjectId(value: unknown): string {
  if (Array.isArray(value)) return normalizeProjectId(value[0]);

  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;

    return (
      normalizeProjectId(record.projectIdForReads) ||
      normalizeProjectId(record.projectId) ||
      normalizeProjectId(record.id) ||
      normalizeProjectId(record.slug) ||
      normalizeProjectId(record.projectSlug)
    );
  }

  const raw = String(value ?? "").trim();

  if (
    !raw ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  return raw;
}

function normalizeWorkspaceId(value: unknown): string {
  if (Array.isArray(value)) return normalizeWorkspaceId(value[0]);

  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;

    return (
      normalizeWorkspaceId(record.ownerUidForReads) ||
      normalizeWorkspaceId(record.businessId) ||
      normalizeWorkspaceId(record.workspaceId) ||
      normalizeWorkspaceId(record.ownerUid) ||
      normalizeWorkspaceId(record.id)
    );
  }

  const raw = String(value ?? "").trim();

  if (
    !raw ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  return raw;
}

export function normalizeEventName(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/https?:\/\//g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_")
    .slice(0, 80);
}

export function eventNameToLabel(value: string) {
  const normalized = normalizeEventName(value);
  if (!normalized) return "";

  return normalized
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function buildSavedSlug({
  name,
  platform,
  placement,
}: {
  name: string;
  platform: string;
  placement: string;
}) {
  const base = [platform, placement, name].filter(Boolean).join("-");
  const slugBase = slugify(base) || "campaign-link";
  const suffix = Math.random().toString(36).slice(2, 7);
  return `${slugBase}-${suffix}`;
}

function buildTargetSlug({
  campaignSlug,
  targetName,
  targetCompany,
}: {
  campaignSlug: string;
  targetName: string;
  targetCompany: string;
}) {
  const targetBase =
    slugify([targetName, targetCompany].filter(Boolean).join("-")) || "target";
  const suffix = Math.random().toString(36).slice(2, 7);
  return `${campaignSlug}-${targetBase}-${suffix}`;
}

function getTargetDisplayName(name: string, company: string) {
  const cleanName = name.trim();
  const cleanCompany = company.trim();

  if (cleanName && cleanCompany) return `${cleanName} · ${cleanCompany}`;
  if (cleanName) return cleanName;
  if (cleanCompany) return cleanCompany;

  return "";
}

function mapCampaignSourceToPlatform(source: string) {
  const normalized = source.trim().toLowerCase();

  if (normalized === "linkedin") return "linkedin";
  if (normalized === "x") return "twitter";
  if (normalized === "twitter") return "twitter";
  if (normalized === "email") return "email";
  if (normalized === "gmail") return "email";
  if (normalized === "apollo") return "apollo";
  if (normalized === "clay") return "clay";
  if (normalized === "whatsapp") return "whatsapp";
  if (normalized === "slack") return "slack";
  if (normalized === "reddit") return "reddit";
  if (normalized === "direct outreach") return "direct_outreach";
  if (normalized === "direct") return "direct";

  return slugify(source) || "other";
}

function joinBaseAndPath(baseUrl: string, path: string) {
  if (!baseUrl) return path;

  const base = baseUrl.replace(/\/+$/g, "");
  const cleanPath = path.startsWith("/") ? path : `/${path}`;

  return `${base}${cleanPath}`;
}

function normalizeDestinationUrl(value: string, baseUrl: string) {
  const trimmed = value.trim();

  if (!trimmed) return "";

  if (/^https?:\/\//i.test(trimmed)) return trimmed;

  if (trimmed.startsWith("/")) return joinBaseAndPath(baseUrl, trimmed);

  return `https://${trimmed}`;
}

function buildDestinationUrl({
  rawDestinationUrl,
  ownerUid,
  projectId,
  campaignId,
  targetId,
  linkSlug,
  sourcePlatform,
  trackingType,
}: {
  rawDestinationUrl: string;
  ownerUid: string;
  projectId: string;
  campaignId: string;
  targetId?: string | null;
  linkSlug: string;
  sourcePlatform: string;
  trackingType: DestinationTrackingType;
}): string {
  const raw = rawDestinationUrl.trim();

  if (!raw) return "";

  const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;

  try {
    const url = new URL(withProtocol);

    url.searchParams.set("bnt_tracking_type", trackingType);
    url.searchParams.set("bnt_owner_uid", ownerUid);
    url.searchParams.set("bnt_workspace_id", ownerUid);
    url.searchParams.set("bnt_business_id", ownerUid);
    url.searchParams.set("bnt_project_id", projectId);
    url.searchParams.set("bnt_campaign_id", campaignId);
    url.searchParams.set("bnt_link_slug", linkSlug);
    url.searchParams.set("bnt_link_id", linkSlug);
    url.searchParams.set("bnt_source", sourcePlatform || "direct");

    url.searchParams.set("utm_source", sourcePlatform || "direct");
    url.searchParams.set("utm_medium", trackingType);
    url.searchParams.set("utm_campaign", campaignId);
    url.searchParams.set("utm_content", linkSlug);

    if (targetId) {
      url.searchParams.set("bnt_target_id", targetId);
      url.searchParams.set("bnt_lead_id", targetId);
    }

    return url.toString();
  } catch {
    return raw;
  }
}

function extractShortIdFromUrl(value: string) {
  const raw = String(value || "").trim();
  if (!raw) return "";

  try {
    const url = new URL(raw);
    const parts = url.pathname.split("/").filter(Boolean);

    if (parts[0] === "r" && parts[1]) {
      return decodeURIComponent(parts[1]);
    }
  } catch {
    const match = raw.match(/\/r\/([^/?#]+)/);
    if (match?.[1]) return decodeURIComponent(match[1]);
  }

  return "";
}

function buildScriptOnlyTrackedUrl(destinationUrl: string, shortId: string) {
  const cleanShortId = shortId.trim();
  const cleanDestinationUrl = destinationUrl.trim();

  if (!cleanShortId || !cleanDestinationUrl) return "";

  const withProtocol = /^https?:\/\//i.test(cleanDestinationUrl)
    ? cleanDestinationUrl
    : `https://${cleanDestinationUrl}`;

  try {
    const url = new URL(withProtocol);
    const paramsToDelete: string[] = [];

    url.searchParams.forEach((_, key) => {
      const normalizedKey = key.trim();

      if (
        normalizedKey === "b" ||
        normalizedKey === "bnt" ||
        normalizedKey === "bntJourney" ||
        normalizedKey.startsWith("bnt_") ||
        normalizedKey.startsWith("bantico_")
      ) {
        paramsToDelete.push(key);
      }
    });

    paramsToDelete.forEach((key) => url.searchParams.delete(key));
    url.searchParams.set("b", cleanShortId);

    return url.toString();
  } catch {
    return "";
  }
}

async function createShortLinkForTarget({
  user,
  payload,
}: {
  user: User;
  payload: CreateShortLinkPayload;
}): Promise<CreateShortLinkResult> {
  const idToken = await user.getIdToken();

  const response = await fetch(CREATE_SHORT_LINK_ENDPOINT, {
    method: "POST",
    mode: "cors",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      action: "create_short_link",
      type: "targeted_campaign_lead_link",
      ...payload,
    }),
  });

  let data: any = null;
  let rawText = "";

  try {
    rawText = await response.text();
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    data = null;
  }

  if (!response.ok) {
    throw new Error(
      data?.error ||
        data?.message ||
        rawText ||
        "Failed to create tracked link."
    );
  }

  const shortUrlFromResponse = String(
    data?.shortUrl || data?.url || data?.link || data?.bantico_link || ""
  ).trim();

  const shortIdFromResponse = String(
    data?.shortId ||
      data?.id ||
      data?.slug ||
      data?.shortCode ||
      extractShortIdFromUrl(shortUrlFromResponse) ||
      ""
  ).trim();

  if (!shortIdFromResponse) {
    throw new Error("Short link backend did not return a shortId.");
  }

  const scriptOnlyUrl = buildScriptOnlyTrackedUrl(
    payload.rawDestinationUrl || payload.destinationUrl || payload.targetUrl,
    shortIdFromResponse
  );

  if (!scriptOnlyUrl) {
    throw new Error("Could not build script-only tracked URL.");
  }

  return {
    shortId: shortIdFromResponse,
    shortUrl: scriptOnlyUrl,
  };
}

function makeLocalId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function splitCsvLine(line: string, trimCells = true) {
  const cells: string[] = [];
  let current = "";
  let insideQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    const next = line[i + 1];

    if (char === '"' && insideQuotes && next === '"') {
      current += '"';
      i += 1;
      continue;
    }

    if (char === '"') {
      insideQuotes = !insideQuotes;
      continue;
    }

    if (char === "," && !insideQuotes) {
      cells.push(current);
      current = "";
      continue;
    }

    current += char;
  }

  cells.push(current);

  return cells.map((cell) => {
    const unwrapped = cell.replace(/^"|"$/g, "");
    return trimCells ? unwrapped.trim() : unwrapped;
  });
}

function normalizeCsvHeaderForMatching(value: string) {
  return String(value || "")
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_");
}

function buildRawCsvRow(headers: string[], cells: string[]) {
  const row: Record<string, string> = {};

  headers.forEach((header, index) => {
    const exactHeader = header || `__empty_header_${index + 1}`;
    const value = String(cells[index] ?? "");

    if (Object.prototype.hasOwnProperty.call(row, exactHeader)) {
      row[`${exactHeader}__duplicate_${index + 1}`] = value;
      return;
    }

    row[exactHeader] = value;
  });

  return row;
}

const CSV_FIELD_ALIASES: Record<keyof CsvColumnMapping, string[]> = {
  fullName: [
    "name",
    "full name",
    "full_name",
    "fullname",
    "person",
    "person name",
    "contact",
    "contact name",
    "lead",
    "lead name",
    "target name",
  ],
  firstName: [
    "first name",
    "first_name",
    "firstname",
    "given name",
    "given_name",
    "forename",
  ],
  lastName: [
    "last name",
    "last_name",
    "lastname",
    "surname",
    "family name",
    "family_name",
  ],
  email: [
    "email",
    "e-mail",
    "email address",
    "email_address",
    "work email",
    "work_email",
    "business email",
    "business_email",
    "company email",
    "lead email",
    "target email",
    "person email",
    "apollo email",
    "verified email",
  ],
  company: [
    "company",
    "company name",
    "company_name",
    "organization",
    "organisation",
    "organization name",
    "organisation name",
    "account",
    "account name",
    "employer",
    "current company",
  ],
  role: [
    "role",
    "title",
    "job title",
    "job_title",
    "position",
    "headline",
    "seniority",
    "person title",
    "contact title",
  ],
  website: [
    "website",
    "site",
    "url",
    "company website",
    "company_website",
    "domain",
    "company domain",
    "company_domain",
    "organization website",
  ],
  linkedinUrl: [
    "linkedin",
    "linkedin url",
    "linkedin_url",
    "linkedin profile",
    "linkedin_profile",
    "person linkedin",
    "person linkedin url",
    "contact linkedin",
    "profile url",
  ],
};

function pickCsvHeader(
  headers: string[],
  aliases: string[],
  avoidHeaders: string[] = []
) {
  const avoid = new Set(avoidHeaders.filter(Boolean));
  const normalizedAliases = aliases.map(normalizeCsvHeaderForMatching);

  const exact = headers.find((header) => {
    if (avoid.has(header)) return false;
    const normalizedHeader = normalizeCsvHeaderForMatching(header);
    return normalizedAliases.includes(normalizedHeader);
  });

  if (exact) return exact;

  const contains = headers.find((header) => {
    if (avoid.has(header)) return false;

    const normalizedHeader = normalizeCsvHeaderForMatching(header);

    return normalizedAliases.some((alias) => {
      if (!alias) return false;
      return normalizedHeader === alias || normalizedHeader.includes(alias);
    });
  });

  return contains || "";
}

function inferCsvColumnMapping(
  headers: string[],
  sourceHint = ""
): CsvColumnMapping {
  const mapping: CsvColumnMapping = {};

  mapping.email = pickCsvHeader(headers, CSV_FIELD_ALIASES.email);
  mapping.fullName = pickCsvHeader(headers, CSV_FIELD_ALIASES.fullName);
  mapping.firstName = pickCsvHeader(headers, CSV_FIELD_ALIASES.firstName, [
    mapping.fullName || "",
  ]);
  mapping.lastName = pickCsvHeader(headers, CSV_FIELD_ALIASES.lastName, [
    mapping.fullName || "",
  ]);
  mapping.company = pickCsvHeader(headers, CSV_FIELD_ALIASES.company);
  mapping.role = pickCsvHeader(headers, CSV_FIELD_ALIASES.role);
  mapping.website = pickCsvHeader(headers, CSV_FIELD_ALIASES.website);
  mapping.linkedinUrl = pickCsvHeader(headers, CSV_FIELD_ALIASES.linkedinUrl);

  const normalizedSource = normalizeCsvHeaderForMatching(sourceHint);

  if (normalizedSource === "apollo") {
    mapping.company ||= pickCsvHeader(headers, [
      "account name",
      "organization name",
      "company name",
    ]);

    mapping.linkedinUrl ||= pickCsvHeader(headers, [
      "person linkedin url",
      "linkedin url",
      "linkedin profile",
    ]);
  }

  if (normalizedSource === "clay") {
    mapping.company ||= pickCsvHeader(headers, [
      "company",
      "company name",
      "organization",
    ]);

    mapping.website ||= pickCsvHeader(headers, [
      "company domain",
      "domain",
      "website",
    ]);
  }

  return Object.fromEntries(
    Object.entries(mapping).filter(([, value]) => Boolean(value))
  ) as CsvColumnMapping;
}

function getCsvMappedValue(
  row: Record<string, string>,
  headerName?: string
): string {
  if (!headerName) return "";

  const exact = row[headerName];

  if (typeof exact === "string") return exact.trim();

  const wanted = normalizeCsvHeaderForMatching(headerName);

  const matchingKey = Object.keys(row).find(
    (key) => normalizeCsvHeaderForMatching(key) === wanted
  );

  return matchingKey ? String(row[matchingKey] || "").trim() : "";
}

function parseCsvLeads(text: string, sourceHint = ""): CsvLead[] {
  const lines = text
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .filter((line) => line.trim().length > 0);

  if (lines.length < 2) return [];

  const originalCsvHeaders = splitCsvLine(lines[0], false).map((header, index) =>
    index === 0 ? header.replace(/^\uFEFF/, "") : header
  );

  const columnMapping = inferCsvColumnMapping(originalCsvHeaders, sourceHint);

  return lines
    .slice(1)
    .map((line, rowIndex) => {
      const originalCsvCells = splitCsvLine(line, false);
      const rawCsvRow = buildRawCsvRow(originalCsvHeaders, originalCsvCells);

      const firstName = getCsvMappedValue(rawCsvRow, columnMapping.firstName);
      const lastName = getCsvMappedValue(rawCsvRow, columnMapping.lastName);
      const fullName = getCsvMappedValue(rawCsvRow, columnMapping.fullName);

      const email = getCsvMappedValue(rawCsvRow, columnMapping.email);
      const company = getCsvMappedValue(rawCsvRow, columnMapping.company);
      const role = getCsvMappedValue(rawCsvRow, columnMapping.role);
      const website = getCsvMappedValue(rawCsvRow, columnMapping.website);
      const linkedinUrl = getCsvMappedValue(
        rawCsvRow,
        columnMapping.linkedinUrl
      );

      const name =
        fullName ||
        [firstName, lastName].filter(Boolean).join(" ").trim() ||
        email ||
        company;

      if (!name && !email && !company) return null;

      return {
        id: makeLocalId(),

        name,
        firstName,
        lastName,
        email,
        company,
        role,
        website,
        linkedinUrl,

        originalCsvHeaders,
        originalCsvCells,
        originalCsvRowIndex: rowIndex + 1,
        rawCsvRow,
        columnMapping,

        raw: rawCsvRow,
      };
    })
    .filter(Boolean) as CsvLead[];
}

export function parseCampaignAudienceType(): CampaignAudienceType {
  return "targeted";
}

export function parseCampaignEvents(value: unknown): CampaignEventItem[] {
  if (!Array.isArray(value)) return [];

  return value
    .map((event: any) => {
      const rawEventName = normalizeEventName(String(event?.eventName || ""));

      if (!rawEventName) return null;

      const rawType = String(event?.type || "").trim();
      const type: CampaignEventType = rawType === "custom" ? "custom" : "core";

      return {
        id: String(event?.id || `${type}_${rawEventName}`),
        type,
        eventName: rawEventName,
        label: String(event?.label || eventNameToLabel(rawEventName)),
        description: String(event?.description || ""),
      } satisfies CampaignEventItem;
    })
    .filter(Boolean) as CampaignEventItem[];
}

function WizardPill({ children }: { children: React.ReactNode }) {
  return (
    <div className="inline-flex h-6 items-center rounded-full bg-zinc-100 px-2.5 text-[11px] font-medium text-zinc-500">
      {children}
    </div>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-2 text-left text-[12px] font-medium text-zinc-500">
      {children}
    </div>
  );
}

function ModalInput(
  props: React.InputHTMLAttributes<HTMLInputElement> & { className?: string }
) {
  const { className = "", ...rest } = props;

  return (
    <input
      {...rest}
      className={`h-10 w-full rounded-[16px] border border-zinc-200 bg-white px-3.5 text-[14px] text-zinc-900 outline-none transition focus:border-[#4F3BF4] focus:ring-1 focus:ring-[#4F3BF4] ${className}`}
    />
  );
}

function FlatTargetInput(
  props: React.InputHTMLAttributes<HTMLInputElement> & { className?: string }
) {
  const { className = "", ...rest } = props;

  return (
    <input
      {...rest}
      className={`h-10 w-full rounded-none border-0 border-b border-zinc-100 bg-white px-3.5 text-[14px] text-zinc-900 outline-none transition placeholder:text-zinc-400 focus:bg-white ${className}`}
    />
  );
}

function SecondaryButton({
  children,
  onClick,
}: {
  children: React.ReactNode;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="select-none flex items-center relative cursor-pointer justify-center whitespace-nowrap font-medium transition-all rounded-full h-11 w-full bg-zinc-100 text-zinc-700 hover:bg-zinc-200 active:scale-99 px-5"
    >
      {children}
    </button>
  );
}

function PrimaryButton({
  step,
  disabled,
  submitting,
  onClick,
}: {
  step: CampaignWizardStep;
  disabled?: boolean;
  submitting?: boolean;
  onClick?: () => void;
}) {
  return (
    <motion.button
      layout
      type="button"
      onClick={onClick}
      disabled={disabled}
      transition={LAYOUT_TRANSITION}
      style={{
        backgroundColor: disabled ? BANTICO_BRAND_DISABLED : BANTICO_BRAND,
      }}
      onMouseEnter={(event) => {
        if (!disabled) {
          event.currentTarget.style.backgroundColor = BANTICO_BRAND_HOVER;
        }
      }}
      onMouseLeave={(event) => {
        event.currentTarget.style.backgroundColor = disabled
          ? BANTICO_BRAND_DISABLED
          : BANTICO_BRAND;
      }}
      className="select-none flex items-center relative cursor-pointer justify-center whitespace-nowrap font-medium transition-all rounded-full h-11 gap-2 w-full text-white active:scale-99 px-5 disabled:text-white disabled:cursor-not-allowed"
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={`${step}-${submitting ? "submitting" : "idle"}`}
          variants={BUTTON_LABEL_VARIANTS}
          initial="initial"
          animate="animate"
          exit="exit"
          transition={BUTTON_LABEL_TRANSITION}
          className="inline-flex items-center gap-2"
        >
          {submitting ? (
            <>Creating…</>
          ) : step === "intro" ? (
            <>
              <svg
                width="16"
                height="16"
                fill="none"
                viewBox="0 0 16 16"
                className="size-4"
              >
                <path
                  d="M8 1V8M8 8V15M8 8H1M8 8H15"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
              Create campaign
            </>
          ) : step === "link" ? (
            <>Create</>
          ) : (
            <>Continue</>
          )}
        </motion.span>
      </AnimatePresence>
    </motion.button>
  );
}

function BrandfetchIcon({ domain }: { domain: string }) {
  const [failed, setFailed] = useState(false);

  if (failed) return <SourceFallbackIcon />;

  return (
    <img
      alt=""
      src={brandfetchUrl(domain)}
      onError={() => setFailed(true)}
      className="h-4 w-4 rounded-full object-contain"
      style={{ width: 16, height: 16 }}
    />
  );
}

function EmailSourceIcon() {
  return (
    <svg
      width="16"
      height="16"
      fill="none"
      viewBox="0 0 16 16"
      className="text-zinc-500"
    >
      <path
        d="M2.25 4.5C2.25 3.67157 2.92157 3 3.75 3H12.25C13.0784 3 13.75 3.67157 13.75 4.5V11.5C13.75 12.3284 13.0784 13 12.25 13H3.75C2.92157 13 2.25 12.3284 2.25 11.5V4.5Z"
        stroke="currentColor"
        strokeWidth="1.35"
      />
      <path
        d="M3 4.5L7.426 8.017C7.762 8.284 8.238 8.284 8.574 8.017L13 4.5"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function DirectOutreachIcon() {
  return (
    <svg
      width="16"
      height="16"
      fill="none"
      viewBox="0 0 16 16"
      className="text-zinc-500"
    >
      <path
        d="M9.17647 4L13 8L9.17647 12M3 8H12.1176"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SourceFallbackIcon() {
  return (
    <svg
      width="16"
      height="16"
      fill="none"
      viewBox="0 0 16 16"
      className="text-zinc-500"
    >
      <path
        d="M8 15C11.866 15 15 11.866 15 8C15 4.13401 11.866 1 8 1M8 15C4.13401 15 1 11.866 1 8C1 4.13401 4.13401 1 8 1M8 15C6.22373 15 4.78378 11.866 4.78378 8C4.78378 4.13401 6.22373 1 8 1M8 15C9.77626 15 11.2162 11.866 11.2162 8C11.2162 4.13401 9.77626 1 8 1M14.8108 8H1.18919"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="square"
      />
    </svg>
  );
}

function SourceOptionIcon({ label }: { label: string }) {
  const normalized = label.trim().toLowerCase();

  if (normalized === "email") return <EmailSourceIcon />;
  if (normalized === "direct outreach" || normalized === "direct") {
    return <DirectOutreachIcon />;
  }

  const domain = getSourceBrandDomain(label);

  if (domain) return <BrandfetchIcon domain={domain} />;

  return <SourceFallbackIcon />;
}

function ChevronRightIcon() {
  return (
    <svg
      width="16"
      height="16"
      fill="none"
      viewBox="0 0 16 16"
      className="size-4 text-zinc-400"
    >
      <path
        d="M6 12L10 8L6 4"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ChevronDownIcon() {
  return (
    <svg
      width="16"
      height="16"
      fill="none"
      viewBox="0 0 16 16"
      className="size-4 text-zinc-400"
    >
      <path
        d="M4 6L8 10L12 6"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg
      width="16"
      height="16"
      fill="none"
      viewBox="0 0 16 16"
      className="size-4 text-zinc-400"
    >
      <path
        d="M8 3V13M3 8H13"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      width="16"
      height="16"
      fill="none"
      viewBox="0 0 16 16"
      className="size-4 text-[#4F3BF4]"
    >
      <path
        d="M3.5 8.5L6.5 11.5L12.5 4.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg
      width="16"
      height="16"
      fill="none"
      viewBox="0 0 16 16"
      className="size-4 text-zinc-400"
    >
      <path
        d="M11.5 11.5L14 14"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <circle cx="7" cy="7" r="4.75" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

function MetadataIcon({ field }: { field: Exclude<MetadataField, null> }) {
  if (field === "source") return <SourceFallbackIcon />;

  if (field === "medium") {
    return (
      <svg
        width="16"
        height="16"
        fill="none"
        viewBox="0 0 16 16"
        className="text-zinc-500"
      >
        <path
          d="M2 8H14M8 2V14"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
        <path
          d="M3.5 3.5L12.5 12.5"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (field === "content") {
    return (
      <svg
        width="16"
        height="16"
        fill="none"
        viewBox="0 0 16 16"
        className="text-zinc-500"
      >
        <path
          d="M4 3.5H12M4 6.5H12M4 9.5H9.5M3 2H13V14H3V2Z"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return (
    <svg
      width="16"
      height="16"
      fill="none"
      viewBox="0 0 16 16"
      className="text-zinc-500"
    >
      <path
        d="M3 4H13M5 8H11M6.5 12H9.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function MetadataLeadingIcon({
  field,
  value,
}: {
  field: Exclude<MetadataField, null>;
  value?: string;
}) {
  if (field === "source" && value) return <SourceOptionIcon label={value} />;

  return <MetadataIcon field={field} />;
}

function MetadataPickerIcon({
  field,
  value,
}: {
  field: Exclude<MetadataField, null>;
  value: string;
}) {
  if (field === "source") return <SourceOptionIcon label={value} />;

  return <MetadataIcon field={field} />;
}

function MetadataRow({
  field,
  label,
  value,
  onClick,
}: {
  field: Exclude<MetadataField, null>;
  label: string;
  value: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-center gap-2 w-full px-2.5 h-11 bg-white hover:bg-zinc-50 transition-colors text-left border-b border-zinc-100 last:border-none"
    >
      <span className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full">
        <MetadataLeadingIcon field={field} value={value} />
      </span>

      <span className="flex-1 font-medium text-sm text-zinc-900">{label}</span>

      {value ? (
        <span className="max-w-[120px] truncate text-xs text-zinc-400">
          {value}
        </span>
      ) : (
        <span className="text-xs text-zinc-300">Add</span>
      )}

      <ChevronRightIcon />
    </button>
  );
}

function WebsiteDropdown({
  value,
  options,
  loading,
  onSelect,
}: {
  value: string;
  options: CampaignWebsiteOption[];
  loading: boolean;
  onSelect: (option: CampaignWebsiteOption) => void;
}) {
  const [search, setSearch] = useState("");

  const selectedOption =
    options.find((option) => option.url === value) || options[0] || null;

  const filteredOptions = useMemo(() => {
    const query = search.trim().toLowerCase();

    if (!query) return options;

    return options.filter((option) => {
      return [option.label, option.url, option.domainHost, option.projectId]
        .filter(Boolean)
        .some((part) => part.toLowerCase().includes(query));
    });
  }, [options, search]);

  function renderWebsiteIcon(option?: CampaignWebsiteOption | null) {
    const domain = cleanDomain(option?.domainHost || option?.url || "");

    if (domain && domain !== "localhost") {
      return <BrandfetchIcon domain={domain} />;
    }

    if (domain === "localhost") {
      return (
        <img
          alt=""
          src="/Logo_SendHug.png"
          className="h-4 w-4 rounded-full object-contain"
          style={{ width: 16, height: 16 }}
        />
      );
    }

    return <SourceFallbackIcon />;
  }

  return (
    <div className="w-full pt-1">
      <div className="relative">
        <div className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2">
          <SearchIcon />
        </div>

        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search websites"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className="h-10 w-full rounded-[16px] border border-zinc-200 bg-white pl-10 pr-3.5 text-[14px] text-zinc-900 outline-none transition focus:border-[#4F3BF4] focus:ring-1 focus:ring-[#4F3BF4]"
        />
      </div>

      <div className="mt-3 flex flex-col rounded-lg bg-zinc-100 p-1 gap-1">
        <div className="max-h-[280px] overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
          <div className="flex flex-col overflow-hidden rounded-[8px] bg-white">
            {loading ? (
              <div className="flex h-11 items-center gap-2 bg-white px-3 text-sm text-zinc-400">
                <span className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full">
                  <SourceFallbackIcon />
                </span>
                Loading configured websites…
              </div>
            ) : filteredOptions.length > 0 ? (
              filteredOptions.map((option, index) => {
                const selected = option.url === selectedOption?.url;
                const isLast = index === filteredOptions.length - 1;

                return (
                  <button
                    key={option.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => {
                      onSelect(option);
                      setSearch("");
                    }}
                    className={`flex h-11 w-full items-center gap-2 bg-white px-3 text-left transition-colors hover:bg-zinc-50 ${
                      isLast ? "" : "border-b border-zinc-100"
                    }`}
                  >
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full">
                      {renderWebsiteIcon(option)}
                    </span>

                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-zinc-900">
                        {option.label}
                      </span>
                      <span className="block truncate text-[11px] font-normal text-zinc-400">
                        {option.domainHost || option.url}
                      </span>
                    </span>

                    {selected ? <CheckIcon /> : <PlusIcon />}
                  </button>
                );
              })
            ) : (
              <div className="flex items-center justify-center px-3 py-6 text-sm text-zinc-400">
                No configured website found
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function CreateCampaignModal({
  open,
  hasCampaigns,
  canEdit,
  user,
  ownerUidForReads: ownerUidForReadsProp,
  workspaceIdForReads: workspaceIdForReadsProp,
  currentProjectId: currentProjectIdProp,
  role: roleProp,
  accessScope: accessScopeProp,
  projectReady: projectReadyProp,
  campaignWebsiteBase,
  appDomain,
  resetKey,
  onClose,
  onCreated,
}: CreateCampaignModalProps) {
  const scope = useBanticoScope();

  const ownerUidForReads = useMemo(
    () => normalizeWorkspaceId(scope.ownerUidForReads || ownerUidForReadsProp),
    [scope.ownerUidForReads, ownerUidForReadsProp]
  );

  const workspaceIdForReads = useMemo(
    () =>
      normalizeWorkspaceId(
        scope.workspaceId ||
          scope.businessId ||
          workspaceIdForReadsProp ||
          ownerUidForReads
      ),
    [
      scope.workspaceId,
      scope.businessId,
      workspaceIdForReadsProp,
      ownerUidForReads,
    ]
  );

  const currentProjectId = useMemo(
    () =>
      normalizeProjectId(
        scope.projectIdForReads || scope.projectId || currentProjectIdProp
      ),
    [scope.projectIdForReads, scope.projectId, currentProjectIdProp]
  );

  const role = String(scope.role || scope.workspaceRole || roleProp || "");
  const accessScope = String(scope.accessScope || accessScopeProp || "");

  const projectReady = Boolean(
    ownerUidForReads &&
      currentProjectId &&
      (!scope.loading || Boolean(projectReadyProp))
  );

  const bodyContentRef = useRef<HTMLDivElement | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const [modalHeight, setModalHeight] = useState<number | "auto">("auto");

  const [wizardStep, setWizardStep] = useState<CampaignWizardStep>("intro");
  const [wizardDirection, setWizardDirection] = useState(1);

  const [campaignName, setCampaignName] = useState("");
  const [campaignSource, setCampaignSource] = useState("");
  const [campaignMedium, setCampaignMedium] = useState("");
  const [campaignContent, setCampaignContent] = useState("");
  const [campaignTerm, setCampaignTerm] = useState("");
  const [firstTargetName, setFirstTargetName] = useState("");
  const [firstTargetCompany, setFirstTargetCompany] = useState("");
  const [linkName, setLinkName] = useState("");
  const [linkDestination, setLinkDestination] = useState("");
  const [configuredWebsiteOptions, setConfiguredWebsiteOptions] = useState<
    CampaignWebsiteOption[]
  >([]);
  const [loadingWebsiteOptions, setLoadingWebsiteOptions] = useState(false);

  const [csvFileName, setCsvFileName] = useState("");
  const [csvLeads, setCsvLeads] = useState<CsvLead[]>([]);
  const [csvUploadError, setCsvUploadError] = useState("");

  const [activeMetadataField, setActiveMetadataField] =
    useState<MetadataField>(null);
  const [metadataSearch, setMetadataSearch] = useState("");
  const [metadataDirection, setMetadataDirection] = useState(1);

  const [submittingCampaign, setSubmittingCampaign] = useState(false);
  const [wizardError, setWizardError] = useState("");

  const [dismissedForResetKey, setDismissedForResetKey] = useState<
    number | null
  >(null);
  const modalVisible = open && dismissedForResetKey !== resetKey;
  const previousOpenRef = useRef(open);

  useEffect(() => {
    if (!open) {
      setDismissedForResetKey(null);
    }

    if (open && !previousOpenRef.current) {
      setDismissedForResetKey(null);
    }

    previousOpenRef.current = open;
  }, [open]);

  useEffect(() => {
    setDismissedForResetKey(null);
  }, [resetKey]);

  const resetWizard = useCallback(() => {
    setWizardStep("intro");
    setWizardDirection(1);
    setCampaignName("");
    setCampaignSource("");
    setCampaignMedium("");
    setCampaignContent("");
    setCampaignTerm("");
    setFirstTargetName("");
    setFirstTargetCompany("");
    setLinkName("");
    setLinkDestination("");
    setCsvFileName("");
    setCsvLeads([]);
    setCsvUploadError("");
    setActiveMetadataField(null);
    setMetadataSearch("");
    setMetadataDirection(1);
    setWizardError("");
    setSubmittingCampaign(false);
    setModalHeight("auto");

    if (csvInputRef.current) {
      csvInputRef.current.value = "";
    }
  }, []);

  const requestClose = useCallback(() => {
    setActiveMetadataField(null);
    setMetadataSearch("");
    setDismissedForResetKey(resetKey);
    onClose();
  }, [onClose, resetKey]);

  const measureModalHeight = useCallback(() => {
    const body = bodyContentRef.current;
    const footer = footerRef.current;

    if (!body || !footer) return;

    const maxHeight =
      typeof window !== "undefined"
        ? Math.max(300, window.innerHeight - 28)
        : 760;

    const nextHeight = Math.min(
      maxHeight,
      Math.max(300, Math.ceil(body.scrollHeight + footer.scrollHeight))
    );

    setModalHeight((current) => {
      if (typeof current === "number" && Math.abs(current - nextHeight) < 1) {
        return current;
      }

      return nextHeight;
    });
  }, []);

  useEffect(() => {
    if (!modalVisible) return;
    resetWizard();
  }, [modalVisible, resetKey, resetWizard]);

  useEffect(() => {
    if (!modalVisible) return;

    const prevBody = document.body.style.overflow;
    const prevHtml = document.documentElement.style.overflow;

    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = prevBody;
      document.documentElement.style.overflow = prevHtml;
    };
  }, [modalVisible]);

  useEffect(() => {
    if (!modalVisible) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") requestClose();
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [modalVisible, requestClose]);

  const workspaceId = workspaceIdForReads || ownerUidForReads;

  useEffect(() => {
    if (!ownerUidForReads) {
      setConfiguredWebsiteOptions([]);
      setLoadingWebsiteOptions(false);
      return;
    }

    setLoadingWebsiteOptions(true);

    let businessLoaded = false;
    let projectsLoaded = false;
    let businessOptions: CampaignWebsiteOption[] = [];
    let projectOptions: CampaignWebsiteOption[] = [];

    const sortAndEmit = () => {
      const sortedOptions = dedupeWebsiteOptions([
        ...projectOptions,
        ...businessOptions,
      ]).sort((a, b) => {
        const aSelected = a.projectId === currentProjectId ? 0 : 1;
        const bSelected = b.projectId === currentProjectId ? 0 : 1;

        if (aSelected !== bSelected) return aSelected - bSelected;

        return a.label.localeCompare(b.label);
      });

      setConfiguredWebsiteOptions(sortedOptions);

      if (businessLoaded && projectsLoaded) {
        setLoadingWebsiteOptions(false);
      }
    };

    const businessRef = doc(db, "businesses", ownerUidForReads);
    const projectsRef = collection(db, "businesses", ownerUidForReads, "Projects");

    const unsubscribeBusiness = onSnapshot(
      businessRef,
      (snapshot) => {
        businessLoaded = true;

        if (!snapshot.exists()) {
          businessOptions = [];
          sortAndEmit();
          return;
        }

        const data = snapshot.data() as DocumentData;

        const option = buildConfiguredWebsiteOption({
          docId: ownerUidForReads,
          data: {
            ...data,
            id: currentProjectId || data.id || ownerUidForReads,
            projectId: currentProjectId || data.projectId || data.id || ownerUidForReads,
            name:
              data.name ||
              data.businessName ||
              data.companyName ||
              data.projectName ||
              "Website",
          },
          source: "firebase",
        });

        businessOptions = option
          ? [
              {
                ...option,
                id: `firebase:business:${ownerUidForReads}:${option.url}`,
              },
            ]
          : [];

        sortAndEmit();
      },
      (error) => {
        console.error("Failed to fetch configured business website:", error);
        businessLoaded = true;
        businessOptions = [];
        sortAndEmit();
      }
    );

    const unsubscribeProjects = onSnapshot(
      projectsRef,
      (snapshot) => {
        projectsLoaded = true;

        projectOptions = snapshot.docs
          .map((projectDoc) => {
            const data = projectDoc.data() as DocumentData;

            if (!isActiveWebsiteProject(data)) return null;

            return buildConfiguredWebsiteOption({
              docId: projectDoc.id,
              data,
              source: "firebase",
            });
          })
          .filter((option): option is CampaignWebsiteOption => Boolean(option));

        sortAndEmit();
      },
      (error) => {
        console.error("Failed to fetch configured project websites:", error);
        projectsLoaded = true;
        projectOptions = [];
        sortAndEmit();
      }
    );

    return () => {
      unsubscribeBusiness();
      unsubscribeProjects();
    };
  }, [ownerUidForReads, currentProjectId]);

  const fallbackWebsiteOption = useMemo<CampaignWebsiteOption | null>(() => {
    const fallbackUrl = normalizeConfiguredWebsiteUrl(campaignWebsiteBase);

    if (!fallbackUrl) return null;

    return {
      id: `fallback:${fallbackUrl}`,
      projectId: currentProjectId || "fallback",
      label: cleanDomain(fallbackUrl) || "Website",
      url: fallbackUrl,
      domainHost: cleanDomain(fallbackUrl),
      source: "fallback",
    };
  }, [campaignWebsiteBase, currentProjectId]);

  const websiteOptions = useMemo(() => {
    if (configuredWebsiteOptions.length > 0) {
      return configuredWebsiteOptions;
    }

    return fallbackWebsiteOption ? [fallbackWebsiteOption] : [];
  }, [configuredWebsiteOptions, fallbackWebsiteOption]);

  const preferredWebsiteOption = useMemo(() => {
    return (
      websiteOptions.find((option) => option.projectId === currentProjectId) ||
      websiteOptions[0] ||
      null
    );
  }, [currentProjectId, websiteOptions]);

  useEffect(() => {
    if (!modalVisible || wizardStep !== "link") return;
    if (!preferredWebsiteOption?.url) return;

    const selectedUrl = linkDestination.trim();
    const selectedUrlExists = websiteOptions.some(
      (option) => option.url === selectedUrl
    );

    if (!selectedUrl || !selectedUrlExists) {
      setLinkDestination(preferredWebsiteOption.url);
    }
  }, [linkDestination, modalVisible, preferredWebsiteOption, websiteOptions, wizardStep]);

  const firstTargetDisplayName = useMemo(
    () => getTargetDisplayName(firstTargetName, firstTargetCompany),
    [firstTargetCompany, firstTargetName]
  );

  const hasFirstTarget = firstTargetDisplayName.trim().length > 0;

  const canContinueFromName = campaignName.trim().length > 0;
  const canContinueFromDetails = campaignSource.trim().length > 0;

  const canCreateCampaign =
    canEdit &&
    canContinueFromDetails &&
    linkName.trim().length > 0 &&
    linkDestination.trim().length > 0 &&
    Boolean(user && ownerUidForReads && currentProjectId) &&
    projectReady &&
    !submittingCampaign;

  const goToStep = (nextStep: CampaignWizardStep, direction: number) => {
    setWizardError("");
    setWizardDirection(direction);
    setWizardStep(nextStep);
  };

  const getMetadataValue = (field: Exclude<MetadataField, null>) => {
    if (field === "source") return campaignSource;
    if (field === "medium") return campaignMedium;
    if (field === "content") return campaignContent;
    return campaignTerm;
  };

  const setMetadataValue = (
    field: Exclude<MetadataField, null>,
    value: string
  ) => {
    if (field === "source") {
      setCampaignSource(value);
      return;
    }

    if (field === "medium") {
      setCampaignMedium(value);
      return;
    }

    if (field === "content") {
      setCampaignContent(value);
      return;
    }

    setCampaignTerm(value);
  };

  const openMetadataField = (field: Exclude<MetadataField, null>) => {
    setMetadataDirection(1);
    setActiveMetadataField(field);
    setMetadataSearch(getMetadataValue(field));
  };

  const closeMetadataField = () => {
    setMetadataDirection(-1);
    setActiveMetadataField(null);
    setMetadataSearch("");
  };

  const openLinkStep = () => {
    if (!linkName.trim()) setLinkName(campaignName.trim());

    if (!linkDestination.trim() && preferredWebsiteOption?.url) {
      setLinkDestination(preferredWebsiteOption.url);
    }

    goToStep("link", 1);
  };

  const clearCsvUpload = useCallback(() => {
    setCsvFileName("");
    setCsvLeads([]);
    setCsvUploadError("");

    if (csvInputRef.current) {
      csvInputRef.current.value = "";
    }
  }, []);

  const handleCsvUpload = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.currentTarget.files?.[0];

      event.currentTarget.value = "";

      if (!file) return;

      if (!file.name.toLowerCase().endsWith(".csv")) {
        setCsvUploadError("Please upload a CSV file.");
        return;
      }

      try {
        const text = await file.text();
        const leads = parseCsvLeads(text, campaignSource);

        if (leads.length === 0) {
          setCsvUploadError(
            "No leads found. Your CSV needs at least a name, email, or company column."
          );
          return;
        }

        setCsvFileName(file.name);
        setCsvLeads(leads);
        setCsvUploadError("");
      } catch {
        setCsvUploadError("Could not read this CSV file.");
      }
    },
    [campaignSource]
  );



  

  const handlePrimaryAction = async () => {
    setWizardError("");

    if (!canEdit) {
      setWizardError("Clients can view campaign data, but cannot create or edit.");
      return;
    }

    if (wizardStep === "intro") {
      goToStep("name", 1);
      return;
    }

    if (wizardStep === "name") {
      if (!canContinueFromName) return;
      goToStep("details", 1);
      return;
    }

    if (wizardStep === "details") {
      if (!canContinueFromDetails) return;
      openLinkStep();
      return;
    }

    if (!canCreateCampaign) return;

    if (!user) {
      setWizardError("Please sign in first to create a campaign.");
      return;
    }

    if (!ownerUidForReads || !currentProjectId) {
      setWizardError("No workspace or project selected.");
      return;
    }

    const ownerUid = ownerUidForReads;
    const actorUid = user.uid;
    const activeProjectPath = `businesses/${ownerUid}/Projects/${currentProjectId}`;

    setSubmittingCampaign(true);

    try {
      const selectedAudienceType: CampaignAudienceType = "targeted";
      const platform = mapCampaignSourceToPlatform(campaignSource);

      const placement =
        campaignContent.trim() ||
        campaignMedium.trim() ||
        campaignTerm.trim() ||
        "targeted-outreach";

      const rawDestinationUrl = normalizeDestinationUrl(
        linkDestination,
        campaignWebsiteBase
      );

      if (!rawDestinationUrl) throw new Error("Destination URL is required.");

      const slug = buildSavedSlug({
        name: linkName.trim(),
        platform,
        placement,
      });

      const trackingUrl = `${appDomain}/tracking/${ownerUid}/${slug}?workspaceId=${encodeURIComponent(
        workspaceId
      )}&projectId=${encodeURIComponent(currentProjectId)}`;

      const campaignId = crypto.randomUUID();
      const campaignPath = `${activeProjectPath}/Campaigns/${campaignId}`;
      const campaignEventsPath = `${campaignPath}/events`;
      const campaignSessionsPath = `${campaignPath}/sessions`;
      const campaignTargetsPath = `${campaignPath}/Targets`;
      const campaignLeadsPath = `${campaignPath}/Leads`;
      const projectLeadsPath = `${activeProjectPath}/Leads`;
      const mentionsPath = `${activeProjectPath}/Mentions`;

      const campaignRef = doc(
        db,
        "businesses",
        ownerUid,
        "Projects",
        currentProjectId,
        "Campaigns",
        campaignId
      );

      const campaignResolverRef = doc(
        db,
        "businesses",
        ownerUid,
        "Projects",
        currentProjectId,
        "TrackingLinks",
        slug
      );

      const selectedEventsPayload: CampaignEventItem[] = [];
      const eventNames: string[] = [];

      const csvTargetDrafts: TargetDraft[] = csvLeads
        .map((lead): TargetDraft | null => {
          const displayName =
            getTargetDisplayName(lead.name, lead.company) ||
            lead.email ||
            lead.company ||
            "Lead";

          if (!displayName) return null;

          return {
            source: "csv",
            name: lead.name,
            firstName: lead.firstName,
            lastName: lead.lastName,
            email: lead.email,
            company: lead.company,
            role: lead.role,
            website: lead.website,
            linkedinUrl: lead.linkedinUrl,
            displayName,

            rawCsvRow: lead.rawCsvRow,
            originalCsvHeaders: lead.originalCsvHeaders,
            originalCsvCells: lead.originalCsvCells,
            originalCsvRowIndex: lead.originalCsvRowIndex,
            csvColumnMapping: lead.columnMapping,
          };
        })
        .filter((lead): lead is TargetDraft => Boolean(lead));

      const manualTargetDrafts: TargetDraft[] = hasFirstTarget
        ? [
            {
              source: "manual",
              name: firstTargetName.trim(),
              firstName: "",
              lastName: "",
              email: "",
              company: firstTargetCompany.trim(),
              role: "",
              website: "",
              linkedinUrl: "",
              displayName: firstTargetDisplayName,

              rawCsvRow: null,
              originalCsvHeaders: [],
              originalCsvCells: [],
              originalCsvRowIndex: null,
              csvColumnMapping: null,
            },
          ]
        : [];

      const targetDrafts: TargetDraft[] =
        csvTargetDrafts.length > 0 ? csvTargetDrafts : manualTargetDrafts;

      const firstTargetDraft = targetDrafts[0] || null;

      const campaignDestinationUrl = buildDestinationUrl({
        rawDestinationUrl,
        ownerUid,
        projectId: currentProjectId,
        campaignId,
        targetId: null,
        linkSlug: slug,
        sourcePlatform: platform,
        trackingType: "targeted_campaign",
      });

      const campaignTrackingQueryParams = {
        bnt_tracking_type: "targeted_campaign",
        bnt_owner_uid: ownerUid,
        bnt_workspace_id: workspaceId,
        bnt_business_id: workspaceId,
        bnt_project_id: currentProjectId,
        bnt_campaign_id: campaignId,
        bnt_link_slug: slug,
        bnt_link_id: slug,
        bnt_source: platform,
        utm_source: platform,
        utm_medium: "targeted_campaign",
        utm_campaign: campaignId,
        utm_content: slug,
      };

      const batches = [writeBatch(db)];
      let activeBatchWriteCount = 0;

      const queueSet = (
        ref: DocumentReference<DocumentData>,
        data: DocumentData
      ) => {
        if (activeBatchWriteCount >= 450) {
          batches.push(writeBatch(db));
          activeBatchWriteCount = 0;
        }

        batches[batches.length - 1].set(ref, data);
        activeBatchWriteCount += 1;
      };

      const baseCampaignFields = {
        id: campaignId,
        campaignId,
        projectId: currentProjectId,
        workspaceId,
        businessId: workspaceId,
        ownerUid,
        createdByUid: actorUid,
        updatedByUid: actorUid,
        createdByRole: role,
        accessScope,

        trackingEntityId: campaignId,
        entityId: campaignId,

        name: campaignName.trim(),

        campaignAudienceType: selectedAudienceType,
        campaignScope: "specific_people",
        campaignType: "targeted_people_campaign",
        campaignMode: "specific_people_link_intelligence",
        targetingMode: "specific_people_or_companies",

        notificationMode: "specific_person_activity",
        notificationRulesEnabled: true,
        targetedPeopleEnabled: true,
        projectPath: activeProjectPath,
        campaignPath,
        targetCollectionPath: campaignTargetsPath,
        targetsCollectionPath: campaignTargetsPath,
        leadsCollectionPath: campaignLeadsPath,
        projectLeadsCollectionPath: projectLeadsPath,
        notificationRulesPath: `${campaignPath}/NotificationRules/default`,
        mentionsPath,

        source: campaignSource.trim(),
        medium: campaignMedium.trim(),
        content: campaignContent.trim(),
        term: campaignTerm.trim(),
        targetedLeads: targetDrafts.length,
        targetsCount: targetDrafts.length,
        leadsCount: targetDrafts.length,
        leadCount: targetDrafts.length,
        importedLeadsCount: targetDrafts.length,
        uploadedLeadsCount: csvTargetDrafts.length,
        clickedLeads: 0,
        trackingMode: "link",
        startsWithClick: true,

        events: selectedEventsPayload,
        eventNames,
        coreEventNames: [],
        customEventNames: [],
        selectedEventsCount: 0,

        steps: [],
        linkName: linkName.trim(),
        linkSlug: slug,
        linkUrl: trackingUrl,

        rawDestinationUrl,
        baseDestinationUrl: rawDestinationUrl,
        cleanDestinationUrl: rawDestinationUrl,
        campaignDestinationUrl,
        destinationUrl: campaignDestinationUrl,
        trackingQueryParams: campaignTrackingQueryParams,

        sourcePlatform: platform,
        sourceSlug: slugify(campaignSource),
        placement,

        hasInitialTarget: targetDrafts.length > 0,
        firstTargetName: firstTargetDraft?.name || "",
        firstTargetEmail: firstTargetDraft?.email || "",
        firstTargetCompany: firstTargetDraft?.company || "",
        firstTargetDisplayName: firstTargetDraft?.displayName || "",
        csvImported: csvLeads.length > 0,
        csvFileName,
        csvImportedLeads: csvLeads.length,
        csvOriginalHeaders: csvLeads[0]?.originalCsvHeaders || [],
        csvColumnMapping: csvLeads[0]?.columnMapping || null,
        csvPreserveOriginalColumns: true,
        csvExportMode: "append_bantico_columns_only",

        clicks: 0,
        uniqueClicks: 0,
        visitorsCount: 0,
        signupsCount: 0,
        sessionsCount: 0,
        eventsCount: 0,
        buyersCount: 0,
        revenue: 0,

        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      queueSet(campaignRef, baseCampaignFields);

      queueSet(campaignResolverRef, {
        id: slug,
        slug,
        ownerUid,
        workspaceId,
        businessId: workspaceId,
        createdByUid: actorUid,
        updatedByUid: actorUid,
        projectId: currentProjectId,

        entityType: "campaign",
        trackingType: "targeted_campaign_base_link",
        campaignAudienceType: selectedAudienceType,

        campaignId,
        trackingEntityId: campaignId,
        entityId: campaignId,
        targetId: null,
        leadId: null,

        projectPath: activeProjectPath,
        campaignPath,
        targetPath: null,
        campaignLeadPath: null,
        projectLeadPath: null,
        resolverPath: `${activeProjectPath}/TrackingLinks/${slug}`,
        eventsPath: campaignEventsPath,
        sessionsPath: campaignSessionsPath,
        mentionsPath,

        campaignName: campaignName.trim(),
        targetName: "",
        targetCompany: "",
        targetDisplayName: "",

        linkName: linkName.trim(),
        linkSlug: slug,
        linkUrl: trackingUrl,

        rawDestinationUrl,
        baseDestinationUrl: rawDestinationUrl,
        cleanDestinationUrl: rawDestinationUrl,
        campaignDestinationUrl,
        destinationUrl: campaignDestinationUrl,
        trackingQueryParams: campaignTrackingQueryParams,

        source: campaignSource.trim(),
        sourcePlatform: platform,
        sourceSlug: slugify(campaignSource),
        medium: campaignMedium.trim(),
        content: campaignContent.trim(),
        term: campaignTerm.trim(),
        placement,

        notifyOnActivity: false,
        selectedEventNames: eventNames,

        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const targetingConfigRef = doc(
        db,
        "businesses",
        ownerUid,
        "Projects",
        currentProjectId,
        "Campaigns",
        campaignId,
        "TargetingConfig",
        "default"
      );

      const notificationRulesRef = doc(
        db,
        "businesses",
        ownerUid,
        "Projects",
        currentProjectId,
        "Campaigns",
        campaignId,
        "NotificationRules",
        "default"
      );

      queueSet(targetingConfigRef, {
        id: "default",
        projectId: currentProjectId,
        workspaceId,
        businessId: workspaceId,
        campaignId,
        ownerUid,
        createdByUid: actorUid,
        updatedByUid: actorUid,
        projectPath: activeProjectPath,
        campaignPath,
        campaignAudienceType: selectedAudienceType,
        targetingMode: "specific_people_or_companies",
        targetType: "people_or_companies",
        targetsCollection: "Targets",
        targetsPath: campaignTargetsPath,
        leadsCollection: "Leads",
        leadsPath: campaignLeadsPath,
        projectLeadsCollection: "Leads",
        projectLeadsPath,
        expectedTargets: targetDrafts.length,
        currentTargets: targetDrafts.length,
        expectedLeads: targetDrafts.length,
        currentLeads: targetDrafts.length,
        allowManualTargets: true,
        allowCompanyTargets: true,
        allowInvestorTargets: true,
        allowCsvImport: true,
        allowCsvExport: true,
        preserveOriginalCsvColumns: true,
        csvExportMode: "append_bantico_columns_only",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      queueSet(notificationRulesRef, {
        id: "default",
        projectId: currentProjectId,
        workspaceId,
        businessId: workspaceId,
        campaignId,
        ownerUid,
        createdByUid: actorUid,
        updatedByUid: actorUid,
        projectPath: activeProjectPath,
        campaignPath,
        enabled: true,
        ruleType: "specific_person_activity",
        notifyOnEveryNewLeadEvent: true,
        notifyOnFirstClick: true,
        notifyOnFirstVisit: true,
        notifyOnReturnVisit: true,
        notifyOnSelectedEvents: false,
        selectedEventNames: [],
        channels: { inApp: true, email: true, push: false, slack: true },
        titleTemplate: "{targetName} just visited {page}",
        bodyTemplate:
          "{targetName} from {campaignName} visited your website. Follow up now.",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      for (const targetDraft of targetDrafts) {
        const targetId = crypto.randomUUID();
        const leadId = targetId;

        const targetSlug = buildTargetSlug({
          campaignSlug: slug,
          targetName:
            targetDraft.name || targetDraft.email || targetDraft.displayName,
          targetCompany: targetDraft.company,
        });

        const targetLongTrackingUrl = `${appDomain}/tracking/${ownerUid}/${targetSlug}?workspaceId=${encodeURIComponent(
          workspaceId
        )}&projectId=${encodeURIComponent(currentProjectId)}`;

        const targetRef = doc(
          db,
          "businesses",
          ownerUid,
          "Projects",
          currentProjectId,
          "Campaigns",
          campaignId,
          "Targets",
          targetId
        );

        const campaignLeadRef = doc(
          db,
          "businesses",
          ownerUid,
          "Projects",
          currentProjectId,
          "Campaigns",
          campaignId,
          "Leads",
          leadId
        );

        const projectLeadRef = doc(
          db,
          "businesses",
          ownerUid,
          "Projects",
          currentProjectId,
          "Leads",
          leadId
        );

        const targetResolverRef = doc(
          db,
          "businesses",
          ownerUid,
          "Projects",
          currentProjectId,
          "TrackingLinks",
          targetSlug
        );

        const targetType =
          targetDraft.name && targetDraft.company
            ? "person_at_company"
            : targetDraft.name || targetDraft.email
              ? "person"
              : "company";

        const targetPath = `${campaignTargetsPath}/${targetId}`;
        const campaignLeadPath = `${campaignLeadsPath}/${leadId}`;
        const projectLeadPath = `${projectLeadsPath}/${leadId}`;
        const targetResolverPath = `${activeProjectPath}/TrackingLinks/${targetSlug}`;

        const targetDestinationUrl = buildDestinationUrl({
          rawDestinationUrl,
          ownerUid,
          projectId: currentProjectId,
          campaignId,
          targetId,
          linkSlug: targetSlug,
          sourcePlatform: platform,
          trackingType: "targeted_campaign",
        });

        const targetTrackingQueryParams = {
          bnt_tracking_type: "targeted_campaign",
          bnt_owner_uid: ownerUid,
          bnt_workspace_id: workspaceId,
          bnt_business_id: workspaceId,
          bnt_project_id: currentProjectId,
          bnt_campaign_id: campaignId,
          bnt_target_id: targetId,
          bnt_lead_id: leadId,
          bnt_link_slug: targetSlug,
          bnt_link_id: targetSlug,
          bnt_source: platform,
          utm_source: platform,
          utm_medium: "targeted_campaign",
          utm_campaign: campaignId,
          utm_content: targetSlug,
        };

        const shortLink = await createShortLinkForTarget({
          user,
          payload: {
            ownerUid,
            ownerId: ownerUid,
            workspaceId,
            businessId: workspaceId,
            projectId: currentProjectId,
            campaignId,
            leadId,
            targetId,
            targetUrl: rawDestinationUrl,
            destinationUrl: rawDestinationUrl,
            rawDestinationUrl,
            longTrackingUrl: targetLongTrackingUrl,
            targetPath,
            campaignPath,
            projectPath: activeProjectPath,
            linkSlug: targetSlug,
            trackingLinkId: targetSlug,
            sourcePlatform: platform,
            campaignName: campaignName.trim(),
            targetName: targetDraft.name,
            targetEmail: targetDraft.email,
            targetCompany: targetDraft.company,
            targetDisplayName: targetDraft.displayName,
          },
        });

        const targetLinkUrl = shortLink.shortUrl;

        const sharedLeadPayload = {
          id: leadId,
          leadId,
          targetId,
          projectId: currentProjectId,
          workspaceId,
          businessId: workspaceId,
          campaignId,
          ownerUid,
          createdByUid: actorUid,
          updatedByUid: actorUid,

          name: targetDraft.name,
          firstName: targetDraft.firstName,
          lastName: targetDraft.lastName,
          email: targetDraft.email,
          targetEmail: targetDraft.email,
          company: targetDraft.company,
          displayName: targetDraft.displayName,
          role: targetDraft.role,
          targetRole: targetDraft.role,
          title: targetDraft.role,
          website: targetDraft.website,
          linkedinUrl: targetDraft.linkedinUrl,

          targetType,
          leadType: targetType,
          status: "not_clicked",
          journeyStatus: "No click",
          lifecycleStage: "created",

          importedFromCsv: targetDraft.source === "csv",
          importSource: targetDraft.source,
          rawCsvRow: targetDraft.rawCsvRow,
          originalCsvRow: targetDraft.rawCsvRow,
          originalCsvHeaders: targetDraft.originalCsvHeaders,
          originalCsvCells: targetDraft.originalCsvCells,
          originalCsvRowIndex: targetDraft.originalCsvRowIndex,
          csvColumnMapping: targetDraft.csvColumnMapping,
          preserveOriginalCsvColumns: true,

          bantico_link: targetLinkUrl,
          bantico_short_link: targetLinkUrl,
          bantico_short_id: shortLink.shortId,
          bantico_long_link: targetLongTrackingUrl,
          bantico_status: "not_clicked",
          bantico_last_seen: "",

          shortId: shortLink.shortId,
          shortLinkId: shortLink.shortId,
          shortUrl: targetLinkUrl,
          shortLinkUrl: targetLinkUrl,
          longTrackingUrl: targetLongTrackingUrl,
          legacyTrackingUrl: targetLongTrackingUrl,

          linkName: `${linkName.trim()} · ${targetDraft.displayName}`,
          linkSlug: targetSlug,
          linkUrl: targetLinkUrl,
          targetLinkUrl,
          targetLongTrackingUrl,

          rawDestinationUrl,
          baseDestinationUrl: rawDestinationUrl,
          cleanDestinationUrl: rawDestinationUrl,
          campaignDestinationUrl,
          targetDestinationUrl,
          destinationUrl: rawDestinationUrl,
          targetUrl: rawDestinationUrl,
          trackingQueryParams: targetTrackingQueryParams,

          campaignName: campaignName.trim(),
          campaignLinkName: linkName.trim(),
          campaignLinkSlug: slug,
          campaignLinkUrl: trackingUrl,

          source: campaignSource.trim(),
          sourcePlatform: platform,
          sourceSlug: slugify(campaignSource),
          medium: campaignMedium.trim(),
          content: campaignContent.trim(),
          term: campaignTerm.trim(),
          placement,

          trackingType: "targeted_campaign",
          startsWithClick: true,
          notifyOnActivity: true,
          projectPath: activeProjectPath,
          campaignPath,
          targetPath,
          campaignLeadPath,
          leadPath: campaignLeadPath,
          projectLeadPath,
          resolverPath: targetResolverPath,
          eventsPath: `${targetPath}/events`,
          sessionsPath: `${targetPath}/sessions`,
          leadEventsPath: `${campaignLeadPath}/events`,
          leadSessionsPath: `${campaignLeadPath}/sessions`,
          projectLeadEventsPath: `${projectLeadPath}/events`,
          projectLeadSessionsPath: `${projectLeadPath}/sessions`,
          notificationsPath: mentionsPath,
          mentionsPath,
          notificationRulesPath: `${campaignPath}/NotificationRules/default`,

          campaignIds: [campaignId],
          campaigns: {
            [campaignId]: {
              campaignId,
              campaignName: campaignName.trim(),
              campaignPath,
              targetPath,
              campaignLeadPath,
              linkSlug: targetSlug,
              shortId: shortLink.shortId,
              shortUrl: targetLinkUrl,
              sourcePlatform: platform,
              createdAt: serverTimestamp(),
            },
          },

          clicks: 0,
          uniqueClicks: 0,
          visitorsCount: 0,
          sessionsCount: 0,
          eventsCount: 0,
          pageviewCount: 0,
          signupsCount: 0,
          buyersCount: 0,
          revenue: 0,

          firstClickedAt: null,
          lastClickedAt: null,
          lastActivityAt: null,
          lastVisitedAt: null,

          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        queueSet(targetRef, {
          ...sharedLeadPayload,
          recordType: "campaign_target",
          canonicalLeadPath: campaignLeadPath,
          projectLeadPath,
        });

        queueSet(campaignLeadRef, {
          ...sharedLeadPayload,
          recordType: "campaign_lead",
          canonicalTargetPath: targetPath,
          projectLeadPath,
        });

        queueSet(projectLeadRef, {
          ...sharedLeadPayload,
          recordType: "project_lead",
          canonicalTargetPath: targetPath,
          campaignLeadPath,
        });

        queueSet(targetResolverRef, {
          id: targetSlug,
          slug: targetSlug,
          ownerUid,
          workspaceId,
          businessId: workspaceId,
          createdByUid: actorUid,
          updatedByUid: actorUid,
          projectId: currentProjectId,

          entityType: "target",
          trackingType: "targeted_campaign",
          campaignAudienceType: selectedAudienceType,

          campaignId,
          targetId,
          leadId,

          projectPath: activeProjectPath,
          campaignPath,
          targetPath,
          campaignLeadPath,
          leadPath: campaignLeadPath,
          projectLeadPath,
          resolverPath: targetResolverPath,
          eventsPath: `${targetPath}/events`,
          sessionsPath: `${targetPath}/sessions`,
          leadEventsPath: `${campaignLeadPath}/events`,
          leadSessionsPath: `${campaignLeadPath}/sessions`,
          projectLeadEventsPath: `${projectLeadPath}/events`,
          projectLeadSessionsPath: `${projectLeadPath}/sessions`,
          mentionsPath,

          campaignName: campaignName.trim(),
          targetName: targetDraft.name,
          targetFirstName: targetDraft.firstName,
          targetLastName: targetDraft.lastName,
          targetEmail: targetDraft.email,
          targetCompany: targetDraft.company,
          targetDisplayName: targetDraft.displayName,
          targetRole: targetDraft.role,
          targetWebsite: targetDraft.website,
          targetLinkedinUrl: targetDraft.linkedinUrl,
          targetType,

          importedFromCsv: targetDraft.source === "csv",
          rawCsvRow: targetDraft.rawCsvRow,
          originalCsvHeaders: targetDraft.originalCsvHeaders,
          originalCsvCells: targetDraft.originalCsvCells,
          originalCsvRowIndex: targetDraft.originalCsvRowIndex,
          csvColumnMapping: targetDraft.csvColumnMapping,
          preserveOriginalCsvColumns: true,

          bantico_link: targetLinkUrl,
          bantico_short_link: targetLinkUrl,
          bantico_short_id: shortLink.shortId,
          bantico_long_link: targetLongTrackingUrl,

          shortId: shortLink.shortId,
          shortLinkId: shortLink.shortId,
          shortUrl: targetLinkUrl,
          shortLinkUrl: targetLinkUrl,
          longTrackingUrl: targetLongTrackingUrl,
          legacyTrackingUrl: targetLongTrackingUrl,

          linkName: `${linkName.trim()} · ${targetDraft.displayName}`,
          linkSlug: targetSlug,
          linkUrl: targetLinkUrl,
          targetLinkUrl,
          targetLongTrackingUrl,

          rawDestinationUrl,
          baseDestinationUrl: rawDestinationUrl,
          cleanDestinationUrl: rawDestinationUrl,
          campaignDestinationUrl,
          targetDestinationUrl,
          destinationUrl: rawDestinationUrl,
          targetUrl: rawDestinationUrl,
          trackingQueryParams: targetTrackingQueryParams,

          campaignLinkName: linkName.trim(),
          campaignLinkSlug: slug,
          campaignLinkUrl: trackingUrl,

          source: campaignSource.trim(),
          sourcePlatform: platform,
          sourceSlug: slugify(campaignSource),
          medium: campaignMedium.trim(),
          content: campaignContent.trim(),
          term: campaignTerm.trim(),
          placement,

          notifyOnActivity: true,
          selectedEventNames: [],
          notificationRulesPath: `${campaignPath}/NotificationRules/default`,

          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      await Promise.all(batches.map((batch) => batch.commit()));

      resetWizard();
      setDismissedForResetKey(resetKey);
      onCreated();
    } catch (error) {
      console.error("Failed to create campaign:", error);
      setWizardError(
        error instanceof Error ? error.message : "Failed to create campaign."
      );
    } finally {
      setSubmittingCampaign(false);
    }
  };


  const metadataConfig = {
    source: {
      title: "Source",
      description: "Select where this targeted outreach will be sent.",
      placeholder: "Search sources",
      options: [...SOURCE_OPTIONS],
    },
    medium: {
      title: "Medium",
      description: "Optional. Add how this lead list is being contacted.",
      placeholder: "Search mediums",
      options: [...MEDIUM_OPTIONS],
    },
    content: {
      title: "Content",
      description: "Optional. Add a label for the exact message or follow-up.",
      placeholder: "Search content labels",
      options: [...CONTENT_OPTIONS],
    },
    term: {
      title: "Term",
      description: "Optional. Add a theme, audience, or keyword.",
      placeholder: "Search terms",
      options: [...TERM_OPTIONS],
    },
  } as const;

  const currentMetadataConfig = activeMetadataField
    ? metadataConfig[activeMetadataField]
    : null;

  const filteredOptions = useMemo(() => {
    if (!activeMetadataField) return [];

    const options = currentMetadataConfig?.options ?? [];
    const q = metadataSearch.trim().toLowerCase();

    if (!q) return options;

    return options.filter((o) => o.toLowerCase().includes(q));
  }, [activeMetadataField, currentMetadataConfig, metadataSearch]);

  const currentMetadataValue = activeMetadataField
    ? getMetadataValue(activeMetadataField)
    : "";

  const normalizedOptions = (currentMetadataConfig?.options ?? []).map((i) =>
    i.toLowerCase()
  );

  const trimmedSearch = metadataSearch.trim();

  const showCustomValueRow =
    !!activeMetadataField &&
    trimmedSearch.length > 0 &&
    !normalizedOptions.includes(trimmedSearch.toLowerCase());

  useLayoutEffect(() => {
    if (!modalVisible) return;

    const frame = window.requestAnimationFrame(measureModalHeight);
    const body = bodyContentRef.current;
    const footer = footerRef.current;
    const observers: ResizeObserver[] = [];

    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(measureModalHeight);

      if (body) observer.observe(body);
      if (footer) observer.observe(footer);

      observers.push(observer);
    }

    return () => {
      window.cancelAnimationFrame(frame);
      observers.forEach((observer) => observer.disconnect());
    };
  }, [
    modalVisible,
    wizardStep,
    wizardDirection,
    activeMetadataField,
    metadataDirection,
    filteredOptions.length,
    wizardError,
    firstTargetDisplayName,
    showCustomValueRow,
    csvLeads.length,
    csvUploadError,
    websiteOptions.length,
    loadingWebsiteOptions,
    linkDestination,
    measureModalHeight,
  ]);

  useEffect(() => {
    if (!modalVisible) return;

    const timers = [0, 60, 140, 240, 360].map((delay) =>
      window.setTimeout(measureModalHeight, delay)
    );

    window.addEventListener("resize", measureModalHeight);

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      window.removeEventListener("resize", measureModalHeight);
    };
  }, [
    open,
    wizardStep,
    activeMetadataField,
    metadataSearch,
    wizardError,
    firstTargetDisplayName,
    filteredOptions.length,
    showCustomValueRow,
    csvLeads.length,
    csvUploadError,
    websiteOptions.length,
    loadingWebsiteOptions,
    linkDestination,
    measureModalHeight,
  ]);

  return (
    <AnimatePresence
      initial={false}
      onExitComplete={() => {
        setModalHeight("auto");
      }}
    >
      {modalVisible ? (
        <motion.div
          key="campaign-create-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: "linear" }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              requestClose();
            }
          }}
          className="fixed inset-0 z-[80] flex items-center justify-center overflow-visible bg-white/18 px-3 py-4 backdrop-blur-[3px] sm:px-4"
        >
          <motion.div
            data-open=""
            tabIndex={-1}
            role="dialog"
            data-slot="dialog-content"
            initial={{
              opacity: 0,
              y: -8,
              scale: 0.965,
              filter: "blur(4px)",
            }}
            animate={{
              opacity: 1,
              y: 0,
              scale: 1,
              filter: "blur(0px)",
              height: modalHeight,
            }}
            exit={{
              opacity: 0,
              y: -6,
              scale: 0.97,
              filter: "blur(4px)",
            }}
            transition={CARD_HEIGHT_TRANSITION}
            style={{
              transformOrigin: "center",
            }}
            className="fixed left-1/2 top-1/2 z-40 flex w-[calc(100vw-24px)] max-w-[430px] max-h-[calc(100vh-28px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-3xl bg-transparent outline-none overflow-visible shadow-[0px_1px_1px_rgba(0,0,0,0.04),0px_8px_24px_rgba(0,0,0,0.04)] sm:w-full"
          >
            <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-3xl bg-white">
              <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                <div
                  ref={bodyContentRef}
                  className="flex flex-col items-center gap-2.5 px-5 pt-6 pb-5 text-center sm:px-7 sm:pt-7 sm:pb-6"
                >
                  <AnimatePresence
                    mode="wait"
                    custom={wizardDirection}
                    initial={false}
                    onExitComplete={measureModalHeight}
                  >
                    {wizardStep === "intro" && (
                      <motion.div
                        key="intro-header"
                        custom={wizardDirection}
                        variants={CONTENT_VARIANTS}
                        initial="enter"
                        animate="center"
                        exit="exit"
                        transition={CONTENT_TRANSITION}
                        className="flex flex-col items-center gap-2.5"
                      >
                        <div
                          className="h-10 w-12 rounded-full border flex items-center justify-center mx-auto"
                          style={{
                            borderColor: BANTICO_BRAND_SOFT,
                            color: BANTICO_BRAND,
                          }}
                        >
                          <AlignHorizontalJustifyStart />
                        </div>

                        <h2 className="text-xl text-center text-[#181924] leading-tight font-medium text-balance">
                          {hasCampaigns
                            ? "Create a targeted campaign"
                            : "Create your first targeted campaign"}
                        </h2>

                        <p className="text-[#666666] max-w-xs text-center font-light">
                          Upload or add known leads, generate one tracked link
                          per person, and get notified when that specific lead
                          visits your site.
                        </p>
                      </motion.div>
                    )}

                    {wizardStep === "name" && (
                      <motion.div
                        key="name-header"
                        custom={wizardDirection}
                        variants={CONTENT_VARIANTS}
                        initial="enter"
                        animate="center"
                        exit="exit"
                        transition={CONTENT_TRANSITION}
                        className="flex w-full flex-col items-center gap-2.5"
                      >
                        <WizardPill>Targeted campaign</WizardPill>

                        <h2 className="text-xl mt-1 text-center text-zinc-950 leading-tight font-normal text-balance">
                          Name your campaign
                        </h2>

                        <p className="text-zinc-600 max-w-xs text-center text-balance">
                          Give this cold outreach campaign a clear name.
                        </p>

                        <div className="w-full pt-1">
                          <ModalInput
                            value={campaignName}
                            onChange={(e) => setCampaignName(e.target.value)}
                            placeholder="e.g. Apollo founder outreach"
                            autoFocus
                          />
                        </div>
                      </motion.div>
                    )}

                    {wizardStep === "details" && (
                      <motion.div
                        key="details-header"
                        custom={wizardDirection}
                        variants={CONTENT_VARIANTS}
                        initial="enter"
                        animate="center"
                        exit="exit"
                        transition={CONTENT_TRANSITION}
                        className="flex w-full flex-col items-center gap-2.5"
                      >
                        <AnimatePresence
                          mode="wait"
                          custom={metadataDirection}
                          initial={false}
                          onExitComplete={measureModalHeight}
                        >
                          {!activeMetadataField ? (
                            <motion.div
                              key="metadata-menu"
                              custom={metadataDirection}
                              variants={CONTENT_VARIANTS}
                              initial="enter"
                              animate="center"
                              exit="exit"
                              transition={CONTENT_TRANSITION}
                              className="flex w-full flex-col items-center gap-2.5"
                            >
                              <WizardPill>Targeted campaign</WizardPill>

                              <h2 className="text-xl text-center text-zinc-950 leading-tight font-medium text-balance">
                                Campaign setup
                              </h2>

                              <p className="text-zinc-600 max-w-xs text-center text-balance">
                                Source is required. Import a CSV or add one lead
                                manually.
                              </p>

                              <div className="w-full pt-1">
                                <div className="mb-3">
                                  <FieldLabel>Source</FieldLabel>

                                  <input
                                    ref={csvInputRef}
                                    type="file"
                                    accept=".csv,text/csv"
                                    onChange={handleCsvUpload}
                                    className="hidden"
                                  />

                                  <div className="flex flex-col rounded-lg bg-zinc-100 p-1 gap-1">
                                    <div className="flex flex-col bg-white rounded-[8px] overflow-hidden">
                                      <MetadataRow
                                        field="source"
                                        label="Source"
                                        value={campaignSource}
                                        onClick={() =>
                                          openMetadataField("source")
                                        }
                                      />
                                    </div>
                                  </div>

                                  {csvLeads.length > 0 ? (
                                    <div className="mt-[10px] flex items-center gap-2 rounded-[10px] bg-emerald-50 px-2.5 py-2">
                                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#028138] text-white">
                                        <FileSpreadsheet className="h-4 w-4" />
                                      </div>

                                      <div className="min-w-0 flex-1 text-left">
                                        <div className="truncate text-[13px] font-medium text-emerald-950">
                                          {csvLeads.length} leads imported
                                        </div>
                                        <div className="truncate text-[11px] text-emerald-700">
                                          {csvFileName}
                                        </div>
                                      </div>

                                      <button
                                        type="button"
                                        onClick={clearCsvUpload}
                                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white text-emerald-700 transition hover:bg-emerald-100"
                                      >
                                        <X className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        csvInputRef.current?.click()
                                      }
                                      className="mt-[10px] flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-[#028138] px-3 text-[13px] font-medium text-white transition hover:bg-emerald-600 active:scale-[0.99]"
                                    >
                                      <Upload className="h-4 w-4" />
                                      Upload CSV lead list
                                    </button>
                                  )}

                                  {csvUploadError ? (
                                    <div className="mt-2 text-left text-[12px] leading-[16px] text-red-500">
                                      {csvUploadError}
                                    </div>
                                  ) : null}
                                </div>

                                <div className="mb-3">
                                  <FieldLabel>First lead optional</FieldLabel>

                                  <div className="flex flex-col rounded-lg bg-zinc-100 p-1 gap-1">
                                    <div className="overflow-hidden rounded-[8px] bg-white">
                                      <FlatTargetInput
                                        value={firstTargetName}
                                        onChange={(e) =>
                                          setFirstTargetName(e.target.value)
                                        }
                                        placeholder="Name, e.g. Jasmine Miller"
                                      />

                                      <FlatTargetInput
                                        value={firstTargetCompany}
                                        onChange={(e) =>
                                          setFirstTargetCompany(e.target.value)
                                        }
                                        placeholder="Company, e.g. Example Capital"
                                      />

                                      <div className="px-3.5 py-2.5 text-left text-[12px] leading-[16px] text-zinc-400">
                                        Bantico will create a separate tracked
                                        link for this lead. If you import a CSV,
                                        Bantico will create one link per CSV
                                        lead.
                                      </div>
                                    </div>
                                  </div>

                                  {firstTargetDisplayName ? (
                                    <button
                                      type="button"
                                      className="mt-2 flex h-9 w-full items-center justify-between rounded-[10px] border border-zinc-200 bg-white px-3 text-left text-[12px] text-zinc-500 transition-colors hover:bg-zinc-50"
                                    >
                                      <span className="truncate">
                                        First lead:{" "}
                                        <span className="font-medium text-zinc-700">
                                          {firstTargetDisplayName}
                                        </span>
                                      </span>
                                      <CheckIcon />
                                    </button>
                                  ) : null}
                                </div>
                              </div>
                            </motion.div>
                          ) : (
                            <motion.div
                              key={`metadata-picker-${activeMetadataField}`}
                              custom={metadataDirection}
                              variants={CONTENT_VARIANTS}
                              initial="enter"
                              animate="center"
                              exit="exit"
                              transition={CONTENT_TRANSITION}
                              className="flex w-full flex-col items-center gap-2.5"
                            >
                              <WizardPill>Add metadata</WizardPill>

                              <h2 className="text-xl text-center text-zinc-950 leading-tight font-medium text-balance">
                                {currentMetadataConfig?.title}
                              </h2>

                              <p className="text-zinc-600 max-w-xs text-center text-balance">
                                {currentMetadataConfig?.description}
                              </p>

                              <div className="w-full pt-1">
                                <div className="relative">
                                  <div className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2">
                                    <SearchIcon />
                                  </div>

                                  <input
                                    value={metadataSearch}
                                    onChange={(e) =>
                                      setMetadataSearch(e.target.value)
                                    }
                                    placeholder={
                                      currentMetadataConfig?.placeholder
                                    }
                                    autoFocus
                                    className="h-10 w-full rounded-[16px] border border-zinc-200 bg-white pl-10 pr-3.5 text-[14px] text-zinc-900 outline-none transition focus:border-[#4F3BF4] focus:ring-1 focus:ring-[#4F3BF4]"
                                  />
                                </div>

                                <div className="mt-3 flex flex-col rounded-lg bg-zinc-100 p-1 gap-1">
                                  <div className="max-h-[280px] overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                                    <div className="flex flex-col bg-white rounded-[8px] overflow-hidden">
                                      {showCustomValueRow ? (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            if (!activeMetadataField) return;

                                            setMetadataValue(
                                              activeMetadataField,
                                              trimmedSearch
                                            );
                                            closeMetadataField();
                                          }}
                                          className="flex items-center gap-2 w-full px-3 h-11 bg-white hover:bg-zinc-50 transition-colors text-left border-b border-zinc-100"
                                        >
                                          <span className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full">
                                            <MetadataPickerIcon
                                              field={activeMetadataField}
                                              value={trimmedSearch}
                                            />
                                          </span>

                                          <span className="flex-1 font-medium text-sm text-zinc-900 truncate">
                                            {trimmedSearch}
                                          </span>
                                          <PlusIcon />
                                        </button>
                                      ) : null}

                                      {filteredOptions.map((option, index) => {
                                        const isSelected =
                                          currentMetadataValue
                                            .trim()
                                            .toLowerCase() ===
                                          option.trim().toLowerCase();

                                        const isLast =
                                          index ===
                                            filteredOptions.length - 1 &&
                                          !showCustomValueRow;

                                        return (
                                          <button
                                            key={option}
                                            type="button"
                                            onClick={() => {
                                              if (!activeMetadataField) return;

                                              setMetadataValue(
                                                activeMetadataField,
                                                option
                                              );
                                              closeMetadataField();
                                            }}
                                            className={`flex items-center gap-2 w-full px-3 h-11 bg-white hover:bg-zinc-50 transition-colors text-left ${
                                              isLast
                                                ? ""
                                                : "border-b border-zinc-100"
                                            }`}
                                          >
                                            <span className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full">
                                              <MetadataPickerIcon
                                                field={activeMetadataField}
                                                value={option}
                                              />
                                            </span>

                                            <span className="flex-1 font-medium text-sm text-zinc-900 truncate">
                                              {option}
                                            </span>
                                            {isSelected ? (
                                              <CheckIcon />
                                            ) : (
                                              <PlusIcon />
                                            )}
                                          </button>
                                        );
                                      })}

                                      {!showCustomValueRow &&
                                      filteredOptions.length === 0 ? (
                                        <div className="flex items-center justify-center px-3 py-6 text-sm text-zinc-400">
                                          No results
                                        </div>
                                      ) : null}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </motion.div>
                    )}

                    {wizardStep === "link" && (
                      <motion.div
                        key="link-header"
                        custom={wizardDirection}
                        variants={CONTENT_VARIANTS}
                        initial="enter"
                        animate="center"
                        exit="exit"
                        transition={CONTENT_TRANSITION}
                        className="flex w-full flex-col items-center gap-2.5"
                      >
                        <WizardPill>Create link</WizardPill>

                        <h2 className="text-xl mt-1 text-center text-zinc-950 leading-tight font-normal text-balance">
                          Create tracking link
                        </h2>

                        <p className="text-zinc-600 max-w-xs text-center text-balance">
                          Choose where the lead should land. Bantico will
                          generate tracked links for this targeted campaign.
                        </p>

                        <div className="w-full pt-1">
                          <div className="w-full">
                            <FieldLabel>Link name</FieldLabel>

                            <ModalInput
                              value={linkName}
                              onChange={(e) => setLinkName(e.target.value)}
                              placeholder="e.g. Pricing page outreach link"
                              autoFocus
                            />
                          </div>

                          <div className="mt-3 w-full">
                            <FieldLabel>Destination URL</FieldLabel>

                            <WebsiteDropdown
                              value={linkDestination}
                              options={websiteOptions}
                              loading={loadingWebsiteOptions}
                              onSelect={(option) => {
                                setLinkDestination(option.url);
                              }}
                            />
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              <div
                ref={footerRef}
                className="w-full shrink-0 flex flex-col gap-4 px-5 py-5 items-center border-t border-zinc-100 bg-white sm:px-7"
              >
                {wizardError ? (
                  <div className="w-full flex items-start gap-2 rounded-[16px] border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-700">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <div>{wizardError}</div>
                  </div>
                ) : null}

                <div className="w-full">
                  {wizardStep === "details" && activeMetadataField ? (
                    <div className="w-full">
                      <SecondaryButton onClick={closeMetadataField}>
                        Back
                      </SecondaryButton>
                    </div>
                  ) : (
                    <motion.div
                      layout
                      transition={LAYOUT_TRANSITION}
                      className="flex w-full items-center gap-3"
                    >
                      <AnimatePresence initial={false}>
                        {wizardStep !== "intro" ? (
                          <motion.div
                            key="back-button"
                            layout
                            initial={{ width: 0, opacity: 0 }}
                            animate={{ width: "50%", opacity: 1 }}
                            exit={{ width: 0, opacity: 0 }}
                            transition={{ duration: 0.12, ease: "linear" }}
                            className="overflow-hidden"
                          >
                            <SecondaryButton
                              onClick={() => {
                                if (wizardStep === "name") {
                                  goToStep("intro", -1);
                                  return;
                                }

                                if (wizardStep === "details") {
                                  goToStep("name", -1);
                                  return;
                                }

                                if (wizardStep === "link") {
                                  goToStep("details", -1);
                                  return;
                                }
                              }}
                            >
                              Back
                            </SecondaryButton>
                          </motion.div>
                        ) : null}
                      </AnimatePresence>

                      <motion.div
                        layout
                        transition={LAYOUT_TRANSITION}
                        className="flex-1"
                      >
                        <PrimaryButton
                          step={wizardStep}
                          submitting={submittingCampaign}
                          onClick={() => {
                            void handlePrimaryAction();
                          }}
                          disabled={
                            wizardStep === "name"
                              ? !canContinueFromName
                              : wizardStep === "details"
                                ? !canContinueFromDetails
                                : wizardStep === "link"
                                  ? !canCreateCampaign
                                  : false
                          }
                        />
                      </motion.div>
                    </motion.div>
                  )}
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}