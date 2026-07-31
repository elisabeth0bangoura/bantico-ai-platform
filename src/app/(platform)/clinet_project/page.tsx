"use client";

import React, {
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { LucideIcon } from "lucide-react";
import {
  BadgeCheck,
  BriefcaseBusiness,
  Check,
  ChevronsUpDown,
  Clock3,
  Eye,
  ListFilter,
  Plus,
  Search,
  Sparkles,
  UsersRound,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import {
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type DocumentData,
  type Unsubscribe,
} from "firebase/firestore";

import { db } from "@/lib/firebaseClient";
import { useBanticoScope } from "@/app/(platform)/BanticoScopeProvider";
import CreateCampaignModal, {
  type ClientOption,
  type CreateProjectPayload,
  type ProjectStatus,
} from "./CreateCampaignModal";

type ProjectFilter = "all" | "active" | "waiting" | "completed" | "paused";
type SortMode = "recent" | "value";
type SourceFilter = "all" | "stripe" | "manual" | "referral" | "website";

type ProjectSource = "Stripe" | "Manual" | "Referral" | "Website";
type ProjectInterval = "one_time" | "month" | "week";

type ProjectRow = {
  id: string;
  project: string;
  description: string;
  status: ProjectStatus;
  clients: number;
  payment: string;
  work: string;
  source: ProjectSource;
  sourceDomain: string;
  logoDomain: string;
  companyDomain: string;
  companyLogoDomain: string;
  website: string;
  countryCode: string;
  countryName: string;
  updated: string;
  sortHours: number;
  value: number;
  clientId?: string;
  clientName?: string;
  companyName?: string;
};

type FilterOption<T extends string> = {
  value: T;
  label: string;
  icon?: LucideIcon;
};

type StyleVars = React.CSSProperties & Record<string, string>;

const SOURCE_FILTER_OPTIONS: FilterOption<SourceFilter>[] = [
  { value: "all", label: "All sources" },
  { value: "stripe", label: "Stripe" },
  { value: "manual", label: "Manual" },
  { value: "referral", label: "Referral" },
  { value: "website", label: "Website" },
];

const PROJECT_STATUS_OPTIONS: Array<{
  value: ProjectStatus;
  label: string;
}> = [
  { value: "active", label: "In progress" },
  { value: "waiting", label: "Waiting payment" },
  { value: "completed", label: "Completed" },
  { value: "paused", label: "Paused" },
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

  return cleanString(value);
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

  return cleanString(value);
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

function parsePaymentValue(value: unknown): number {
  const raw = String(value || "");
  const numeric = Number(raw.replace(/[^0-9.]/g, ""));
  return Number.isFinite(numeric) ? numeric : 0;
}

function stripOneTimeSuffix(value: unknown): string {
  return asText(value)
    .replace(/\s*\/\s*project\s*$/i, "")
    .replace(/\s*\/\s*one[-_\s]?time\s*$/i, "")
    .replace(/\s+per\s+project\s*$/i, "")
    .trim();
}

function isEmptyMoneyLabel(value: unknown): boolean {
  const text = asText(value);

  if (!text) return true;

  const compact = text.replace(/\s+/g, "").toLowerCase();
  const normalized = compact.replace(/,/g, "");

  if (
    normalized === "—" ||
    normalized === "-" ||
    normalized === "n/a" ||
    normalized === "none" ||
    normalized === "null" ||
    normalized === "undefined" ||
    normalized === "/project" ||
    normalized === "/month" ||
    normalized === "/mo" ||
    normalized === "/week" ||
    normalized === "/wk" ||
    normalized === "0" ||
    normalized === "$0" ||
    normalized === "€0" ||
    normalized === "£0" ||
    normalized === "0/project" ||
    normalized === "$0/project" ||
    normalized === "€0/project" ||
    normalized === "£0/project" ||
    normalized === "0/mo" ||
    normalized === "$0/mo" ||
    normalized === "€0/mo" ||
    normalized === "£0/mo" ||
    normalized === "0/month" ||
    normalized === "$0/month" ||
    normalized === "€0/month" ||
    normalized === "£0/month"
  ) {
    return true;
  }

  const hasMoneyShape =
    /[$€£]/.test(text) ||
    /\/(project|month|mo|week|wk)\b/i.test(text) ||
    /\b(usd|eur|gbp)\b/i.test(text);

  if (hasMoneyShape && parsePaymentValue(text) <= 0) return true;

  return false;
}

function pickMoneyText(...values: unknown[]): string {
  for (const value of values) {
    const text = asText(value);

    if (!isEmptyMoneyLabel(text)) {
      return text;
    }
  }

  return "";
}

function normalizeMoneyLabelForProjectPage(
  value: unknown,
  interval: ProjectInterval = "one_time",
): string {
  const text = asText(value);

  if (isEmptyMoneyLabel(text)) return "—";

  if (interval === "one_time") {
    const stripped = stripOneTimeSuffix(text);
    return isEmptyMoneyLabel(stripped) ? "—" : stripped;
  }

  return text;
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

function timeAgoFromMs(timestampMs: number): string {
  if (!timestampMs) return "now";

  const diffMs = Math.max(0, Date.now() - timestampMs);
  const minutes = Math.floor(diffMs / 60_000);
  const hours = Math.floor(diffMs / (60 * 60 * 1000));
  const days = Math.floor(diffMs / (24 * 60 * 60 * 1000));

  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (hours < 24) return `${hours}h`;
  if (days < 7) return `${days}d`;

  return `${Math.floor(days / 7)}w`;
}

function sortHoursFromMs(timestampMs: number): number {
  if (!timestampMs) return 0;
  return Math.max(0, (Date.now() - timestampMs) / (60 * 60 * 1000));
}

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

function makeLocalId(prefix = "project") {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `${prefix}_${crypto.randomUUID()}`;
  }

  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function sourceToFilterValue(source: ProjectSource): SourceFilter {
  switch (source) {
    case "Stripe":
      return "stripe";
    case "Manual":
      return "manual";
    case "Referral":
      return "referral";
    case "Website":
      return "website";
    default:
      return "all";
  }
}

function brandfetchIcon(domain: string) {
  return `https://cdn.brandfetch.io/domain/${domain}/w/400/h/400/icon?c=1idHhyM4UatCQKFblcg`;
}

function googleFaviconIcon(domain: string) {
  return `https://www.google.com/s2/favicons?domain=${domain}&sz=128`;
}

function normalizeSourceLabel(
  source?: string,
  sourcePlatform?: string,
  sourceSlug?: string,
): string {
  const raw = source || sourcePlatform || sourceSlug || "";
  const lower = raw.toLowerCase();

  if (!raw) return "Direct";
  if (lower === "manual") return "Direct";
  if (lower === "direct") return "Direct";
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
  if (lower === "stripe") return "Stripe";
  if (lower === "referral") return "Referral";
  if (lower === "website") return "Website";

  return raw;
}

function getSourceLogoDomain(source?: string): string {
  const lower = String(source || "").trim().toLowerCase();

  if (!lower || lower === "manual" || lower === "direct") return "";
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
  if (lower.includes("stripe")) return "stripe.com";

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

function cleanDomain(value: unknown): string {
  const raw = asText(value);

  if (!raw) return "";

  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0]
    .split("?")[0]
    .split("#")[0]
    .trim();

  if (!clean) return "";
  if (clean === "localhost") return "";
  if (!clean.includes(".")) return "";
  if (clean.includes(" ")) return "";

  return clean;
}

function extractCompanyNameForLogo(companyName = ""): string {
  let clean = companyName.trim();

  clean = clean
    .replace(/\s+i['’]?m\b.*$/i, "")
    .replace(/\s+i\s+am\b.*$/i, "")
    .replace(/\s+im\b.*$/i, "")
    .replace(/\s+as\s+.*$/i, "")
    .replace(/\s+for\s+them\b.*$/i, "")
    .replace(/\s+doing\s+.*$/i, "")
    .replace(/\s+from\s+.*$/i, "")
    .trim();

  clean = clean
    .replace(
      /\s+(inc|llc|ltd|gmbh|co|corp|corporation|company|group|agency|ug|limited)\.?\s*$/i,
      "",
    )
    .trim();

  return clean;
}

function cleanCompanyNameForDomain(companyName = ""): string {
  return extractCompanyNameForLogo(companyName).toLowerCase().trim();
}

function knownCompanyDomains(companyName = ""): string[] {
  const clean = cleanCompanyNameForDomain(companyName);
  const lower = clean.toLowerCase();

  if (!lower) return [];

  if (lower === "apple" || lower.startsWith("apple ")) return ["apple.com"];
  if (lower === "google" || lower.startsWith("google ")) return ["google.com"];
  if (lower === "microsoft" || lower.startsWith("microsoft ")) {
    return ["microsoft.com"];
  }
  if (lower === "amazon" || lower.startsWith("amazon ")) return ["amazon.com"];
  if (lower === "meta" || lower.startsWith("meta ")) return ["meta.com"];
  if (lower === "facebook" || lower.startsWith("facebook ")) {
    return ["facebook.com"];
  }
  if (lower === "openai" || lower.startsWith("openai ")) return ["openai.com"];
  if (lower === "notion" || lower.startsWith("notion ")) return ["notion.so"];
  if (lower === "stripe" || lower.startsWith("stripe ")) return ["stripe.com"];
  if (lower === "hubspot" || lower.startsWith("hubspot ")) {
    return ["hubspot.com"];
  }
  if (lower === "apollo" || lower.startsWith("apollo ")) return ["apollo.io"];
  if (lower === "clay" || lower.startsWith("clay ")) return ["clay.com"];
  if (lower === "lusha" || lower.startsWith("lusha ")) return ["lusha.com"];

  return [];
}

function guessCompanyDomains(companyName = ""): string[] {
  const known = knownCompanyDomains(companyName);
  const cleanName = cleanCompanyNameForDomain(companyName);
  const compactName = cleanName.replace(/[^a-z0-9]/g, "");

  const domains: string[] = [];

  const addDomain = (domain: string) => {
    const clean = cleanDomain(domain);

    if (clean && !domains.includes(clean)) {
      domains.push(clean);
    }
  };

  known.forEach(addDomain);

  if (!compactName) return domains;

  if (/\bai\b/i.test(cleanName)) {
    const withoutAi = cleanName.replace(/\bai\b/gi, "").trim();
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

function getNestedDomain(data: DocumentData, key: string): string {
  const nested = data[key];

  if (!nested || typeof nested !== "object") return "";

  const record = nested as Record<string, unknown>;

  return (
    cleanDomain(record.companyLogoDomain) ||
    cleanDomain(record.logoDomain) ||
    cleanDomain(record.companyDomain) ||
    cleanDomain(record.domain) ||
    cleanDomain(record.websiteDomain) ||
    cleanDomain(record.website) ||
    cleanDomain(record.url)
  );
}

function normalizeProjectInterval(value: unknown): ProjectInterval {
  const lower = String(value || "").trim().toLowerCase();

  if (
    lower === "month" ||
    lower === "monthly" ||
    lower === "mo" ||
    lower === "per_month" ||
    lower === "recurring_monthly"
  ) {
    return "month";
  }

  if (
    lower === "week" ||
    lower === "weekly" ||
    lower === "wk" ||
    lower === "per_week" ||
    lower === "recurring_weekly"
  ) {
    return "week";
  }

  return "one_time";
}

function intervalFromPricingPeriod(value: unknown): ProjectInterval {
  const lower = String(value || "").trim().toLowerCase();

  if (lower.includes("month") || lower === "mo") return "month";
  if (lower.includes("week") || lower === "wk") return "week";

  return "one_time";
}

function currencySymbol(currency: unknown): string {
  const upper = String(currency || "USD").trim().toUpperCase();

  if (upper === "EUR") return "€";
  if (upper === "GBP") return "£";
  if (upper === "USD") return "$";

  return `${upper} `;
}

function formatPaymentLabel(amount: string, interval: string, currency = "USD") {
  const cleanAmount = amount.trim();

  if (!cleanAmount) return "—";

  const numericAmount = Number(cleanAmount.replace(/[^0-9.]/g, ""));

  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    return "—";
  }

  const formatted = `${currencySymbol(currency)}${new Intl.NumberFormat(
    "en-US",
    {
      maximumFractionDigits: 0,
    },
  ).format(numericAmount)}`;

  if (interval === "month") return `${formatted}/mo`;
  if (interval === "week") return `${formatted}/wk`;

  return formatted;
}

function getRecommendedPricingOption(
  raw: DocumentData,
): Record<string, unknown> | null {
  const options = Array.isArray(raw.latestPricingOptions)
    ? raw.latestPricingOptions
    : [];

  if (!options.length) return null;

  const recommended = options.find((option) => {
    if (!option || typeof option !== "object") return false;
    return Boolean((option as Record<string, unknown>).recommended);
  });

  if (recommended && typeof recommended === "object") {
    return recommended as Record<string, unknown>;
  }

  const second = options[1];

  if (second && typeof second === "object") {
    return second as Record<string, unknown>;
  }

  const first = options[0];

  if (first && typeof first === "object") {
    return first as Record<string, unknown>;
  }

  return null;
}

function getClientPaymentInfo(client: ClientOption): {
  label: string;
  amountText: string;
  amountValue: number;
  amountCents: number | null;
  interval: ProjectInterval;
  currency: string;
} {
  const raw = client.raw || {};
  const recommendedOption = getRecommendedPricingOption(raw);

  const optionDisplayPrice = recommendedOption
    ? pickMoneyText(
        recommendedOption.displayPrice,
        recommendedOption.priceLabel,
        recommendedOption.paymentLabel,
      )
    : "";

  const optionCurrency = recommendedOption
    ? pickText(recommendedOption.currency)
    : "";

  const currency = pickText(
    raw.latestSuggestedCurrency,
    raw.currency,
    optionCurrency,
    "USD",
  );

  const interval =
    recommendedOption && recommendedOption.period
      ? intervalFromPricingPeriod(recommendedOption.period)
      : normalizeProjectInterval(
          raw.interval ||
            raw.billingInterval ||
            raw.priceInterval ||
            raw.paymentInterval ||
            raw.recurringInterval,
        );

  const label = pickMoneyText(
    optionDisplayPrice,
    raw.priceLabel,
    raw.paymentLabel,
    raw.payment,
    raw.suggestedPriceLabel,
    raw.suggestedPrice,
    raw.priceText,
    raw.amountLabel,
    raw.valueLabel,
    raw.projectPriceLabel,
    raw.servicePriceLabel,
    raw.rateLabel,
    raw.clientPriceLabel,
  );

  const amountCentsRaw = Number(
    raw.amountCents ??
      raw.priceCents ??
      raw.valueCents ??
      raw.suggestedPriceCents ??
      raw.servicePriceCents,
  );

  const hasAmountCents = Number.isFinite(amountCentsRaw) && amountCentsRaw > 0;

  const optionAmount = recommendedOption
    ? pickMoneyText(
        recommendedOption.amount,
        recommendedOption.rangeLow,
        recommendedOption.rangeHigh,
      )
    : "";

  const amountRaw = pickMoneyText(
    raw.latestRecommendedPrice,
    optionAmount,
    raw.amount,
    raw.price,
    raw.value,
    raw.suggestedAmount,
    raw.suggestedPriceAmount,
    raw.monthlyAmount,
    raw.projectAmount,
    raw.serviceAmount,
    raw.rate,
    raw.clientPrice,
  );

  const amountValue = hasAmountCents
    ? amountCentsRaw / 100
    : parsePaymentValue(amountRaw || label || optionDisplayPrice);

  const amountText =
    amountRaw ||
    (hasAmountCents ? String(amountCentsRaw / 100) : "") ||
    (amountValue > 0 ? String(amountValue) : "");

  const finalLabel =
    label ||
    optionDisplayPrice ||
    (amountText ? formatPaymentLabel(amountText, interval, currency) : "—");

  return {
    label: normalizeMoneyLabelForProjectPage(finalLabel, interval),
    amountText,
    amountValue,
    amountCents: hasAmountCents ? amountCentsRaw : null,
    interval,
    currency,
  };
}

function getClientLogoDomainsFromOption(client: ClientOption): string[] {
  const raw = client.raw || {};
  const domains: string[] = [];

  const addDomain = (value: unknown) => {
    const domain = cleanDomain(value);

    if (domain && !domains.includes(domain)) {
      domains.push(domain);
    }
  };

  addDomain(
    (client as unknown as { companyLogoDomain?: unknown }).companyLogoDomain,
  );
  addDomain(
    (client as unknown as { clientLogoDomain?: unknown }).clientLogoDomain,
  );
  addDomain((client as unknown as { companyDomain?: unknown }).companyDomain);
  addDomain((client as unknown as { logoDomain?: unknown }).logoDomain);
  addDomain((client as unknown as { websiteDomain?: unknown }).websiteDomain);
  addDomain((client as unknown as { website?: unknown }).website);
  addDomain((client as unknown as { domain?: unknown }).domain);

  addDomain(raw.companyLogoDomain);
  addDomain(raw.clientLogoDomain);
  addDomain(raw.brandLogoDomain);
  addDomain(raw.logoDomainForCompany);
  addDomain(raw.companyDomain);
  addDomain(raw.websiteDomain);
  addDomain(raw.website);
  addDomain(raw.companyWebsite);
  addDomain(raw.domain);
  addDomain(raw.url);
  addDomain(raw.companyUrl);
  addDomain(raw.homepage);

  addDomain(getNestedDomain(raw, "company"));
  addDomain(getNestedDomain(raw, "client"));
  addDomain(getNestedDomain(raw, "brand"));

  const companyName =
    client.companyName ||
    pickText(
      raw.companyName,
      raw.businessName,
      raw.organization,
      raw.company,
      raw.clientName,
      client.name,
    );

  guessCompanyDomains(companyName).forEach(addDomain);

  return domains;
}

function getProjectLogoDomains(row: ProjectRow): string[] {
  const domains: string[] = [];
  const sourceLogoDomain =
    cleanDomain(row.sourceDomain) || cleanDomain(getSourceLogoDomain(row.source));

  const addDomain = (
    value: unknown,
    options?: { allowSourceDomain?: boolean },
  ) => {
    const domain = cleanDomain(value);

    if (!domain) return;

    if (
      !options?.allowSourceDomain &&
      sourceLogoDomain &&
      domain === sourceLogoDomain
    ) {
      return;
    }

    if (!domains.includes(domain)) {
      domains.push(domain);
    }
  };

  guessCompanyDomains(row.companyName || "").forEach((domain) =>
    addDomain(domain, { allowSourceDomain: true }),
  );

  guessCompanyDomains(row.clientName || "").forEach((domain) =>
    addDomain(domain, { allowSourceDomain: true }),
  );

  addDomain(row.companyLogoDomain);
  addDomain(row.companyDomain);
  addDomain(row.website);
  addDomain(row.logoDomain);

  return domains;
}

function normalizeProjectStatus(value: unknown): ProjectStatus {
  const raw = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "_");

  if (
    raw === "completed" ||
    raw === "complete" ||
    raw === "done" ||
    raw === "paid" ||
    raw === "finished"
  ) {
    return "completed";
  }

  if (
    raw === "waiting" ||
    raw === "waiting_payment" ||
    raw === "waiting_for_payment" ||
    raw === "needs_deposit" ||
    raw === "deposit" ||
    raw === "unpaid"
  ) {
    return "waiting";
  }

  if (
    raw === "paused" ||
    raw === "pause" ||
    raw === "hold" ||
    raw === "on_hold"
  ) {
    return "paused";
  }

  return "active";
}

function projectStatusTextClass(status: ProjectStatus) {
  return status === "active"
    ? "text-[#2563eb]"
    : status === "waiting"
      ? "text-[#b45309]"
      : status === "completed"
        ? "text-[#2563eb]"
        : "text-[#6b7280]";
}

function workTextForStatus(status: ProjectStatus, fallback = "") {
  const normalizedFallback = fallback.trim().toLowerCase();

  if (
    normalizedFallback &&
    normalizedFallback !== "active" &&
    normalizedFallback !== "draft"
  ) {
    if (
      normalizedFallback === "in progress" ||
      normalizedFallback === "in_progress" ||
      normalizedFallback === "progress"
    ) {
      return "In progress";
    }

    if (
      normalizedFallback === "waiting" ||
      normalizedFallback === "waiting_payment" ||
      normalizedFallback === "waiting payment" ||
      normalizedFallback === "unpaid"
    ) {
      return "Waiting payment";
    }

    if (
      normalizedFallback === "complete" ||
      normalizedFallback === "completed" ||
      normalizedFallback === "done"
    ) {
      return "Completed";
    }

    if (normalizedFallback === "pause" || normalizedFallback === "paused") {
      return "Paused";
    }

    return fallback;
  }

  if (status === "waiting") return "Waiting payment";
  if (status === "completed") return "Completed";
  if (status === "paused") return "Paused";

  return "In progress";
}

function sourceFromText(value: unknown): ProjectSource {
  const lower = String(value || "").trim().toLowerCase();

  if (lower.includes("stripe")) return "Stripe";
  if (lower.includes("referral") || lower.includes("linkedin")) {
    return "Referral";
  }
  if (lower.includes("website") || lower.includes("google")) return "Website";

  return "Manual";
}

function sourceDomainFromSource(source: ProjectSource) {
  if (source === "Stripe") return "stripe.com";
  if (source === "Referral") return "linkedin.com";
  if (source === "Website") return "google.com";
  return "notion.so";
}

function mapClientOptionFromDoc(
  id: string,
  data: DocumentData,
): ClientOption | null {
  if (data.deleted === true || data.archived === true) return null;

  const clientId = pickText(data.clientId, data.id, id) || id;

  const name =
    pickText(
      data.clientName,
      data.customerName,
      data.contactName,
      data.name,
      data.client,
      data.leadName,
    ) || "Client";

  const companyName = pickText(
    data.companyName,
    data.company,
    data.organization,
    data.businessName,
    name,
  );

  const source = normalizeSourceLabel(
    pickText(data.source, data.sourcePlatform, data.sourceSlug) || "Manual",
  );

  const sourceDomain =
    pickText(data.sourceDomain) ||
    getSourceLogoDomain(source) ||
    sourceDomainFromSource(sourceFromText(source));

  return {
    id,
    clientId,
    name,
    companyName,
    source,
    sourceDomain,
    raw: data,
  };
}

function mapProjectRowFromDoc(
  id: string,
  data: DocumentData,
): ProjectRow | null {
  if (data.deleted === true || data.archived === true) return null;

  const project =
    pickText(
      data.projectName,
      data.name,
      data.title,
      data.workName,
      data.serviceName,
      data.activeWork,
    ) || "Untitled project";

  const description = pickText(data.description, data.summary, data.note);

  const status = normalizeProjectStatus(
    data.status || data.workStatus || data.state || data.paymentStatus,
  );

  const source = sourceFromText(
    data.source || data.sourcePlatform || data.createdFrom,
  );

  const sourceDomain =
    pickText(data.sourceDomain) ||
    getSourceLogoDomain(String(data.source || data.sourcePlatform || "")) ||
    sourceDomainFromSource(source);

  const clientName = pickText(data.clientName);
  const companyName = pickText(data.companyName, data.company);

  const logoDomain = pickText(
    data.companyLogoDomain,
    data.clientLogoDomain,
    data.companyDomain,
    data.logoDomain,
    data.websiteDomain,
    data.website,
    data.companyWebsite,
    data.domain,
  );

  const companyDomain = pickText(
    data.companyDomain,
    data.websiteDomain,
    data.website,
    data.companyWebsite,
    data.domain,
  );

  const companyLogoDomain = pickText(
    data.companyLogoDomain,
    data.clientLogoDomain,
    data.logoDomain,
  );

  const updatedMs =
    getTimestampMs(data.updatedAt) ||
    getTimestampMs(data.lastActivityAt) ||
    getTimestampMs(data.createdAt) ||
    Date.now();

  const clientIds = Array.isArray(data.clientIds) ? data.clientIds : [];

  const clients =
    Number(data.clientsCount ?? data.clients ?? clientIds.length ?? 0) ||
    (data.clientId ? 1 : 0);

  const interval = normalizeProjectInterval(data.interval);

  const amountCentsRaw = Number(
    data.amountCents ?? data.priceCents ?? data.valueCents,
  );

  const hasAmountCents = Number.isFinite(amountCentsRaw) && amountCentsRaw > 0;
  const amountFromCents = hasAmountCents ? String(amountCentsRaw / 100) : "";

  const rawPayment =
    pickMoneyText(data.payment, data.priceLabel, data.paymentLabel) ||
    formatPaymentLabel(
      pickMoneyText(data.amount, data.price, data.value, amountFromCents),
      interval,
      data.currency || data.latestSuggestedCurrency || "USD",
    );

  const payment = normalizeMoneyLabelForProjectPage(rawPayment, interval);

  const value =
    Number(data.value ?? data.amount ?? data.price) ||
    (hasAmountCents ? amountCentsRaw / 100 : 0) ||
    parsePaymentValue(payment);

  return {
    id,
    project,
    description,
    status,
    clients,
    payment,
    work: workTextForStatus(
      status,
      pickText(data.work, data.workLabel, data.activeWorkStatus, data.projectStage),
    ),
    source,
    sourceDomain,
    logoDomain,
    companyDomain,
    companyLogoDomain,
    website: pickText(data.website, data.companyWebsite, data.url, data.homepage),
    countryCode: pickText(data.countryCode, data.country) || "us",
    countryName: pickText(data.countryName, data.country) || "United States",
    updated: timeAgoFromMs(updatedMs),
    sortHours: sortHoursFromMs(updatedMs),
    value,
    clientId: pickText(data.clientId),
    clientName,
    companyName,
  };
}

function enrichProjectRowWithClient(row: ProjectRow, client?: ClientOption) {
  if (!client) return row;

  const clientPayment = getClientPaymentInfo(client);
  const clientLogoDomain = getClientLogoDomainsFromOption(client)[0] || "";

  const payment = isEmptyMoneyLabel(row.payment) ? clientPayment.label : row.payment;

  const value =
    row.value > 0
      ? row.value
      : clientPayment.amountValue || parsePaymentValue(payment);

  return {
    ...row,
    payment: normalizeMoneyLabelForProjectPage(payment, clientPayment.interval),
    value,
    companyName: row.companyName || client.companyName,
    clientName: row.clientName || client.name,
    logoDomain: clientLogoDomain || row.logoDomain,
    companyLogoDomain: clientLogoDomain || row.companyLogoDomain,
    companyDomain: clientLogoDomain || row.companyDomain,
    website: clientLogoDomain || row.website,
  };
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
  return doc(
    db,
    "businesses",
    businessId,
    "Projects",
    projectId,
    ...segments,
  );
}

function Pill({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={[
        "inline-flex min-h-[28px] items-center justify-center gap-1.5 rounded-full border border-[rgba(0,0,0,0.08)] bg-white px-3 py-1 text-[13px] font-medium text-[var(--fg-4)] shadow-[0px_1px_1px_rgba(0,0,0,0.04)]",
        className,
      ].join(" ")}
    >
      {children}
    </span>
  );
}

function PaymentPill({ value }: { value: string }) {
  return (
    <Pill className="px-3.5">
      <span>{isEmptyMoneyLabel(value) ? "—" : stripOneTimeSuffix(value)}</span>
    </Pill>
  );
}

function WorkStatusSelect({
  row,
  open,
  saving,
  onToggle,
  onSelect,
}: {
  row: ProjectRow;
  open: boolean;
  saving: boolean;
  onToggle: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onSelect: (status: ProjectStatus) => void;
}) {
  return (
    <div
      data-project-status-menu
      className="relative inline-flex justify-end"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <button
        type="button"
        disabled={saving}
        onClick={onToggle}
        className="inline-flex items-center justify-center gap-1.5 text-sm font-medium transition-colors hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-60 md:text-[13px]"
        aria-label={`Change project stage from ${row.work}`}
      >
        <span className={projectStatusTextClass(row.status)}>{row.work}</span>
        <ChevronsUpDown size={12} className="text-[var(--fg-2)]" />
      </button>

      {open ? (
        <div
          className="absolute right-0 top-7 z-[9999] w-[190px] overflow-hidden rounded-[14px] bg-white p-1.5 text-left shadow-[0_12px_40px_rgba(0,0,0,0.12),0_0_0_1px_rgba(0,0,0,0.06)]"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          {PROJECT_STATUS_OPTIONS.map((option) => {
            const active = option.value === row.status;

            return (
              <button
                key={option.value}
                type="button"
                disabled={saving}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  onSelect(option.value);
                }}
                className={[
                  "flex w-full items-center justify-between rounded-[10px] px-2.5 py-2 text-left text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                  active
                    ? "bg-[var(--bg-2)] text-[var(--fg-4)]"
                    : "text-[var(--fg-4)] hover:bg-[var(--bg-2)]",
                ].join(" ")}
              >
                <span className={projectStatusTextClass(option.value)}>
                  {option.label}
                </span>

                {active ? (
                  <Check size={14} className="text-[var(--fg-3)]" />
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function UpdatedValue({ value }: { value: string }) {
  return (
    <span className="text-sm font-medium text-[var(--fg-2)] md:text-[13px]">
      {value}
    </span>
  );
}

function TopCategoryButton({
  active,
  onClick,
  children,
  label,
}: {
  active?: boolean;
  onClick?: () => void;
  children: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={[
        "flex h-[30px] w-[30px] items-center justify-center rounded-full transition-all active:scale-[0.99]",
        active
          ? "bg-white text-[var(--fg-4)] shadow-[0px_1px_1px_rgba(0,0,0,0.10),0px_0px_0px_1px_rgba(0,0,0,0.08)]"
          : "text-[var(--fg-2)] hover:bg-white hover:text-[var(--fg-4)] hover:shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)]",
      ].join(" ")}
    >
      {children}
    </button>
  );
}

function ProjectLogoMark({ row }: { row: ProjectRow }) {
  const domains = useMemo(
    () => getProjectLogoDomains(row),
    [
      row.logoDomain,
      row.companyDomain,
      row.companyLogoDomain,
      row.website,
      row.companyName,
      row.clientName,
      row.source,
      row.sourceDomain,
    ],
  );

  const [attemptIndex, setAttemptIndex] = useState(0);

  useEffect(() => {
    setAttemptIndex(0);
  }, [domains.join("|"), row.id, row.companyName, row.clientName, row.project]);

  const fallbackLetter = (row.companyName || row.clientName || row.project || "P")
    .slice(0, 1)
    .toUpperCase();

  const totalAttempts = domains.length * 2;

  if (domains.length === 0 || attemptIndex >= totalAttempts) {
    return (
      <div
        className="grid h-[20px] w-[20px] shrink-0 place-items-center overflow-hidden rounded-full bg-[#F1EFFF] text-[10px] font-semibold text-[#4F3BF4] ring-1 ring-black/10"
        title={`${row.companyName || row.clientName || row.project} · ${row.source}`}
      >
        {fallbackLetter}
      </div>
    );
  }

  const domainIndex = Math.floor(attemptIndex / 2);
  const providerIndex = attemptIndex % 2;
  const domain = domains[domainIndex];

  const src =
    providerIndex === 0 ? googleFaviconIcon(domain) : brandfetchIcon(domain);

  return (
    <div
      className="grid h-[20px] w-[20px] shrink-0 place-items-center overflow-hidden rounded-full bg-white ring-1 ring-black/10"
      title={`${row.companyName || row.clientName || row.project} · ${domain}`}
    >
      <img
        src={src}
        alt=""
        className="block h-full w-full rounded-full object-cover"
        loading="lazy"
        decoding="async"
        onError={() => {
          setAttemptIndex((current) => current + 1);
        }}
      />
    </div>
  );
}

function ProjectsPageInner() {
  const filterMenuRef = useRef<HTMLDivElement | null>(null);
  const searchParams = useSearchParams();
  const scope = useBanticoScope();

  const ownerUidForReads = useMemo(
    () =>
      normalizeWorkspaceId(
        scope.ownerUidForReads ||
          scope.ownerUid ||
          scope.businessId ||
          scope.workspaceId,
      ),
    [
      scope.ownerUidForReads,
      scope.ownerUid,
      scope.businessId,
      scope.workspaceId,
    ],
  );

  const currentProjectId = useMemo(
    () => normalizeProjectId(scope.projectIdForReads || scope.projectId),
    [scope.projectIdForReads, scope.projectId],
  );

  const scopeReady = Boolean(
    ownerUidForReads && currentProjectId && !scope.loading,
  );

  const [query, setQuery] = useState("");
  const [projectFilter, setProjectFilter] = useState<ProjectFilter>("all");
  const [sortMode, setSortMode] = useState<SortMode>("recent");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [isFilterMenuOpen, setIsFilterMenuOpen] = useState(false);

  const [clientOptions, setClientOptions] = useState<ClientOption[]>([]);
  const [projectRows, setProjectRows] = useState<ProjectRow[]>([]);
  const [isCreateProjectOpen, setIsCreateProjectOpen] = useState(false);
  const [savingProject, setSavingProject] = useState(false);

  const [openProjectStatusMenuId, setOpenProjectStatusMenuId] = useState<
    string | null
  >(null);
  const [savingProjectStatusId, setSavingProjectStatusId] = useState<
    string | null
  >(null);

  const clientsById = useMemo(() => {
    const map = new Map<string, ClientOption>();

    clientOptions.forEach((client) => {
      map.set(client.id, client);
      map.set(client.clientId, client);
      map.set(client.name.toLowerCase(), client);

      if (client.companyName) {
        map.set(client.companyName.toLowerCase(), client);
      }
    });

    return map;
  }, [clientOptions]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node;

      if (filterMenuRef.current && !filterMenuRef.current.contains(target)) {
        setIsFilterMenuOpen(false);
      }

      if (!(event.target as HTMLElement).closest("[data-project-status-menu]")) {
        setOpenProjectStatusMenuId(null);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  useEffect(() => {
    if (!scopeReady) {
      setClientOptions([]);
      return;
    }

    let unsubscribe: Unsubscribe | null = null;

    try {
      unsubscribe = onSnapshot(
        projectCollection(ownerUidForReads, currentProjectId, "Clients"),
        (snapshot) => {
          const nextByClientId = new Map<string, ClientOption>();

          snapshot.docs.forEach((snapshotDoc) => {
            const option = mapClientOptionFromDoc(
              snapshotDoc.id,
              snapshotDoc.data(),
            );

            if (!option) return;

            const existing = nextByClientId.get(option.clientId);

            if (!existing) {
              nextByClientId.set(option.clientId, option);
              return;
            }

            const existingHasCompany = Boolean(existing.companyName);
            const nextHasCompany = Boolean(option.companyName);

            if (!existingHasCompany && nextHasCompany) {
              nextByClientId.set(option.clientId, option);
            }
          });

          setClientOptions(
            Array.from(nextByClientId.values()).sort((a, b) =>
              a.name.localeCompare(b.name),
            ),
          );
        },
        (error) => {
          console.error("Failed to load clients from Clients collection", error);
          setClientOptions([]);
        },
      );
    } catch (error) {
      console.error("Failed to subscribe to Clients", error);
      setClientOptions([]);
    }

    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [scopeReady, ownerUidForReads, currentProjectId]);

  useEffect(() => {
    if (!scopeReady) {
      setProjectRows([]);
      return;
    }

    let unsubscribe: Unsubscribe | null = null;

    try {
      unsubscribe = onSnapshot(
        projectCollection(ownerUidForReads, currentProjectId, "ClientProjects"),
        (snapshot) => {
          const nextRows = snapshot.docs
            .map((snapshotDoc) =>
              mapProjectRowFromDoc(snapshotDoc.id, snapshotDoc.data()),
            )
            .filter(Boolean) as ProjectRow[];

          setProjectRows(nextRows);
        },
        (error) => {
          console.error("Failed to load client projects", error);
          setProjectRows([]);
        },
      );
    } catch (error) {
      console.error("Failed to subscribe to ClientProjects", error);
      setProjectRows([]);
    }

    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [scopeReady, ownerUidForReads, currentProjectId]);

  const visibleProjectRows = useMemo(() => {
    return projectRows.map((row) => {
      const client =
        (row.clientId ? clientsById.get(row.clientId) : undefined) ||
        (row.clientName
          ? clientsById.get(row.clientName.toLowerCase())
          : undefined) ||
        (row.companyName
          ? clientsById.get(row.companyName.toLowerCase())
          : undefined);

      return enrichProjectRowWithClient(row, client);
    });
  }, [projectRows, clientsById]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();

    let nextRows = visibleProjectRows.filter((row) => {
      const matchesQuery =
        !q ||
        row.project.toLowerCase().includes(q) ||
        row.description.toLowerCase().includes(q) ||
        row.source.toLowerCase().includes(q) ||
        row.countryName.toLowerCase().includes(q) ||
        row.work.toLowerCase().includes(q) ||
        String(row.clientName || "").toLowerCase().includes(q) ||
        String(row.companyName || "").toLowerCase().includes(q);

      const matchesProjectStatus =
        projectFilter === "all" ? true : row.status === projectFilter;

      const matchesSource =
        sourceFilter === "all"
          ? true
          : sourceToFilterValue(row.source) === sourceFilter;

      return matchesQuery && matchesProjectStatus && matchesSource;
    });

    if (sortMode === "value") {
      nextRows = [...nextRows].sort((a, b) => b.value - a.value);
    } else {
      nextRows = [...nextRows].sort((a, b) => a.sortHours - b.sortHours);
    }

    return nextRows;
  }, [projectFilter, visibleProjectRows, query, sortMode, sourceFilter]);

  const hasActiveMenuFilter = sourceFilter !== "all";

  const activeSourceLabel =
    SOURCE_FILTER_OPTIONS.find((item) => item.value === sourceFilter)?.label ??
    "";

  function projectDetailsHref(row: ProjectRow) {
    const nextParams = new URLSearchParams(searchParams.toString());

    nextParams.set("clientProjectId", row.id);
    nextParams.set("selectedClientProjectId", row.id);
    nextParams.set("clientProjectName", row.project);

    if (row.clientId) nextParams.set("clientId", row.clientId);
    if (row.clientName) nextParams.set("clientName", row.clientName);

    const queryString = nextParams.toString();

    return `/clinet_project/${encodeURIComponent(row.id)}${
      queryString ? `?${queryString}` : ""
    }`;
  }

  async function updateProjectStatus(row: ProjectRow, status: ProjectStatus) {
    if (!scopeReady || !ownerUidForReads || !currentProjectId) return;

    const nextWork = workTextForStatus(status);

    setSavingProjectStatusId(row.id);
    setOpenProjectStatusMenuId(null);

    setProjectRows((currentRows) =>
      currentRows.map((currentRow) =>
        currentRow.id === row.id
          ? {
              ...currentRow,
              status,
              work: nextWork,
            }
          : currentRow,
      ),
    );

    try {
      await setDoc(
        projectDoc(
          ownerUidForReads,
          currentProjectId,
          "ClientProjects",
          row.id,
        ),
        {
          status,
          state: status,
          workStatus: status,
          work: nextWork,
          workLabel: nextWork,
          activeWorkStatus: nextWork,
          projectStage: nextWork,
          updatedAt: serverTimestamp(),
          lastActivityAt: serverTimestamp(),
        },
        { merge: true },
      );
    } catch (error) {
      console.error("Failed to update project status", error);
    } finally {
      setSavingProjectStatusId(null);
    }
  }

  async function handleCreateProject(data: CreateProjectPayload) {
    if (!scopeReady || !ownerUidForReads || !currentProjectId) return;

    setSavingProject(true);

    try {
      const clientPayment = getClientPaymentInfo(data.client);

      const safeStatus = data.status || "active";

      const safeInterval =
        data.interval && data.interval !== "one_time"
          ? data.interval
          : clientPayment.interval;

      const safeAmount =
        data.amount ||
        clientPayment.amountText ||
        String(clientPayment.amountValue || "");

      const projectSlugBase = slugify(
        `${data.projectName}-${data.client.name || data.client.companyName}`,
      );

      const clientProjectId = makeLocalId(projectSlugBase || "client_project");

      const payment =
        data.amount && data.amount.trim()
          ? normalizeMoneyLabelForProjectPage(
              formatPaymentLabel(data.amount, safeInterval, clientPayment.currency),
              safeInterval,
            )
          : clientPayment.label;

      const amountValue =
        clientPayment.amountValue || parsePaymentValue(safeAmount || payment);

      const source = sourceFromText(data.client.source || "manual");

      const sourceDomain =
        getSourceLogoDomain(data.client.source) ||
        data.client.sourceDomain ||
        sourceDomainFromSource(source);

      const clientLogoDomains = getClientLogoDomainsFromOption(data.client);
      const clientLogoDomain = clientLogoDomains[0] || "";

      const work = workTextForStatus(safeStatus);

      const projectData = {
        id: clientProjectId,
        clientProjectId,
        projectId: clientProjectId,

        projectName: data.projectName,
        name: data.projectName,
        title: data.projectName,
        description: data.description,

        status: safeStatus,
        state: safeStatus,
        workStatus: safeStatus,
        projectStage: work,
        active: true,
        archived: false,
        deleted: false,

        work,
        workLabel: work,
        activeWorkStatus: work,

        clientId: data.client.clientId,
        clientName: data.client.name,
        companyName: data.client.companyName,
        company: data.client.companyName,
        clientIds: [data.client.clientId],
        clientsCount: 1,

        source,
        sourceLabel: source,
        sourcePlatform: sourceToFilterValue(source),
        sourceDomain,

        logoDomain: clientLogoDomain,
        companyLogoDomain: clientLogoDomain,
        clientLogoDomain,
        companyDomain: clientLogoDomain,
        websiteDomain: clientLogoDomain,

        payment,
        paymentLabel: payment,
        priceLabel: payment,
        amount: amountValue,
        value: amountValue,
        interval: safeInterval,
        currency: clientPayment.currency,

        latestRecommendedPrice: amountValue,
        latestSuggestedCurrency: clientPayment.currency,
        latestWorkName: pickText(data.client.raw?.latestWorkName),
        latestWorkId: pickText(data.client.raw?.latestWorkId),

        ...(Array.isArray(data.client.raw?.latestPricingOptions)
          ? {
              latestPricingOptions: data.client.raw.latestPricingOptions,
            }
          : {}),

        ...(clientPayment.amountCents
          ? {
              amountCents: clientPayment.amountCents,
              priceCents: clientPayment.amountCents,
            }
          : {}),

        ownerUid: ownerUidForReads,
        ownerUidForReads,
        businessId: ownerUidForReads,
        workspaceId: ownerUidForReads,
        parentProjectId: currentProjectId,
        platformProjectId: currentProjectId,

        createdFrom: "projects_page_modal",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        lastActivityAt: serverTimestamp(),
      };

      await Promise.all([
        setDoc(
          projectDoc(
            ownerUidForReads,
            currentProjectId,
            "ClientProjects",
            clientProjectId,
          ),
          projectData,
          { merge: true },
        ),

        setDoc(
          projectDoc(
            ownerUidForReads,
            currentProjectId,
            "Clients",
            data.client.id,
          ),
          {
            clientProjectId,
            clientProjectName: data.projectName,
            currentProjectId: clientProjectId,
            currentProjectName: data.projectName,
            projectName: data.projectName,
            activeWork: data.projectName,

            companyLogoDomain: clientLogoDomain,
            clientLogoDomain,
            companyDomain: clientLogoDomain,
            logoDomain: clientLogoDomain,

            updatedAt: serverTimestamp(),
          },
          { merge: true },
        ),
      ]);

      setIsCreateProjectOpen(false);
    } catch (error) {
      console.error("Failed to create client project", error);
    } finally {
      setSavingProject(false);
    }
  }

  return (
    <div className="h-full min-h-0 min-w-0">
      <section
        className="flex h-full min-w-0 flex-1 overflow-hidden rounded-[18px] bg-white text-[var(--fg-3)] antialiased shadow-[0px_1px_4px_0px_rgba(20,20,20,0.15)]"
        style={
          {
            fontFamily:
              '"OpenRunde","Inter",ui-sans-serif,system-ui,sans-serif',
            letterSpacing: "-0.02em",
            ["--background"]: "#ffffff",
            ["--background-subtle"]: "#fafafa",
            ["--bg-1"]: "#ffffff",
            ["--bg-2"]: "#f5f5f5",
            ["--bg-3"]: "#f0f0f0",
            ["--bg-4"]: "#e8e8e8",
            ["--fg-1"]: "#b3b3b3",
            ["--fg-2"]: "#999999",
            ["--fg-3"]: "#666666",
            ["--fg-4"]: "#181925",
            ["--bg-a1"]: "rgba(0,0,0,0.03)",
            ["--bg-a2"]: "rgba(0,0,0,0.05)",
            ["--bg-a3"]: "rgba(0,0,0,0.08)",
            ["--fg-4-10"]: "rgba(24,25,37,0.10)",
            ["--purple-2"]: "#dad9fc",
            ["--purple-4"]: "#918df6",
          } as StyleVars
        }
      >
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flex h-[64px] shrink-0 items-center gap-3 border-b border-[#F7F7F7] px-5">
            <button
              type="button"
              className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-[#f5f4f1]"
            >
              <BriefcaseBusiness
                className="h-4 w-4 text-[#202020]"
                strokeWidth={2.1}
              />
            </button>

            <div className="min-w-0">
              <h1 className="text-[18px] font-semibold tracking-[-0.02em] text-[#191919]">
                Projects
              </h1>
              <p className="mt-0.5 text-[13px] leading-4 text-[#6f6b66]">
                {filteredRows.length} projects tracked
              </p>
            </div>
          </header>

          <main
            data-page-scroll
            className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-5 pb-24 pt-4 lg:px-8 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            <div className="mt-0 flex h-12 w-full items-center justify-between gap-4 border-b border-zinc-100">
              <div className="relative w-full max-w-[340px]">
                <Search
                  size={14}
                  className="pointer-events-none absolute left-2.5 top-1/2 z-10 -translate-y-1/2 text-[var(--fg-2)]"
                />

                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search projects"
                  className="h-8 w-full rounded-[8px] bg-[var(--bg-2)] pl-8 pr-3 text-sm font-medium text-[var(--fg-4)] outline-none ring-0 transition-all placeholder:text-[var(--fg-1)] focus:outline-2 focus:outline-[var(--purple-4)] focus:ring-2 focus:ring-[var(--purple-2)]"
                />
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <div className="inline-flex h-8 items-center gap-0.5 rounded-full bg-[var(--bg-a1)] p-px">
                  <TopCategoryButton
                    label="All projects"
                    active={projectFilter === "all"}
                    onClick={() => setProjectFilter("all")}
                  >
                    <UsersRound size={16} />
                  </TopCategoryButton>

                  <TopCategoryButton
                    label="In progress projects"
                    active={projectFilter === "active"}
                    onClick={() => setProjectFilter("active")}
                  >
                    <BadgeCheck size={16} />
                  </TopCategoryButton>

                  <TopCategoryButton
                    label="Waiting payment projects"
                    active={projectFilter === "waiting"}
                    onClick={() => setProjectFilter("waiting")}
                  >
                    <Sparkles size={16} />
                  </TopCategoryButton>

                  <TopCategoryButton
                    label="Completed projects"
                    active={projectFilter === "completed"}
                    onClick={() => setProjectFilter("completed")}
                  >
                    <Eye size={16} />
                  </TopCategoryButton>
                </div>

                <div className="inline-flex h-8 items-center gap-0.5 rounded-full bg-[var(--bg-a1)] p-px">
                  <TopCategoryButton
                    label="Sort by recent"
                    active={sortMode === "recent"}
                    onClick={() => setSortMode("recent")}
                  >
                    <Clock3 size={16} />
                  </TopCategoryButton>

                  <TopCategoryButton
                    label="Sort by payment value"
                    active={sortMode === "value"}
                    onClick={() => setSortMode("value")}
                  >
                    <ChevronsUpDown size={16} />
                  </TopCategoryButton>
                </div>

                <div className="relative" ref={filterMenuRef}>
                  <button
                    type="button"
                    onClick={() => setIsFilterMenuOpen((prev) => !prev)}
                    className={[
                      "flex h-[30px] w-[30px] items-center justify-center rounded-full transition-all active:scale-[0.99]",
                      isFilterMenuOpen || hasActiveMenuFilter
                        ? "bg-white text-[var(--fg-4)] shadow-[0px_1px_1px_rgba(0,0,0,0.10),0px_0px_0px_1px_rgba(0,0,0,0.08)]"
                        : "bg-white text-[var(--fg-4)] shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)] hover:shadow-[0px_1px_1px_rgba(0,0,0,0.12),0px_0px_0px_1px_rgba(0,0,0,0.10)]",
                    ].join(" ")}
                  >
                    <ListFilter size={16} className="text-[var(--fg-2)]" />
                  </button>

                  {isFilterMenuOpen ? (
                    <div className="absolute right-0 top-[38px] z-50 w-[220px] overflow-hidden rounded-[16px] bg-[var(--background)] shadow-[0_10px_40px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)]">
                      <div className="flex items-center justify-between px-2 pb-2 pt-2.5">
                        <div className="text-sm font-medium text-[var(--fg-2)]">
                          Source
                        </div>

                        <button
                          type="button"
                          onClick={() => setSourceFilter("all")}
                          className="flex h-5 items-center rounded-md px-1.5 text-xs font-medium text-[var(--fg-2)] transition-colors hover:bg-[var(--bg-2)] hover:text-[var(--fg-3)]"
                        >
                          Reset
                        </button>
                      </div>

                      <div className="px-1.5 pb-1.5">
                        {SOURCE_FILTER_OPTIONS.map((option) => {
                          const active = sourceFilter === option.value;

                          return (
                            <button
                              key={option.value}
                              type="button"
                              onClick={() => {
                                setSourceFilter(option.value);
                                setIsFilterMenuOpen(false);
                              }}
                              className={[
                                "flex w-full items-center justify-between rounded-[10px] px-2 py-2 text-left text-sm font-medium transition-colors",
                                active
                                  ? "bg-[var(--bg-2)] text-[var(--fg-4)]"
                                  : "text-[var(--fg-4)] hover:bg-[var(--bg-2)]",
                              ].join(" ")}
                            >
                              <span className="truncate">{option.label}</span>

                              {active ? (
                                <Check
                                  size={15}
                                  className="text-[var(--fg-3)]"
                                />
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                </div>

                <button
                  type="button"
                  aria-label="Add project"
                  onClick={() => setIsCreateProjectOpen(true)}
                  className="flex h-[30px] w-[30px] items-center justify-center rounded-full bg-white text-[var(--fg-4)] shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)] transition-all hover:shadow-[0px_1px_1px_rgba(0,0,0,0.12),0px_0px_0px_1px_rgba(0,0,0,0.10)] active:scale-[0.99]"
                >
                  <Plus
                    size={16}
                    strokeWidth={2.2}
                    className="text-[var(--fg-2)]"
                  />
                </button>
              </div>
            </div>

            <div className="mt-2 flex w-full max-w-none flex-col">
              {filteredRows.map((row) => (
                <a
                  key={row.id}
                  href={projectDetailsHref(row)}
                  className="group grid min-h-12 w-full grid-cols-[minmax(320px,1fr)_180px_200px_80px] items-center gap-6 rounded-[8px] px-2 py-1.5 text-left transition-colors hover:bg-[rgba(0,0,0,0.03)]"
                >
                  <div className="flex min-w-0 items-center gap-2 overflow-hidden">
                    <ProjectLogoMark row={row} />

                    <div className="min-w-0 flex-1 overflow-hidden">
                      <h2 className="truncate text-[14px] font-medium leading-5 text-[var(--fg-4)]">
                        {row.project}
                      </h2>
                    </div>
                  </div>

                  <div className="min-w-0 pl-18 text-right">
                    <PaymentPill value={row.payment} />
                  </div>

                  <div className="min-w-0 pl-20 text-right">
                    <WorkStatusSelect
                      row={row}
                      open={openProjectStatusMenuId === row.id}
                      saving={savingProjectStatusId === row.id}
                      onToggle={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        setOpenProjectStatusMenuId((current) =>
                          current === row.id ? null : row.id,
                        );
                      }}
                      onSelect={(status) => {
                        void updateProjectStatus(row, status);
                      }}
                    />
                  </div>

                  <div className="min-w-0 pr-1 text-right">
                    <UpdatedValue value={row.updated} />
                  </div>
                </a>
              ))}

              {filteredRows.length === 0 ? (
                <div className="w-full max-w-none py-8 text-sm text-[var(--fg-2)]">
                  No projects yet. Click the plus button to create a project for
                  a client.
                </div>
              ) : null}
            </div>
          </main>

          {hasActiveMenuFilter ? (
            <div className="sr-only">{activeSourceLabel}</div>
          ) : null}
        </div>
      </section>

      <CreateCampaignModal
        open={isCreateProjectOpen}
        clients={clientOptions}
        saving={savingProject}
        onClose={() => {
          if (!savingProject) setIsCreateProjectOpen(false);
        }}
        onCreate={handleCreateProject}
      />
    </div>
  );
}

export default function ProjectsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-white">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-zinc-200 border-t-zinc-500" />
        </div>
      }
    >
      <ProjectsPageInner />
    </Suspense>
  );
}