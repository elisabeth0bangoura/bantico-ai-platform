"use client";

import React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlignHorizontalSpaceAround,
  Building2,
  Check,
  ChevronRight,
  CircleDollarSign,
  Globe2,
  MapPin,
  ReceiptText,
  Search,
  ShieldCheck,
  Sparkles,
  WalletCards,
  X,
} from "lucide-react";
import { getAuth } from "firebase/auth";
import { doc, onSnapshot } from "firebase/firestore";

import { app, db } from "@/lib/firebaseClient";
import BlurEffect from "react-progressive-blur";

type ClientWorkPanelItem = {
  id?: string;
  workId?: string;
  clientId?: string;
  projectId?: string;
  workspaceId?: string;
  ownerUid?: string;

  clientName?: string;
  companyName?: string;
  source?: string;
  activeWork?: string;

  revenueDisplay?: string;
  paymentStatus?: string;
  renewalDisplay?: string;
  serviceStatus?: string;

  country?: string;
  clientCountry?: string;
  city?: string;
  clientCity?: string;
  market?: string;
  sellerCountry?: string;
  industry?: string;
  companySize?: string;

  selectedPricingAmount?: number | string;
  selectedPricingDisplay?: string;
  selectedPricingModel?: string;
  selectedPricingPeriod?: string;
  recommendedStartingPrice?: number | string;
  suggestedPriceLow?: number | string;
  suggestedPriceHigh?: number | string;
  price?: number | string;
  amount?: number | string;
  revenueAmount?: number | string;
  totalRevenue?: number | string;
  monthlyRevenue?: number | string;
  priceLabel?: string;
  paymentPriceLabel?: string;
  paymentAmountCents?: number | string;
  selectedPricingCurrency?: string;
  currency?: string;

  taxReservePercent?: number | string;
  taxReserveAmount?: number | string;
  taxReserveCurrency?: string;
  taxReserveDisplay?: string;

  takeHomeEstimateAmount?: number | string;
  takeHomeEstimateCurrency?: string;
  takeHomeEstimateDisplay?: string;

  exchangeRate?: number | string;
  exchangeRateDisplay?: string;
  exchangeRateAsOf?: string;
  clientCurrency?: string;
  sellerCurrency?: string;
  convertedAmount?: number | string;
  convertedAmountDisplay?: string;

  vatGstObligation?: string;
  vatGstNote?: string;
  invoiceDueDateSuggestion?: string;
  typicalPaymentTerms?: string;
  riskLevel?: string;
  riskReason?: string;
  latePaymentProbability?: string;
  recommendedDepositPercent?: number | string;
  recommendedDepositDisplay?: string;
  contractRecommendation?: string;
  scopeCreepRisk?: string;
  revisionLimit?: string;
  bestPaymentMethod?: string;
  languageTimezone?: string;
  culturalNote?: string;

  protectionSummary?: string;
  insuranceSuggestion?: string;
  liabilityRiskLevel?: "low" | "medium" | "high" | string;
  depositRecommendation?: string;
  cancellationPolicySuggestion?: string;
  safetyOrPropertyRiskNote?: string;
  protectionDisclaimer?: string;
};

type EnrichmentKey =
  | "client_country"
  | "client_city"
  | "industry"
  | "pricing"
  | "tax_reserve"
  | "take_home"
  | "exchange_rate"
  | "vat_gst"
  | "invoice_due_date"
  | "payment_terms"
  | "risk_level"
  | "late_payment_probability"
  | "recommended_deposit"
  | "contract_recommendation"
  | "scope_creep_risk"
  | "revision_limit"
  | "payment_method"
  | "language_timezone"
  | "cultural_note"
  | "protection";

type CountryOption = {
  id: string;
  label: string;
  currency: string;
  taxReservePercent: number;
  cities: string[];
  flag?: string;
  flagSvgUrl?: string;
  aliases?: string[];
  source?: "fallback" | "api";
};

type IndustryOption = {
  id: string;
  label: string;
};

const ENRICH_CLIENT_WORK_DATA_URL =
  "https://enrichclientworkdata-snzoakuexq-ey.a.run.app";

const PANEL_TRANSITION = {
  type: "spring",
  stiffness: 360,
  damping: 34,
  mass: 0.8,
} as const;

const FALLBACK_COUNTRY_OPTIONS: CountryOption[] = [
  {
    id: "DE",
    label: "Germany",
    currency: "EUR",
    taxReservePercent: 35,
    cities: ["Berlin", "Frankfurt", "Munich", "Hamburg", "Cologne"],
  },
  {
    id: "US",
    label: "United States",
    currency: "USD",
    taxReservePercent: 30,
    cities: ["New York", "San Francisco", "Los Angeles", "Austin", "Miami"],
  },
  {
    id: "GB",
    label: "United Kingdom",
    currency: "GBP",
    taxReservePercent: 28,
    cities: ["London", "Manchester", "Birmingham", "Leeds", "Bristol"],
  },
  {
    id: "CH",
    label: "Switzerland",
    currency: "CHF",
    taxReservePercent: 25,
    cities: ["Zurich", "Geneva", "Basel", "Bern", "Lausanne"],
  },
  {
    id: "AE",
    label: "United Arab Emirates",
    currency: "AED",
    taxReservePercent: 10,
    cities: ["Dubai", "Abu Dhabi", "Sharjah"],
  },
  {
    id: "NL",
    label: "Netherlands",
    currency: "EUR",
    taxReservePercent: 35,
    cities: ["Amsterdam", "Rotterdam", "Utrecht", "The Hague"],
  },
  {
    id: "FR",
    label: "France",
    currency: "EUR",
    taxReservePercent: 38,
    cities: ["Paris", "Lyon", "Marseille", "Nice"],
  },
  {
    id: "CA",
    label: "Canada",
    currency: "CAD",
    taxReservePercent: 30,
    cities: ["Toronto", "Vancouver", "Montreal", "Calgary"],
  },
  {
    id: "AU",
    label: "Australia",
    currency: "AUD",
    taxReservePercent: 30,
    cities: ["Sydney", "Melbourne", "Brisbane", "Perth"],
  },
  {
    id: "IN",
    label: "India",
    currency: "USD",
    taxReservePercent: 25,
    cities: ["Bangalore", "Mumbai", "Delhi", "Hyderabad"],
  },
 ];

const COUNTRIES_CACHE_KEY = "bantico.geo.countries.v1";
const CITIES_CACHE_PREFIX = "bantico.geo.cities.v1:";
const REST_COUNTRIES_URL =
  "https://restcountries.com/v3.1/all?fields=name,cca2,flag,flags,currencies";
const COUNTRIES_NOW_CITIES_URL =
  "https://countriesnow.space/api/v0.1/countries/cities";

const COUNTRY_ALIASES: Record<string, string[]> = {
  US: ["USA", "U.S.", "U.S.A.", "America", "United States of America"],
  GB: ["UK", "U.K.", "Britain", "Great Britain"],
  AE: ["UAE", "U.A.E."],
  DE: ["Deutschland"],
};

const COUNTRY_TAX_RESERVE_BY_ID: Record<string, number> = {
  DE: 35,
  US: 30,
  GB: 28,
  CH: 25,
  AE: 10,
  NL: 35,
  FR: 38,
  CA: 30,
  AU: 30,
  IN: 25,
  AT: 35,
  BE: 35,
  ES: 35,
  IT: 35,
  IE: 30,
  DK: 38,
  SE: 35,
  NO: 35,
  FI: 35,
  PL: 30,
  PT: 30,
  JP: 30,
  SG: 20,
  ZA: 28,
  BR: 30,
  MX: 30,
};

function countryCodeToEmoji(code?: string): string {
  const clean = cleanString(code).toUpperCase();
  if (!/^[A-Z]{2}$/.test(clean)) return "";

  return [...clean]
    .map((char) => String.fromCodePoint(127397 + char.charCodeAt(0)))
    .join("");
}

function getCircleFlagUrl(countryId?: string): string {
  const clean = cleanString(countryId).toLowerCase();

  if (!/^[a-z]{2}$/.test(clean)) return "";

  return `https://hatscripts.github.io/circle-flags/flags/${clean}.svg`;
}

function getPrimaryCurrencyCode(currencies: unknown): string {
  if (!currencies || typeof currencies !== "object") return "USD";

  const [firstCurrency] = Object.keys(currencies as Record<string, unknown>);
  return cleanString(firstCurrency).toUpperCase() || "USD";
}

function getTaxReservePercentForCountry(id?: string): number {
  const cleanId = cleanString(id).toUpperCase();
  return COUNTRY_TAX_RESERVE_BY_ID[cleanId] || 30;
}

function normalizeApiCountry(country: any): CountryOption | null {
  const id = cleanString(country?.cca2).toUpperCase();
  const label = cleanString(country?.name?.common || country?.name?.official);

  if (!id || !label) return null;

  return {
    id,
    label,
    currency: getPrimaryCurrencyCode(country?.currencies),
    taxReservePercent: getTaxReservePercentForCountry(id),
    cities: [],
    flag: cleanString(country?.flag),
    flagSvgUrl: getCircleFlagUrl(id),
    aliases: COUNTRY_ALIASES[id] || [],
    source: "api",
  };
}

function mergeCountryOptions(apiCountries: CountryOption[]): CountryOption[] {
  const byId = new Map<string, CountryOption>();

  FALLBACK_COUNTRY_OPTIONS.forEach((country) => {
    byId.set(country.id, {
      ...country,
      flag: country.flag || "",
      flagSvgUrl: country.flagSvgUrl || getCircleFlagUrl(country.id),
      aliases: country.aliases || COUNTRY_ALIASES[country.id] || [],
      source: "fallback",
    });
  });

  apiCountries.forEach((country) => {
    const fallback = byId.get(country.id);
    byId.set(country.id, {
      ...country,
      taxReservePercent:
        fallback?.taxReservePercent || country.taxReservePercent || 30,
      cities: fallback?.cities || country.cities || [],
      aliases: Array.from(
        new Set([...(fallback?.aliases || []), ...(country.aliases || [])]),
      ),
      flag: country.flag || fallback?.flag || "",
      flagSvgUrl:
        country.flagSvgUrl || fallback?.flagSvgUrl || getCircleFlagUrl(country.id),
    });
  });

  return Array.from(byId.values()).sort((a, b) =>
    a.label.localeCompare(b.label),
  );
}

function readCachedJson<T>(key: string): T | null {
  if (typeof window === "undefined") return null;

  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as { savedAt?: number; data?: T };
    const savedAt = Number(parsed.savedAt || 0);
    const isFresh = Date.now() - savedAt < 1000 * 60 * 60 * 24 * 30;

    return isFresh && parsed.data ? parsed.data : null;
  } catch {
    return null;
  }
}

function writeCachedJson<T>(key: string, data: T) {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem(
      key,
      JSON.stringify({ savedAt: Date.now(), data }),
    );
  } catch {
    // Ignore cache write errors.
  }
}

async function fetchCountryOptionsFromApi(): Promise<CountryOption[]> {
  const cached = readCachedJson<CountryOption[]>(COUNTRIES_CACHE_KEY);
  if (cached?.length) return mergeCountryOptions(cached);

  const response = await fetch(REST_COUNTRIES_URL);
  if (!response.ok) throw new Error("Could not load countries.");

  const data = await response.json();
  const countries = Array.isArray(data)
    ? data
        .map(normalizeApiCountry)
        .filter((country): country is CountryOption => Boolean(country))
    : [];

  writeCachedJson(COUNTRIES_CACHE_KEY, countries);
  return mergeCountryOptions(countries);
}

async function fetchCitiesForCountry(countryLabel: string): Promise<string[]> {
  const cleanCountry = cleanString(countryLabel);
  if (!cleanCountry) return [];

  const cacheKey = `${CITIES_CACHE_PREFIX}${cleanCountry.toLowerCase()}`;
  const cached = readCachedJson<string[]>(cacheKey);
  if (cached?.length) return cached;

  const response = await fetch(COUNTRIES_NOW_CITIES_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ country: cleanCountry }),
  });

  if (!response.ok) throw new Error("Could not load cities.");

  const result = await response.json();
  const cities = Array.isArray(result?.data)
    ? result.data
        .map((city: unknown) => cleanString(city))
        .filter(Boolean)
        .sort((a: string, b: string) => a.localeCompare(b))
    : [];

  writeCachedJson(cacheKey, cities);
  return cities;
}

const INDUSTRY_OPTIONS: IndustryOption[] = [
  { id: "insurance", label: "Insurance" },
  { id: "real_estate", label: "Real estate" },
  { id: "saas", label: "SaaS" },
  { id: "agency", label: "Agency" },
  { id: "ecommerce", label: "Ecommerce" },
  { id: "finance", label: "Finance" },
  { id: "healthcare", label: "Healthcare" },
  { id: "local_services", label: "Local services" },
  { id: "consulting", label: "Consulting" },
];

const ENRICHMENT_ROWS: Array<{
  key: EnrichmentKey;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  tag?: string;
}> = [
  {
    key: "client_country",
    label: "Client country",
    description: "Used for market pricing, currency, and location context.",
    icon: Globe2,
    tag: "Market",
  },
  {
    key: "client_city",
    label: "Client city / market",
    description: "Improves pricing for expensive or local markets.",
    icon: MapPin,
    tag: "Market",
  },
  {
    key: "industry",
    label: "Industry",
    description: "Used to adjust price and work assumptions.",
    icon: Building2,
    tag: "Context",
  },
  {
    key: "pricing",
    label: "Suggested price",
    description: "Generate row-specific market pricing from client, city, and industry context.",
    icon: CircleDollarSign,
    tag: "Estimate",
  },
  {
    key: "protection",
    label: "Protection",
    description:
      "Understand insurance, liability, contract, deposit, and safety considerations before starting this work.",
    icon: ShieldCheck,
    tag: "Protection",
  },

  {
    key: "tax_reserve",
    label: "Tax reserve estimate",
    description: "Adds a planning reserve based on seller country.",
    icon: ReceiptText,
    tag: "Estimate",
  },
  {
    key: "take_home",
    label: "Take-home estimate",
    description: "Shows what remains after the reserve estimate.",
    icon: WalletCards,
    tag: "Estimate",
  },
  {
    key: "exchange_rate",
    label: "Exchange rate",
    description: "Shows the EUR equivalent when a client pays in another currency.",
    icon: CircleDollarSign,
    tag: "Finance",
  },
  {
    key: "vat_gst",
    label: "VAT / GST obligation",
    description: "Checks whether you may need to charge VAT/GST for this client.",
    icon: ReceiptText,
    tag: "Tax",
  },
  {
    key: "invoice_due_date",
    label: "Invoice due date",
    description: "Suggests net 7, net 14, or net 30 based on the row context.",
    icon: ReceiptText,
    tag: "Finance",
  },
  {
    key: "payment_terms",
    label: "Typical payment terms",
    description: "Explains whether this industry usually pays fast or slow.",
    icon: WalletCards,
    tag: "Finance",
  },
  {
    key: "risk_level",
    label: "Risk level",
    description: "Flags high-risk client types before you start work.",
    icon: Sparkles,
    tag: "Risk",
  },
  {
    key: "late_payment_probability",
    label: "Late payment probability",
    description: "Estimates payment delay risk from country and industry.",
    icon: WalletCards,
    tag: "Risk",
  },
  {
    key: "recommended_deposit",
    label: "Recommended deposit %",
    description: "Suggests how much to ask upfront before starting work.",
    icon: CircleDollarSign,
    tag: "Contract",
  },
  {
    key: "contract_recommendation",
    label: "Contract recommendation",
    description: "Says if this job needs a formal contract or simple agreement.",
    icon: ReceiptText,
    tag: "Contract",
  },
  {
    key: "scope_creep_risk",
    label: "Scope creep risk",
    description: "Checks whether this service is likely to expand beyond scope.",
    icon: Sparkles,
    tag: "Practical",
  },
  {
    key: "revision_limit",
    label: "Revision limit",
    description: "Suggests how many revisions to include in the offer.",
    icon: ReceiptText,
    tag: "Practical",
  },
  {
    key: "payment_method",
    label: "Best payment method",
    description: "Suggests Stripe, bank transfer, or PayPal by country/context.",
    icon: WalletCards,
    tag: "Practical",
  },
  {
    key: "language_timezone",
    label: "Language / timezone",
    description: "Shows scheduling guidance when clients are in another market.",
    icon: Globe2,
    tag: "Comms",
  },
  {
    key: "cultural_note",
    label: "Cultural note",
    description: "Adds a short business communication style note.",
    icon: Globe2,
    tag: "Comms",
  },
];

const ENRICHMENT_TOOL_SECTIONS: Array<{
  title: string;
  description: string;
  keys: EnrichmentKey[];
}> = [
  {
    title: "Client context",
    description: "Basic row context Bantico needs before estimates feel useful.",
    keys: ["client_country", "client_city", "industry", "protection"],
  },
  {
    title: "Pricing & money",
    description: "Price, tax, take-home, and currency planning.",
    keys: ["pricing", "tax_reserve", "take_home", "exchange_rate", "vat_gst"],
  },
  {
    title: "Payment",
    description: "Terms, deposits, due dates, and payment delay risk.",
    keys: [
      "invoice_due_date",
      "payment_terms",
      "recommended_deposit",
      "payment_method",
      "late_payment_probability",
    ],
  },
  {
    title: "Risk & contract",
    description: "Contract, scope, revision, and risk checks before work starts.",
    keys: ["risk_level", "contract_recommendation", "scope_creep_risk", "revision_limit"],
  },
  {
    title: "Communication",
    description: "Timezone, language, and client communication notes.",
    keys: ["language_timezone", "cultural_note"],
  },
];

function getEnrichmentRowsForKeys(keys: EnrichmentKey[]) {
  return keys
    .map((key) => ENRICHMENT_ROWS.find((row) => row.key === key))
    .filter((row): row is (typeof ENRICHMENT_ROWS)[number] => Boolean(row));
}

function cleanString(value: unknown): string {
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

function normalizeCompare(value: unknown): string {
  return cleanString(value)
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function sameText(a: unknown, b: unknown): boolean {
  const left = normalizeCompare(a);
  const right = normalizeCompare(b);

  if (!left || !right) return false;

  return left === right;
}

function parseMoneyLikeNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.round(value);
  }

  const raw = cleanString(value);
  if (!raw) return 0;

  const currencyMatch = raw.match(/(?:[$€£¥₹₩]|USD|EUR|GBP|CHF|AED|CAD|AUD|NZD|SGD|HKD|SEK|NOK|DKK|PLN|ZAR|BRL|MXN)\s*([0-9][0-9.,]*)/i);
  const numberMatch = currencyMatch?.[1] || raw.match(/([0-9][0-9.,]*)/)?.[1] || "";

  if (!numberMatch) return 0;

  let normalized = numberMatch;

  if (normalized.includes(",") && normalized.includes(".")) {
    const lastComma = normalized.lastIndexOf(",");
    const lastDot = normalized.lastIndexOf(".");

    if (lastComma > lastDot) {
      normalized = normalized.replace(/\./g, "").replace(",", ".");
    } else {
      normalized = normalized.replace(/,/g, "");
    }
  } else if (normalized.includes(",")) {
    const parts = normalized.split(",");
    const last = parts[parts.length - 1] || "";

    if (last.length === 3 && parts.length > 1) {
      normalized = normalized.replace(/,/g, "");
    } else {
      normalized = normalized.replace(",", ".");
    }
  }

  normalized = normalized.replace(/[^0-9.-]/g, "");

  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) ? Math.round(parsed) : 0;
}

function toFiniteNumber(value: unknown): number {
  return parseMoneyLikeNumber(value);
}

function readAmountFromDisplay(value?: string): number {
  return parseMoneyLikeNumber(value);
}

function getCountryById(
  id?: string,
  countryOptions: CountryOption[] = FALLBACK_COUNTRY_OPTIONS,
) {
  const cleanId = cleanString(id).toUpperCase();

  return (
    countryOptions.find(
      (country) => cleanString(country.id).toUpperCase() === cleanId,
    ) || null
  );
}

function getCountryByLabel(
  label?: string,
  countryOptions: CountryOption[] = FALLBACK_COUNTRY_OPTIONS,
) {
  const clean = normalizeCompare(label);

  if (!clean) return null;

  return (
    countryOptions.find((country) => {
      const countryId = normalizeCompare(country.id);
      const countryLabel = normalizeCompare(country.label);
      const aliases = country.aliases || [];

      return (
        countryId === clean ||
        countryLabel === clean ||
        aliases.some((alias) => normalizeCompare(alias) === clean) ||
        clean.includes(countryLabel) ||
        clean.endsWith(`, ${countryLabel}`)
      );
    }) || null
  );
}

function getClientCountryLabelFromItem(
  item: ClientWorkPanelItem | null,
): string {
  if (!item) return "";

  const directCountry = cleanString(item.clientCountry || item.country);
  if (directCountry) return directCountry;

  const market = cleanString(item.market);

  if (market.includes(",")) {
    const parts = market.split(",").map((part) => cleanString(part));
    const possibleCountry = parts[parts.length - 1];

    if (possibleCountry) return possibleCountry;
  }

  return market;
}

function getSellerCountryLabelFromItem(
  item: ClientWorkPanelItem | null,
): string {
  if (!item) return "";

  return cleanString(item.sellerCountry);
}

function getClientCountryFromItem(item: ClientWorkPanelItem | null) {
  return getCountryByLabel(getClientCountryLabelFromItem(item));
}

function getSellerCountryFromItem(item: ClientWorkPanelItem | null) {
  return getCountryByLabel(getSellerCountryLabelFromItem(item));
}

function getCityFromItem(item: ClientWorkPanelItem | null): string {
  if (!item) return "";

  const directCity = cleanString(item.clientCity || item.city);
  if (directCity) return directCity;

  const market = cleanString(item.market);
  if (market.includes(",")) {
    return cleanString(market.split(",")[0]);
  }

  return "";
}

function getIndustryFromItem(item: ClientWorkPanelItem | null): string {
  return cleanString(item?.industry);
}

function formatCurrencySymbol(currency?: string): string {
  const value = cleanString(currency).toUpperCase();

  const symbols: Record<string, string> = {
    USD: "$",
    EUR: "€",
    GBP: "£",
    JPY: "¥",
    CNY: "¥",
    KRW: "₩",
    INR: "₹",
    BRL: "R$",
    MXN: "MX$",
    CHF: "CHF ",
    AED: "AED ",
    CAD: "CAD ",
    AUD: "AUD ",
    NZD: "NZD ",
    SGD: "SGD ",
    HKD: "HKD ",
    SEK: "SEK ",
    NOK: "NOK ",
    DKK: "DKK ",
    PLN: "PLN ",
    ZAR: "ZAR ",
  };

  return symbols[value] || `${value || "USD"} `;
}

function formatMoney(amount: number, currency?: string): string {
  const safeAmount = Math.max(0, Math.round(amount || 0));
  const symbol = formatCurrencySymbol(currency || "USD");

  return `${symbol}${safeAmount.toLocaleString("en-US")}`;
}

function estimatePriceAmount(item: ClientWorkPanelItem | null): number {
  if (!item) return 0;

  const directAmount =
    toFiniteNumber(item.selectedPricingAmount) ||
    toFiniteNumber(item.recommendedStartingPrice) ||
    toFiniteNumber(item.suggestedPriceLow) ||
    toFiniteNumber(item.suggestedPriceHigh) ||
    toFiniteNumber(item.price) ||
    toFiniteNumber(item.amount) ||
    toFiniteNumber(item.revenueAmount) ||
    toFiniteNumber(item.monthlyRevenue) ||
    toFiniteNumber(item.totalRevenue);

  if (directAmount > 0) return directAmount;

  const displayAmount =
    readAmountFromDisplay(item.selectedPricingDisplay) ||
    readAmountFromDisplay(item.revenueDisplay) ||
    readAmountFromDisplay(item.priceLabel) ||
    readAmountFromDisplay(item.paymentPriceLabel);

  if (displayAmount > 0) return displayAmount;

  const paymentCents = toFiniteNumber(item.paymentAmountCents);
  if (paymentCents > 0) return Math.round(paymentCents / 100);

  const savedTaxAmount = getSavedTaxAmount(item);
  const savedTakeHomeAmount = getSavedTakeHomeAmount(item);

  if (savedTaxAmount > 0 && savedTakeHomeAmount > 0) {
    return savedTaxAmount + savedTakeHomeAmount;
  }

  return 0;
}

function getItemCurrency(
  item: ClientWorkPanelItem | null,
  country?: CountryOption | null
) {
  return (
    cleanString(item?.selectedPricingCurrency) ||
    cleanString(item?.currency) ||
    cleanString(item?.taxReserveCurrency) ||
    cleanString(item?.takeHomeEstimateCurrency) ||
    country?.currency ||
    "USD"
  );
}

function estimateTaxReserve({
  amount,
  sellerCountry,
}: {
  amount: number;
  sellerCountry: CountryOption | null;
}) {
  if (!amount || !sellerCountry) {
    return {
      percent: 0,
      reserve: 0,
      takeHome: 0,
    };
  }

  const percent = sellerCountry.taxReservePercent;
  const reserve = Math.round(amount * (percent / 100));
  const takeHome = Math.max(0, amount - reserve);

  return {
    percent,
    reserve,
    takeHome,
  };
}

function getSavedTaxPercent(item: ClientWorkPanelItem | null): number {
  return toFiniteNumber(item?.taxReservePercent);
}

function getSavedTaxAmount(item: ClientWorkPanelItem | null): number {
  return toFiniteNumber(item?.taxReserveAmount);
}

function getSavedTakeHomeAmount(item: ClientWorkPanelItem | null): number {
  return toFiniteNumber(item?.takeHomeEstimateAmount);
}

function getSavedTextField(
  item: ClientWorkPanelItem | null,
  keys: Array<keyof ClientWorkPanelItem>,
): string {
  if (!item) return "";

  for (const key of keys) {
    const value = cleanString(item[key]);
    if (value) return value;
  }

  return "";
}

function getRecommendedDepositDisplay(item: ClientWorkPanelItem | null): string {
  const savedDisplay = cleanString(item?.recommendedDepositDisplay);
  if (savedDisplay) return savedDisplay;

  const percent = toFiniteNumber(item?.recommendedDepositPercent);
  return percent ? `${percent}%` : "";
}

function getSavedSmartEnrichmentValue(
  item: ClientWorkPanelItem | null,
  key: EnrichmentKey,
): string {
  if (!item) return "";

  if (key === "exchange_rate") {
    return getSavedTextField(item, [
      "exchangeRateDisplay",
      "convertedAmountDisplay",
    ]);
  }

  if (key === "vat_gst") {
    return getSavedTextField(item, ["vatGstObligation", "vatGstNote"]);
  }

  if (key === "invoice_due_date") {
    return getSavedTextField(item, ["invoiceDueDateSuggestion"]);
  }

  if (key === "payment_terms") {
    return getSavedTextField(item, ["typicalPaymentTerms"]);
  }

  if (key === "risk_level") {
    return getSavedTextField(item, ["riskLevel", "riskReason"]);
  }

  if (key === "late_payment_probability") {
    return getSavedTextField(item, ["latePaymentProbability"]);
  }

  if (key === "recommended_deposit") {
    return getRecommendedDepositDisplay(item);
  }

  if (key === "contract_recommendation") {
    return getSavedTextField(item, ["contractRecommendation"]);
  }

  if (key === "scope_creep_risk") {
    return getSavedTextField(item, ["scopeCreepRisk"]);
  }

  if (key === "revision_limit") {
    return getSavedTextField(item, ["revisionLimit"]);
  }

  if (key === "payment_method") {
    return getSavedTextField(item, ["bestPaymentMethod"]);
  }

  if (key === "language_timezone") {
    return getSavedTextField(item, ["languageTimezone"]);
  }

  if (key === "cultural_note") {
    return getSavedTextField(item, ["culturalNote"]);
  }

  if (key === "protection") {
    return getSavedTextField(item, [
      "protectionSummary",
      "insuranceSuggestion",
      "liabilityRiskLevel",
      "contractRecommendation",
      "depositRecommendation",
      "cancellationPolicySuggestion",
      "safetyOrPropertyRiskNote",
      "protectionDisclaimer",
    ]);
  }

  return "";
}

type SmartInsightPreview = {
  title: string;
  subtitle: string;
  rows: Array<{ label: string; value: string }>;
  description: string;
  saveLabel: string;
  proposedFields: Record<string, unknown>;
};

const SMART_ENRICHMENT_KEYS = new Set<EnrichmentKey>([
  "exchange_rate",
  "vat_gst",
  "invoice_due_date",
  "payment_terms",
  "risk_level",
  "late_payment_probability",
  "recommended_deposit",
  "contract_recommendation",
  "scope_creep_risk",
  "revision_limit",
  "payment_method",
  "language_timezone",
  "cultural_note",
  "protection",
]);

function isSmartEnrichmentKey(key: EnrichmentKey) {
  return SMART_ENRICHMENT_KEYS.has(key);
}

function getIndustryRiskTone(industry: string): string {
  const normalized = normalizeCompare(industry);

  if (
    normalized.includes("startup") ||
    normalized.includes("agency") ||
    normalized.includes("creative") ||
    normalized.includes("consulting")
  ) {
    return "Higher risk";
  }

  if (
    normalized.includes("enterprise") ||
    normalized.includes("insurance") ||
    normalized.includes("finance") ||
    normalized.includes("healthcare")
  ) {
    return "Slower but more reliable";
  }

  if (normalized.includes("saas") || normalized.includes("ecommerce")) {
    return "Medium risk";
  }

  return "Needs row context";
}

function getSuggestedInvoiceTerms(industry: string): string {
  const normalized = normalizeCompare(industry);

  if (normalized.includes("enterprise") || normalized.includes("insurance")) {
    return "Net 30";
  }

  if (
    normalized.includes("agency") ||
    normalized.includes("startup") ||
    normalized.includes("creative")
  ) {
    return "Net 7 or 50% upfront";
  }

  if (normalized.includes("saas") || normalized.includes("ecommerce")) {
    return "Net 14";
  }

  return "Net 14";
}

function getProtectionProfile({
  serviceName,
  industry,
}: {
  serviceName: string;
  industry: string;
}) {
  const combined = normalizeCompare(`${serviceName} ${industry}`);

  const isPhysicalOrPropertyWork =
    combined.includes("garden") ||
    combined.includes("grass") ||
    combined.includes("lawn") ||
    combined.includes("landscap") ||
    combined.includes("clean") ||
    combined.includes("home service") ||
    combined.includes("home services") ||
    combined.includes("house") ||
    combined.includes("property") ||
    combined.includes("repair") ||
    combined.includes("maintenance") ||
    combined.includes("installation") ||
    combined.includes("handyman") ||
    combined.includes("moving") ||
    combined.includes("construction") ||
    combined.includes("painting") ||
    combined.includes("plumbing") ||
    combined.includes("electric") ||
    combined.includes("event") ||
    combined.includes("catering");

  const isCreativeOrKnowledgeWork =
    combined.includes("design") ||
    combined.includes("development") ||
    combined.includes("developer") ||
    combined.includes("website") ||
    combined.includes("software") ||
    combined.includes("marketing") ||
    combined.includes("copy") ||
    combined.includes("content") ||
    combined.includes("consulting") ||
    combined.includes("strategy") ||
    combined.includes("outreach") ||
    combined.includes("seo") ||
    combined.includes("ads") ||
    combined.includes("agency");

  if (isPhysicalOrPropertyWork) {
    return {
      protectionSummary:
        "Consider protection before starting because this work may involve client property, physical access, safety risk, or damage responsibility.",
      insuranceSuggestion:
        "Public liability insurance may be worth considering before accepting this work.",
      liabilityRiskLevel: "high",
      contractRecommendation:
        "Written agreement recommended, including scope, access, responsibility for damage, and what is excluded.",
      depositRecommendation:
        "Ask for an upfront payment or deposit before starting, especially for new clients or materials/time booked in advance.",
      cancellationPolicySuggestion:
        "Add a cancellation policy for late cancellations, no-shows, weather delays, or blocked access.",
      safetyOrPropertyRiskNote:
        "Check property damage, injury, tools/equipment, access, pets, weather, and safety responsibilities before starting.",
    };
  }

  if (isCreativeOrKnowledgeWork) {
    return {
      protectionSummary:
        "Protect the work by clarifying scope, payment, ownership, revisions, and what happens if the client changes direction.",
      insuranceSuggestion:
        "Professional liability or business insurance may be worth considering for larger retainers or higher-risk client work.",
      liabilityRiskLevel: "medium",
      contractRecommendation:
        "Contract recommended, especially with scope, deliverables, timelines, payment terms, ownership/usage rights, and termination terms.",
      depositRecommendation:
        "Ask for a deposit or first month upfront before starting client work.",
      cancellationPolicySuggestion:
        "Add cancellation or pause terms so the client cannot reserve your time and cancel without notice.",
      safetyOrPropertyRiskNote:
        "Main risk is usually scope creep, unclear approvals, late feedback, unpaid work, or disputes around ownership/usage rights.",
    };
  }

  return {
    protectionSummary:
      "Add a simple protection note before starting so payment, responsibilities, cancellation terms, and scope are clear.",
    insuranceSuggestion:
      "Insurance needs depend on the work type, client property, risk level, and local rules. Consider checking before starting.",
    liabilityRiskLevel: "medium",
    contractRecommendation:
      "Simple written agreement recommended before starting, even if it is lightweight.",
    depositRecommendation:
      "For new clients, consider asking for a deposit or upfront payment before beginning work.",
    cancellationPolicySuggestion:
      "Add a cancellation or rescheduling policy if the work requires reserved time or preparation.",
    safetyOrPropertyRiskNote:
      "Review possible responsibility, client expectations, and what is excluded from the work before starting.",
  };
}

function getSellerCurrencyLabel(sellerCountry: CountryOption | null): string {
  return sellerCountry?.currency || "EUR";
}

function getSmartInsightPreview({
  key,
  item,
  clientCountryLabel,
  sellerCountry,
  city,
  industry,
  amount,
  currency,
}: {
  key: EnrichmentKey;
  item: ClientWorkPanelItem | null;
  clientCountryLabel: string;
  sellerCountry: CountryOption | null;
  city: string;
  industry: string;
  amount: number;
  currency: string;
}): SmartInsightPreview {
  const sellerCurrency = getSellerCurrencyLabel(sellerCountry);
  const savedValue = getSavedSmartEnrichmentValue(item, key);
  const serviceName = cleanString(item?.activeWork) || "this service";
  const countryLabel = clientCountryLabel || "client country";
  const industryLabel = industry || "industry";

  if (key === "exchange_rate") {
    return {
      title: "Exchange rate",
      subtitle: "Convert client currency into your seller currency for this row.",
      rows: [
        { label: "Client currency", value: currency || "Unknown" },
        { label: "Seller currency", value: sellerCurrency },
        {
          label: "Current price",
          value: amount ? formatMoney(amount, currency) : "No price yet",
        },
        {
          label: "Saved value",
          value: savedValue || "Generated by backend when saved",
        },
      ],
      description:
        "Use this when a client pays in USD but your planning currency is EUR. The backend should fetch the current exchange rate and save the converted value into this row.",
      saveLabel: "Save exchange rate",
      proposedFields: {
        clientCurrency: currency,
        sellerCurrency,
        exchangeRateDisplay: savedValue,
      },
    };
  }

  if (key === "vat_gst") {
    return {
      title: "VAT / GST obligation",
      subtitle: "Check whether this client may require VAT/GST handling.",
      rows: [
        { label: "Seller country", value: sellerCountry?.label || "Not set" },
        { label: "Client country", value: countryLabel },
        { label: "Industry", value: industryLabel },
        { label: "Saved value", value: savedValue || "Not generated yet" },
      ],
      description:
        "This is a planning check only, not tax advice. It should save a plain-language VAT/GST note for the selected client row.",
      saveLabel: "Save VAT/GST check",
      proposedFields: {
        vatGstObligation: savedValue,
        vatGstNote: "Planning estimate only. Confirm with an accountant.",
      },
    };
  }

  if (key === "invoice_due_date") {
    const terms = getSuggestedInvoiceTerms(industry);
    return {
      title: "Invoice due date suggestion",
      subtitle: "Suggest net 7, net 14, or net 30 based on this row.",
      rows: [
        { label: "Industry", value: industryLabel },
        { label: "Client country", value: countryLabel },
        { label: "Suggested term", value: savedValue || terms },
      ],
      description:
        "This helps you decide whether the invoice should be due quickly or whether longer payment cycles are normal.",
      saveLabel: "Save due date suggestion",
      proposedFields: {
        invoiceDueDateSuggestion: savedValue || terms,
      },
    };
  }

  if (key === "payment_terms") {
    const terms = getIndustryRiskTone(industry);
    return {
      title: "Typical payment terms",
      subtitle: "Understand if this market usually pays fast or slowly.",
      rows: [
        { label: "Industry", value: industryLabel },
        { label: "Client market", value: countryLabel },
        { label: "Payment pattern", value: savedValue || terms },
      ],
      description:
        "The backend should turn the country + industry context into a practical payment expectation for this row.",
      saveLabel: "Save payment terms",
      proposedFields: {
        typicalPaymentTerms: savedValue || terms,
      },
    };
  }

  if (key === "risk_level") {
    const risk = getIndustryRiskTone(industry);
    return {
      title: "Risk level",
      subtitle: "Flag whether this client/work type needs stronger terms.",
      rows: [
        { label: "Client", value: cleanString(item?.clientName) || "Selected row" },
        { label: "Service", value: serviceName },
        { label: "Risk", value: savedValue || risk },
      ],
      description:
        "Use this before starting work to decide whether you need upfront payment, shorter milestones, or a tighter contract.",
      saveLabel: "Save risk level",
      proposedFields: {
        riskLevel: savedValue || risk,
      },
    };
  }

  if (key === "late_payment_probability") {
    const probability = getIndustryRiskTone(industry);
    return {
      title: "Late payment probability",
      subtitle: "Estimate whether this type of client may pay late.",
      rows: [
        { label: "Country", value: countryLabel },
        { label: "Industry", value: industryLabel },
        { label: "Probability", value: savedValue || probability },
      ],
      description:
        "Useful for deciding whether to use deposits, shorter due dates, or milestone payments.",
      saveLabel: "Save late payment probability",
      proposedFields: {
        latePaymentProbability: savedValue || probability,
      },
    };
  }

  if (key === "recommended_deposit") {
    const risk = getIndustryRiskTone(industry);
    const deposit = risk === "Higher risk" ? "50%" : risk === "Slower but more reliable" ? "30%" : "25%";
    return {
      title: "Recommended deposit %",
      subtitle: "Decide how much to ask upfront before starting work.",
      rows: [
        { label: "Risk", value: risk },
        { label: "Service", value: serviceName },
        { label: "Recommended deposit", value: savedValue || deposit },
      ],
      description:
        "For new clients, creative work, or high-risk work, Bantico should usually recommend stronger upfront payment.",
      saveLabel: "Save deposit recommendation",
      proposedFields: {
        recommendedDepositPercent: Number.parseInt((savedValue || deposit).replace(/[^0-9]/g, ""), 10) || 0,
        recommendedDepositDisplay: savedValue || deposit,
      },
    };
  }

  if (key === "contract_recommendation") {
    return {
      title: "Contract recommendation",
      subtitle: "Decide if this needs a formal contract or simple agreement.",
      rows: [
        { label: "Service", value: serviceName },
        { label: "Client market", value: countryLabel },
        { label: "Recommendation", value: savedValue || "Formal contract recommended" },
      ],
      description:
        "The backend should consider price, country, and service risk before saving the recommendation.",
      saveLabel: "Save contract recommendation",
      proposedFields: {
        contractRecommendation: savedValue || "Formal contract recommended",
      },
    };
  }

  if (key === "scope_creep_risk") {
    return {
      title: "Scope creep risk",
      subtitle: "Check whether this service is likely to expand beyond scope.",
      rows: [
        { label: "Service", value: serviceName },
        { label: "Industry", value: industryLabel },
        { label: "Risk", value: savedValue || "Medium" },
      ],
      description:
        "This helps you decide whether to define deliverables, limits, and out-of-scope fees more clearly.",
      saveLabel: "Save scope creep risk",
      proposedFields: {
        scopeCreepRisk: savedValue || "Medium",
      },
    };
  }

  if (key === "revision_limit") {
    return {
      title: "Recommended revision limit",
      subtitle: "Set a clean limit before the client starts asking for more.",
      rows: [
        { label: "Service", value: serviceName },
        { label: "Industry", value: industryLabel },
        { label: "Revision limit", value: savedValue || "1–2 revision rounds" },
      ],
      description:
        "Best used for creative, copy, design, strategy, or implementation work where clients can keep changing details.",
      saveLabel: "Save revision limit",
      proposedFields: {
        revisionLimit: savedValue || "1–2 revision rounds",
      },
    };
  }

  if (key === "payment_method") {
    return {
      title: "Best payment method",
      subtitle: "Pick the easiest payment method for this country/client.",
      rows: [
        { label: "Client country", value: countryLabel },
        { label: "Seller country", value: sellerCountry?.label || "Not set" },
        { label: "Recommendation", value: savedValue || "Stripe or bank transfer" },
      ],
      description:
        "This can help decide between Stripe, bank transfer, PayPal, or invoice-first payment depending on the market.",
      saveLabel: "Save payment method",
      proposedFields: {
        bestPaymentMethod: savedValue || "Stripe or bank transfer",
      },
    };
  }

  if (key === "language_timezone") {
    return {
      title: "Language / timezone",
      subtitle: "Plan calls and communication around the client market.",
      rows: [
        { label: "Client city", value: city || "Not set" },
        { label: "Client country", value: countryLabel },
        { label: "Guidance", value: savedValue || "Generate scheduling window" },
      ],
      description:
        "For example, if the client is in Tokyo and you are in Frankfurt, Bantico should suggest good call windows.",
      saveLabel: "Save language/timezone note",
      proposedFields: {
        languageTimezone: savedValue || "Generate scheduling window",
      },
    };
  }

  if (key === "protection") {
    const savedProtectionSummary = getSavedTextField(item, ["protectionSummary"]);
    const savedInsuranceSuggestion = getSavedTextField(item, [
      "insuranceSuggestion",
    ]);
    const savedLiabilityRiskLevel = getSavedTextField(item, [
      "liabilityRiskLevel",
    ]);
    const savedDepositRecommendation = getSavedTextField(item, [
      "depositRecommendation",
      "recommendedDepositDisplay",
    ]);
    const savedCancellationPolicy = getSavedTextField(item, [
      "cancellationPolicySuggestion",
    ]);
    const savedSafetyOrPropertyRiskNote = getSavedTextField(item, [
      "safetyOrPropertyRiskNote",
    ]);

    const protection = getProtectionProfile({
      serviceName,
      industry: industryLabel,
    });

    return {
      title: "Protection",
      subtitle:
        "Understand insurance, liability, contract, deposit, and safety considerations before starting this work.",
      rows: [
        { label: "Service", value: serviceName },
        { label: "Industry", value: industryLabel },
        {
          label: "Liability risk",
          value: savedLiabilityRiskLevel || protection.liabilityRiskLevel,
        },
        {
          label: "Insurance",
          value: savedInsuranceSuggestion || protection.insuranceSuggestion,
        },
      ],
      description:
        "Protection helps you understand what to consider before starting this work, such as insurance, liability, contract needs, deposit, cancellation terms, or safety risk. This is a planning note, not legal or insurance advice.",
      saveLabel: "Save protection enrichment",
      proposedFields: {
        protectionSummary:
          savedProtectionSummary || protection.protectionSummary,
        insuranceSuggestion:
          savedInsuranceSuggestion || protection.insuranceSuggestion,
        liabilityRiskLevel:
          savedLiabilityRiskLevel || protection.liabilityRiskLevel,
        contractRecommendation:
          getSavedTextField(item, ["contractRecommendation"]) ||
          protection.contractRecommendation,
        depositRecommendation:
          savedDepositRecommendation || protection.depositRecommendation,
        cancellationPolicySuggestion:
          savedCancellationPolicy || protection.cancellationPolicySuggestion,
        safetyOrPropertyRiskNote:
          savedSafetyOrPropertyRiskNote || protection.safetyOrPropertyRiskNote,
        protectionDisclaimer:
          "Planning estimate only. Not legal, tax, or insurance advice.",
      },
    };
  }

  return {
    title: "Cultural note",
    subtitle: "Add a short communication style note for this client.",
    rows: [
      { label: "Client country", value: countryLabel },
      { label: "Industry", value: industryLabel },
      { label: "Note", value: savedValue || "Generate communication note" },
    ],
    description:
      "This should stay practical and short, like whether to use a formal tone, be direct, or keep communication casual.",
    saveLabel: "Save cultural note",
    proposedFields: {
      culturalNote: savedValue || "Generate communication note",
    },
  };
}

function getSavedEnrichmentKeys(item: ClientWorkPanelItem | null) {
  const keys = new Set<EnrichmentKey>();

  if (getClientCountryLabelFromItem(item)) keys.add("client_country");
  if (getCityFromItem(item)) keys.add("client_city");
  if (getIndustryFromItem(item)) keys.add("industry");

  if (
    getSavedTaxPercent(item) ||
    getSavedTaxAmount(item) ||
    cleanString(item?.taxReserveDisplay)
  ) {
    keys.add("tax_reserve");
  }

  if (
    getSavedTakeHomeAmount(item) ||
    cleanString(item?.takeHomeEstimateDisplay)
  ) {
    keys.add("take_home");
  }

  ([
    "exchange_rate",
    "vat_gst",
    "invoice_due_date",
    "payment_terms",
    "risk_level",
    "late_payment_probability",
    "recommended_deposit",
    "contract_recommendation",
    "scope_creep_risk",
    "revision_limit",
    "payment_method",
    "language_timezone",
    "cultural_note",
    "protection",
  ] as EnrichmentKey[]).forEach((key) => {
    if (getSavedSmartEnrichmentValue(item, key)) keys.add(key);
  });

  return keys;
}

function getEnrichmentLabel(key: EnrichmentKey): string {
  return ENRICHMENT_ROWS.find((row) => row.key === key)?.label || key;
}

async function callClientWorkEnrichmentFunction({
  item,
  action,
  selectedClientCountryLabel,
  selectedCity,
  selectedIndustry,
  selectedSellerCountryLabel,
  currentPrice,
  currency,
  proposedFields = {},
}: {
  item: ClientWorkPanelItem | null;
  action: EnrichmentKey;
  selectedClientCountryLabel: string;
  selectedCity: string;
  selectedIndustry: string;
  selectedSellerCountryLabel: string;
  currentPrice: number;
  currency: string;
  proposedFields?: Record<string, unknown>;
}) {
  if (!item?.ownerUid || !item?.projectId || !item?.workId) {
    throw new Error("Select a client row before saving enrichment.");
  }

  const auth = getAuth(app);
  const user = auth.currentUser;

  if (!user) {
    throw new Error("You need to be logged in to enrich this row.");
  }

  const idToken = await user.getIdToken();

  const response = await fetch(ENRICH_CLIENT_WORK_DATA_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      action,

      columnKey: action,
      columnLabel: getEnrichmentLabel(action),
      saveAsColumn: true,

      ownerUidForReads: item.ownerUid,
      ownerUid: item.ownerUid,
      businessId: item.ownerUid,

      projectId: item.projectId,
      projectIdForReads: item.projectId,

      clientId: item.clientId || "",
      workId: item.workId,

      clientName: item.clientName || "",
      companyName: item.companyName || "",
      serviceName: item.activeWork || "",
      activeWork: item.activeWork || "",
      source: item.source || "",

      country: selectedClientCountryLabel || "",
      clientCountry: selectedClientCountryLabel || "",

      city: selectedCity || "",
      clientCity: selectedCity || "",

      sellerCountry: selectedSellerCountryLabel || "",
      industry: selectedIndustry || "",

      currentPrice,
      price: currentPrice,
      amount: currentPrice,
      currency,

      proposedFields,
      ...proposedFields,
    }),
  });

  let result: any = null;

  try {
    result = await response.json();
  } catch {
    result = null;
  }

  if (!response.ok) {
    throw new Error(result?.error || "Could not save enrichment.");
  }

  return result;
}

function CountryFlag({
  country,
  selected,
}: {
  country: CountryOption;
  selected?: boolean;
}) {
  const [imageFailed, setImageFailed] = React.useState(false);
  const flagSrc = country.flagSvgUrl || getCircleFlagUrl(country.id);
  const code = cleanString(country.id).slice(0, 2).toUpperCase();

  return (
    <span
      className={[
        "mr-1.5 inline-flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full ring-1",
        selected ? "bg-white/20 ring-white/35" : "bg-black/[0.04] ring-black/[0.06]",
      ].join(" ")}
      title={country.label}
    >
      {flagSrc && !imageFailed ? (
        <img
          src={flagSrc}
          alt={`${country.label} flag`}
          className="block h-full w-full object-cover"
          loading="lazy"
          onError={() => setImageFailed(true)}
        />
      ) : (
        <span className="text-[7px] font-bold leading-none text-[#777]">
          {code || "--"}
        </span>
      )}
    </span>
  );
}

function FieldPill({
  children,
  selected,
  disabled,
  startContent,
  onClick,
}: {
  children: React.ReactNode;
  selected?: boolean;
  disabled?: boolean;
  startContent?: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClick();
      }}
      className={[
        "inline-flex h-8 items-center justify-center rounded-full border px-3 text-[12px] font-medium transition",
        selected
          ? "border-[#4F3BF4] bg-[#4F3BF4] text-white shadow-[0_0_0_2px_rgba(79,59,244,0.12)]"
          : "border-black/[0.08] bg-white text-[#555] hover:border-black/[0.18] hover:text-[#111]",
        disabled ? "cursor-not-allowed opacity-45" : "",
      ].join(" ")}
    >
      {startContent}
      {children}
    </button>
  );
}

function CustomValueInput({
  label,
  value,
  placeholder,
  onChange,
}: {
  label: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="mt-4 block">
      <span className="mb-2 block text-[11px] font-semibold uppercase tracking-[0.14em] text-[#999]">
        {label}
      </span>

      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="h-10 w-full rounded-[10px] border border-black/[0.08] bg-white px-3 text-[13px] font-medium text-[#222] outline-none transition placeholder:text-[#AAA] focus:border-[#4F3BF4] focus:ring-2 focus:ring-[#4F3BF4]/10"
      />
    </label>
  );
}

function StickySearchInput({
  value,
  placeholder,
  onChange,
}: {
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="sticky top-0 z-30 -mx-4 mb-3 bg-white px-4 pb-3 pt-3">
      <div className="flex h-9 items-center gap-2 rounded-[10px] bg-[#F6F6F6] px-3 text-[#999] ring-1 ring-transparent transition focus-within:bg-white focus-within:ring-black/[0.08]">
        <Search className="h-4 w-4 shrink-0" strokeWidth={2} />

        <input
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          className="min-w-0 flex-1 bg-transparent text-[13px] font-medium text-[#222] outline-none placeholder:text-[#AAA]"
        />

        {value ? (
          <button
            type="button"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onChange("");
            }}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[#999] transition hover:bg-black/[0.06] hover:text-[#333]"
            aria-label="Clear search"
          >
            <X className="h-3.5 w-3.5" strokeWidth={2.2} />
          </button>
        ) : null}
      </div>

      <BlurEffect
        className="pointer-events-none absolute -bottom-5 left-0 right-0 h-5 bg-gradient-to-b from-white/80 to-transparent"
        intensity={70}
        position="top"
      />
    </div>
  );
}

function countryMatchesSearch(country: CountryOption, query: string): boolean {
  const search = normalizeCompare(query);

  if (!search) return true;

  return (
    normalizeCompare(country.label).includes(search) ||
    normalizeCompare(country.id).includes(search) ||
    normalizeCompare(country.currency).includes(search) ||
    (country.aliases || []).some((alias) =>
      normalizeCompare(alias).includes(search),
    )
  );
}

function PanelHeader({
  title,
  subtitle,
}: {
  title: string;
  subtitle: string;
}) {
  return (
    <div className="border-b border-black/[0.06] bg-white px-5 py-4">
      <div className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#999]">
        Enrich
      </div>

      <h2 className="mt-2 text-[18px] font-semibold tracking-tight text-[#111]">
        {title}
      </h2>

      <p className="mt-1 text-[13px] leading-5 text-[#666]">{subtitle}</p>
    </div>
  );
}



type CategoryVisualStyle = {
  background: string;
  iconBackground: string;
  text: string;
  border: string;
};

function getCategoryVisualStyle(tag?: string): CategoryVisualStyle {
  const normalized = cleanString(tag).toLowerCase();

  const palette: Record<string, CategoryVisualStyle> = {
    market: {
      background: "#EFBBA7",
      iconBackground: "#F8DDD2",
      text: "#3B2117",
      border: "rgba(59,33,23,0.10)",
    },
    context: {
      background: "#A7DDEE",
      iconBackground: "#D8F0F7",
      text: "#15323C",
      border: "rgba(21,50,60,0.10)",
    },
    ai: {
      background: "#B2E4B8",
      iconBackground: "#DEF4E1",
      text: "#17351B",
      border: "rgba(23,53,27,0.10)",
    },
    estimate: {
      background: "#BDE4DD",
      iconBackground: "#E0F4F0",
      text: "#173B35",
      border: "rgba(23,59,53,0.10)",
    },
    finance: {
      background: "#ECAFC6",
      iconBackground: "#F7D9E5",
      text: "#401B2A",
      border: "rgba(64,27,42,0.10)",
    },
    tax: {
      background: "#CBB0E0",
      iconBackground: "#E9DDF3",
      text: "#321E43",
      border: "rgba(50,30,67,0.10)",
    },
    risk: {
      background: "#F3D182",
      iconBackground: "#FAEBC5",
      text: "#3D2C08",
      border: "rgba(61,44,8,0.10)",
    },
    contract: {
      background: "#D5C4F3",
      iconBackground: "#EEE6FB",
      text: "#30204A",
      border: "rgba(48,32,74,0.10)",
    },
    practical: {
      background: "#CDE8A8",
      iconBackground: "#EAF6D7",
      text: "#26380F",
      border: "rgba(38,56,15,0.10)",
    },
    protection: {
      background: "#BDE4DD",
      iconBackground: "#E0F4F0",
      text: "#173B35",
      border: "rgba(23,59,53,0.10)",
    },
    comms: {
      background: "#B9CEF4",
      iconBackground: "#E4ECFB",
      text: "#1D2D4C",
      border: "rgba(29,45,76,0.10)",
    },
  };

  return (
    palette[normalized] || {
      background: "#EFEFEF",
      iconBackground: "#F7F7F7",
      text: "#333333",
      border: "rgba(0,0,0,0.08)",
    }
  );
}

function RowMetaChip({
  children,
  tag,
}: {
  children: React.ReactNode;
  tag?: string;
}) {
  const style = getCategoryVisualStyle(tag || String(children || ""));

  return (
    <span
      className="rounded-full rounded-full border border-zinc-200 px-2 py-0.5 text-[11px] font-semibold"
      style={{
      //  backgroundColor: style.background,
        
        color: style.text,
      }}
    >
      {children}
    </span>
  );
}

function EnrichmentRow({
  row,
  active,
  saved,
  onClick,
}: {
  row: (typeof ENRICHMENT_ROWS)[number];
  active: boolean;
  saved: boolean;
  onClick: () => void;
}) {
  const Icon = row.icon;
  const categoryStyle = getCategoryVisualStyle(row.tag);

  return (
    <button
      type="button"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClick();
      }}
      className={[
        "flex w-full items-center gap-3 border-b border-black/[0.06] bg-white px-4 py-3 text-left transition last:border-b-0 hover:bg-[#FAFAFA]",
        active ? "bg-[#FAFAFA]" : "",
      ].join(" ")}
    >
      <div
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px]"
        style={{
          backgroundColor: categoryStyle.iconBackground,
          color: categoryStyle.text,
        }}
      >
        <Icon className="h-4 w-4" strokeWidth={2} />
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="truncate text-[13px] font-semibold text-[#222]">
            {row.label}
          </p>

          {row.tag ? <RowMetaChip tag={row.tag}>{row.tag}</RowMetaChip> : null}

          {saved ? (
            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
              <Check className="h-3 w-3" strokeWidth={2.4} />
            </span>
          ) : null}
        </div>

        <p className="mt-0.5 truncate text-[12px] text-[#777]">
          {row.description}
        </p>
      </div>

      <ChevronRight className="h-4 w-4 shrink-0 text-[#AAA]" strokeWidth={2} />
    </button>
  );
}

function ContextLine({
  label,
  value,
}: {
  label: string;
  value?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-black/[0.06] px-4 py-3 last:border-b-0">
      <span className="text-[12px] font-medium text-[#888]">{label}</span>

      <span className="min-w-0 truncate text-right text-[12px] font-semibold text-[#222]">
        {value || "—"}
      </span>
    </div>
  );
}

function SaveButton({
  children,
  disabled,
  saving,
  onClick,
}: {
  children: React.ReactNode;
  disabled?: boolean;
  saving?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled || saving}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClick();
      }}
      className="inline-flex h-12 w-full items-center justify-center rounded-[8px] bg-[#4F3BF4] px-4 text-[13px] font-semibold text-white transition hover:bg-black/85 disabled:cursor-not-allowed disabled:opacity-45"
    >
      {saving ? "Saving…" : children}
    </button>
  );
}

function SelectionPanel({
  activeKey,
  item,
  selectedSellerCountryId,
  selectedClientCountryId,
  customClientCountry,
  selectedCity,
  selectedIndustry,
  savedKeys,
  savingKey,
  saveError,
  countryOptions,
  countryOptionsLoading,
  citySuggestions,
  citySuggestionsLoading,
  onSellerCountry,
  onClientCountry,
  onCustomClientCountry,
  onCity,
  onIndustry,
  onSave,
}: {
  activeKey: EnrichmentKey;
  item: ClientWorkPanelItem | null;
  selectedSellerCountryId: string;
  selectedClientCountryId: string;
  customClientCountry: string;
  selectedCity: string;
  selectedIndustry: string;
  savedKeys: Set<EnrichmentKey>;
  savingKey: EnrichmentKey | "";
  saveError: string;
  countryOptions: CountryOption[];
  countryOptionsLoading: boolean;
  citySuggestions: string[];
  citySuggestionsLoading: boolean;
  onSellerCountry: (id: string) => void;
  onClientCountry: (id: string) => void;
  onCustomClientCountry: (value: string) => void;
  onCity: (city: string) => void;
  onIndustry: (industry: string) => void;
  onSave: (key: EnrichmentKey) => void;
}) {
  const savedClientCountry = getCountryByLabel(
    getClientCountryLabelFromItem(item),
    countryOptions,
  );
  const savedSellerCountry = getCountryByLabel(
    getSellerCountryLabelFromItem(item),
    countryOptions,
  );
  const savedClientCountryLabel = getClientCountryLabelFromItem(item);

  const selectedClientCountry = getCountryById(
    selectedClientCountryId,
    countryOptions,
  );
  const selectedSellerCountry = getCountryById(
    selectedSellerCountryId,
    countryOptions,
  );

  const clientCountryLabel =
    cleanString(customClientCountry) ||
    selectedClientCountry?.label ||
    savedClientCountryLabel;

  const clientCountry =
    selectedClientCountry ||
    getCountryByLabel(clientCountryLabel, countryOptions) ||
    savedClientCountry;

  const sellerCountry = selectedSellerCountry || savedSellerCountry;

  const effectiveClientCountryId =
    selectedClientCountryId ||
    (clientCountry && sameText(clientCountry.label, clientCountryLabel)
      ? clientCountry.id
      : "");

  const effectiveSellerCountryId =
    selectedSellerCountryId || savedSellerCountry?.id || "";

  const effectiveCity = selectedCity || getCityFromItem(item);
  const effectiveIndustry = selectedIndustry || getIndustryFromItem(item);
  const hasSelectedRow = Boolean(item?.ownerUid && item?.projectId && item?.workId);
  const targetName = hasSelectedRow
    ? cleanString(item?.clientName) || "this row"
    : "a selected row";

  const amount = estimatePriceAmount(item);
  const currency = getItemCurrency(item, clientCountry);

  const estimatedTax = estimateTaxReserve({
    amount,
    sellerCountry,
  });

  const savedTaxPercent = getSavedTaxPercent(item);
  const savedTaxAmount = getSavedTaxAmount(item);
  const savedTakeHomeAmount = getSavedTakeHomeAmount(item);

  const displayTaxPercent = estimatedTax.percent || savedTaxPercent;
  const displayTaxAmount = estimatedTax.reserve || savedTaxAmount;
  const displayTakeHomeAmount = estimatedTax.takeHome || savedTakeHomeAmount;

  const canSaveCountry = Boolean(hasSelectedRow && clientCountryLabel);
  const canSaveCity = Boolean(hasSelectedRow && effectiveCity);
  const canSaveIndustry = Boolean(hasSelectedRow && effectiveIndustry);
  const canSaveTax = Boolean(hasSelectedRow && amount > 0 && sellerCountry);
  const canSaveTakeHome = Boolean(hasSelectedRow && amount > 0 && sellerCountry);
  const hasSavedPricing = savedKeys.has("pricing");

  const [clientCountrySearch, setClientCountrySearch] = React.useState("");
  const [sellerCountrySearch, setSellerCountrySearch] = React.useState("");
  const [citySuggestionSearch, setCitySuggestionSearch] = React.useState("");

  React.useEffect(() => {
    setClientCountrySearch("");
    setSellerCountrySearch("");
    setCitySuggestionSearch("");
  }, [activeKey]);

  const visibleClientCountryOptions = countryOptions.filter((country) =>
    countryMatchesSearch(country, clientCountrySearch),
  );
  const visibleSellerCountryOptions = countryOptions.filter((country) =>
    countryMatchesSearch(country, sellerCountrySearch),
  );
  const rawCitySuggestions = citySuggestions;
  const citySearch = normalizeCompare(citySuggestionSearch);
  const visibleCitySuggestions = rawCitySuggestions.filter((city) => {
    if (!citySearch) return true;
    return normalizeCompare(city).includes(citySearch);
  });

  if (activeKey === "client_country") {
    return (
      <div className="flex h-full flex-col">
        <PanelHeader
          title="Client country"
          subtitle={
            hasSelectedRow
              ? "Choose a suggestion or type a custom market. Only this selected row gets the value."
              : "Select a client row first. Without a selected row, Bantico will not save a value."
          }
        />

        <div className="flex-1 overflow-y-auto px-4 pb-4 pt-0">
          <StickySearchInput
            value={clientCountrySearch}
            placeholder="Search countries..."
            onChange={setClientCountrySearch}
          />

          <div className="flex flex-wrap gap-2">
            {countryOptionsLoading ? (
              <span className="text-[12px] font-medium text-[#888]">
                Loading countries…
              </span>
            ) : null}

            {!countryOptionsLoading && visibleClientCountryOptions.length === 0 ? (
              <span className="text-[12px] font-medium text-[#888]">
                No countries found. You can still type a custom country below.
              </span>
            ) : null}

            {visibleClientCountryOptions.map((country) => {
              const selected =
                country.id === effectiveClientCountryId &&
                !cleanString(customClientCountry);

              return (
                <FieldPill
                  key={country.id}
                  selected={selected}
                  startContent={
                    <CountryFlag country={country} selected={selected} />
                  }
                  onClick={() => onClientCountry(country.id)}
                >
                  {country.label}
                </FieldPill>
              );
            })}
          </div>

          <CustomValueInput
            label="Or enter custom country"
            value={customClientCountry}
            placeholder="e.g. Denmark"
            onChange={onCustomClientCountry}
          />

          <p className="mt-3 text-[12px] leading-5 text-[#777]">
            {hasSelectedRow ? (
              <>
                The column is created for everyone, but this value is saved only on{" "}
                <span className="font-semibold text-[#333]">{targetName}</span>.
              </>
            ) : (
              "No client row is selected. Click a client row first to save a value into that row."
            )}
          </p>
        </div>

        <div className="border-t border-black/[0.06] bg-white p-4">
          {saveError ? (
            <p className="mb-3 text-[12px] font-medium text-red-600">
              {saveError}
            </p>
          ) : null}

          <SaveButton
            disabled={!canSaveCountry}
            
            saving={savingKey === "client_country"}
            onClick={() => onSave("client_country")}
          >
            {hasSelectedRow ? `Save country for ${targetName}` : "Select a client row first"}
          </SaveButton>
        </div>
      </div>
    );
  }

  if (activeKey === "client_city") {
    return (
      <div className="flex h-full flex-col">
        <PanelHeader
          title="Client city / market"
          subtitle={
            hasSelectedRow
              ? "Choose a suggestion or type a custom city. Only this selected row gets the value."
              : "Select a client row first. Without a selected row, Bantico will not save a value."
          }
        />

        <div className="flex-1 overflow-y-auto px-4 pb-4 pt-0">
          <StickySearchInput
            value={citySuggestionSearch}
            placeholder="Search cities..."
            onChange={setCitySuggestionSearch}
          />

          {clientCountry || clientCountryLabel ? (
            <div className="space-y-3">
              {citySuggestionsLoading ? (
                <div className="rounded-[12px] bg-[#FAFAFA] p-4 text-[13px] text-[#666]">
                  Loading city suggestions…
                </div>
              ) : visibleCitySuggestions.length ? (
                <div className="flex flex-wrap gap-2 pb-24">
                  {visibleCitySuggestions.map((city) => (
                    <FieldPill
                      key={city}
                      selected={sameText(city, effectiveCity)}
                      onClick={() => onCity(city)}
                    >
                      {city}
                    </FieldPill>
                  ))}
                </div>
              ) : (
                <div className="rounded-[12px] bg-[#FAFAFA] p-4 text-[13px] text-[#666]">
                  No cities found for this country yet. You can still type a custom city below.
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-[12px] bg-[#FAFAFA] p-4 text-[13px] text-[#666]">
              Select a country for city suggestions, or type a custom city below.
            </div>
          )}

          <CustomValueInput
            label="Or enter custom city / market"
            value={effectiveCity}
            placeholder="e.g. Copenhagen"
            onChange={onCity}
          />

          <p className="mt-3 text-[12px] leading-5 text-[#777]">
            {hasSelectedRow ? (
              <>
                This updates only{" "}
                <span className="font-semibold text-[#333]">{targetName}</span>.
              </>
            ) : (
              "No client row is selected. Click a client row first to save a value into that row."
            )}
          </p>
        </div>

        <div className="border-t border-black/[0.06] bg-white p-4">
          {saveError ? (
            <p className="mb-3 text-[12px] font-medium text-red-600">
              {saveError}
            </p>
          ) : null}

          <SaveButton
            disabled={!canSaveCity}
            saving={savingKey === "client_city"}
            onClick={() => onSave("client_city")}
          >
            {hasSelectedRow ? `Save city for ${targetName}` : "Select a client row first"}
          </SaveButton>
        </div>
      </div>
    );
  }

  if (activeKey === "industry") {
    return (
      <div className="flex h-full flex-col">
        <PanelHeader
          title="Industry"
          subtitle={
            hasSelectedRow
              ? "Choose a suggestion or type a custom industry. Only this selected row gets the value."
              : "Select a client row first. Without a selected row, Bantico will not save a value."
          }
        />

        <div className="flex-1 overflow-y-auto p-4">
          <div className="flex flex-wrap gap-2">
            {INDUSTRY_OPTIONS.map((industry) => (
              <FieldPill
                key={industry.id}
                selected={sameText(industry.label, effectiveIndustry)}
                onClick={() => onIndustry(industry.label)}
              >
                {industry.label}
              </FieldPill>
            ))}
          </div>

          <CustomValueInput
            label="Or enter custom industry"
            value={effectiveIndustry}
            placeholder="e.g. B2B outbound agency"
            onChange={onIndustry}
          />

          <p className="mt-3 text-[12px] leading-5 text-[#777]">
            {hasSelectedRow ? (
              <>
                This updates only{" "}
                <span className="font-semibold text-[#333]">{targetName}</span>.
              </>
            ) : (
              "No client row is selected. Click a client row first to save a value into that row."
            )}
          </p>
        </div>

        <div className="border-t border-black/[0.06] bg-white p-4">
          {saveError ? (
            <p className="mb-3 text-[12px] font-medium text-red-600">
              {saveError}
            </p>
          ) : null}

          <SaveButton
            disabled={!canSaveIndustry}
            saving={savingKey === "industry"}
            onClick={() => onSave("industry")}
          >
            {hasSelectedRow ? `Save industry for ${targetName}` : "Select a client row first"}
          </SaveButton>
        </div>
      </div>
    );
  }

  if (activeKey === "tax_reserve") {
    return (
      <div className="flex h-full flex-col">
        <PanelHeader
          title="Tax reserve estimate"
          subtitle={
            hasSelectedRow
              ? "Select the seller country. Bantico saves tax percentage and amount into the selected row."
              : "Select a client row first. Without a selected row, Bantico will not save a value."
          }
        />

        <div className="flex-1 overflow-y-auto px-4 pb-4 pt-0">
          <StickySearchInput
            value={sellerCountrySearch}
            placeholder="Search seller country..."
            onChange={setSellerCountrySearch}
          />

          <p className="mb-3 mt-1 text-[12px] font-semibold uppercase tracking-[0.14em] text-[#999]">
            Seller country
          </p>

          <div className="flex flex-wrap gap-2">
            {countryOptionsLoading ? (
              <span className="text-[12px] font-medium text-[#888]">
                Loading countries…
              </span>
            ) : null}

            {!countryOptionsLoading && visibleSellerCountryOptions.length === 0 ? (
              <span className="text-[12px] font-medium text-[#888]">
                No countries found.
              </span>
            ) : null}

            {visibleSellerCountryOptions.map((country) => {
              const selected = country.id === effectiveSellerCountryId;

              return (
                <FieldPill
                  key={country.id}
                  selected={selected}
                  startContent={
                    <CountryFlag country={country} selected={selected} />
                  }
                  onClick={() => onSellerCountry(country.id)}
                >
                  {country.label}
                </FieldPill>
              );
            })}
          </div>

          <div className="mt-5 overflow-hidden rounded-[14px] border border-black/[0.06] bg-white">
            <ContextLine
              label="Base price"
              value={amount ? formatMoney(amount, currency) : "No price yet"}
            />
            <ContextLine
              label="Tax %"
              value={
                displayTaxPercent
                  ? `${displayTaxPercent}%`
                  : "Select seller country"
              }
            />
            <ContextLine
              label="Tax amount"
              value={
                displayTaxAmount
                  ? formatMoney(displayTaxAmount, currency)
                  : "Select seller country"
              }
            />
            <ContextLine
              label="Take-home"
              value={
                displayTakeHomeAmount
                  ? formatMoney(displayTakeHomeAmount, currency)
                  : "Select seller country"
              }
            />
          </div>

          <p className="mt-3 text-[12px] leading-5 text-[#777]">
            {hasSelectedRow ? (
              <>
                This estimate is saved only on{" "}
                <span className="font-semibold text-[#333]">{targetName}</span>.
              </>
            ) : (
              "No client row is selected. Click a client row first to save a value into that row."
            )}
          </p>
        </div>

        <div className="border-t border-black/[0.06] bg-white p-4">
          {saveError ? (
            <p className="mb-3 text-[12px] font-medium text-red-600">
              {saveError}
            </p>
          ) : null}

          <SaveButton
            disabled={!canSaveTax}
            saving={savingKey === "tax_reserve"}
            onClick={() => onSave("tax_reserve")}
          >
            {hasSelectedRow ? `Save tax estimate for ${targetName}` : "Select a client row first"}
          </SaveButton>
        </div>
      </div>
    );
  }

  if (activeKey === "take_home") {
    return (
      <div className="flex h-full flex-col">
        <PanelHeader
          title="Take-home estimate"
          subtitle={
            hasSelectedRow
              ? "Bantico saves the estimated take-home amount into the selected row."
              : "Select a client row first. Without a selected row, Bantico will not save a value."
          }
        />

        <div className="flex-1 overflow-y-auto p-4">
          <div className="overflow-hidden rounded-[14px] border border-black/[0.06] bg-white">
            <ContextLine
              label="Base price"
              value={amount ? formatMoney(amount, currency) : "No price yet"}
            />
            <ContextLine
              label="Tax amount"
              value={
                displayTaxAmount
                  ? formatMoney(displayTaxAmount, currency)
                  : "Select seller country"
              }
            />
            <ContextLine
              label="Estimated take-home"
              value={
                displayTakeHomeAmount
                  ? formatMoney(displayTakeHomeAmount, currency)
                  : "Select seller country"
              }
            />
          </div>

          <p className="mt-3 text-[12px] leading-5 text-[#777]">
            This is only a planning estimate. Real tax depends on your business
            setup, expenses, VAT rules, and accountant.
          </p>
        </div>

        <div className="border-t border-black/[0.06] bg-white p-4">
          {saveError ? (
            <p className="mb-3 text-[12px] font-medium text-red-600">
              {saveError}
            </p>
          ) : null}

          <SaveButton
            disabled={!canSaveTakeHome}
            saving={savingKey === "take_home"}
            onClick={() => onSave("take_home")}
          >
            {hasSelectedRow ? `Save take-home for ${targetName}` : "Select a client row first"}
          </SaveButton>
        </div>
      </div>
    );
  }

  if (isSmartEnrichmentKey(activeKey)) {
    const preview = getSmartInsightPreview({
      key: activeKey,
      item,
      clientCountryLabel,
      sellerCountry,
      city: effectiveCity,
      industry: effectiveIndustry,
      amount,
      currency,
    });

    return (
      <div className="flex h-full flex-col">
        <PanelHeader
          title={preview.title}
          subtitle={
            hasSelectedRow
              ? preview.subtitle
              : "Select a client row first. Without a selected row, Bantico will not save a value."
          }
        />

        <div className="flex-1 overflow-y-auto p-4">
          <div className="overflow-hidden rounded-[14px] border border-black/[0.06] bg-white">
            {preview.rows.map((row) => (
              <ContextLine key={row.label} label={row.label} value={row.value} />
            ))}
          </div>

          <div className="mt-4 rounded-[14px]  bg-[#FAFAFA] p-4">
            <p className="text-[13px] font-semibold text-[#111]">
              What Bantico will save
            </p>

            <p className="mt-1 text-[12px] leading-5 text-[#666]">
              {hasSelectedRow
                ? preview.description
                : "No client row is selected. Click a client row first to save this enrichment into that row."}
            </p>
          </div>

          {activeKey === "vat_gst" ? (
            <p className="mt-3 text-[12px] leading-5 text-[#777]">
              This is only planning help, not legal or tax advice.
            </p>
          ) : null}
        </div>

        <div className="border-t border-black/[0.06] bg-white p-4">
          {saveError ? (
            <p className="mb-3 text-[12px] font-medium text-red-600">
              {saveError}
            </p>
          ) : null}

          <SaveButton
            disabled={!hasSelectedRow}
            saving={savingKey === activeKey}
            onClick={() => onSave(activeKey)}
          >
            {hasSelectedRow
              ? `${preview.saveLabel} for ${targetName}`
              : "Select a client row first"}
          </SaveButton>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <PanelHeader
        title="Suggested pricing"
        subtitle={
          hasSelectedRow
            ? "Use row-specific country, city, and industry to improve AI pricing."
            : "Select a client row first before generating pricing."
        }
      />

      <div className="flex-1 overflow-y-auto p-4">
        <div className="overflow-hidden rounded-[14px] border border-black/[0.06] bg-white">
          <ContextLine label="Client country" value={clientCountryLabel} />
          <ContextLine label="Client city" value={effectiveCity} />
          <ContextLine label="Industry" value={effectiveIndustry} />
          <ContextLine
            label="Current price"
            value={amount ? formatMoney(amount, currency) : "No price yet"}
          />
        </div>

        <p className="mt-3 text-[12px] leading-5 text-[#777]">
          Pricing enrichment calls Bantico AI and saves exact price options only
          for <span className="font-semibold text-[#333]">{targetName}</span>.
        </p>
      </div>

      <div className="border-t border-black/[0.06] bg-white p-4">
        {saveError ? (
          <p className="mb-3 text-[12px] font-medium text-red-600">
            {saveError}
          </p>
        ) : null}

        <SaveButton
          disabled={!hasSelectedRow}
          saving={savingKey === "pricing"}
          onClick={() => onSave("pricing")}
        >
          {hasSavedPricing ? "Regenerate pricing for" : "Generate pricing for"}{" "}
          {targetName}
        </SaveButton>
      </div>
    </div>
  );
}

function EnrichmentToolsPanel({
  activeKey,
  savedKeys,
  onSelect,
  onClose,
}: {
  activeKey: EnrichmentKey | "";
  savedKeys: Set<EnrichmentKey>;
  onSelect: (key: EnrichmentKey) => void;
  onClose: () => void;
}) {
  const [toolSearch, setToolSearch] = React.useState("");
  const search = normalizeCompare(toolSearch);

  const visibleSearchRows = ENRICHMENT_ROWS.filter((row) => {
    if (!search) return true;

    return (
      normalizeCompare(row.label).includes(search) ||
      normalizeCompare(row.description).includes(search) ||
      normalizeCompare(row.tag).includes(search)
    );
  });

  const renderToolRow = (row: (typeof ENRICHMENT_ROWS)[number]) => (
    <EnrichmentRow
      key={row.key}
      row={row}
      active={row.key === activeKey}
      saved={savedKeys.has(row.key)}
      onClick={() => onSelect(row.key)}
    />
  );

  return (
    <div className="flex h-full flex-col bg-white">
      <div className="border-b border-black/[0.06] bg-white px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[14px] font-semibold text-[#111]">Tools</p>
            <p className="mt-0.5 truncate text-[12px] text-[#777]">
              Pick one enrichment first. Configure it in the next step.
            </p>
          </div>

          <button
            type="button"
            aria-label="Close enrichment tools"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onClose();
            }}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#F5F5F5] text-[#999] transition-colors hover:text-[#111]"
          >
            <AlignHorizontalSpaceAround size={16} strokeWidth={2.1} />
          </button>
        </div>

        <div className="mt-3 flex h-9 items-center gap-2 rounded-[10px] bg-[#F6F6F6] px-3 text-[#999] ring-1 ring-transparent transition focus-within:bg-white focus-within:ring-black/[0.08]">
          <Search className="h-4 w-4 shrink-0" strokeWidth={2} />

          <input
            value={toolSearch}
            onChange={(event) => setToolSearch(event.target.value)}
            placeholder="Search tools..."
            className="min-w-0 flex-1 bg-transparent text-[13px] font-medium text-[#222] outline-none placeholder:text-[#AAA]"
          />

          {toolSearch ? (
            <button
              type="button"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setToolSearch("");
              }}
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[#999] transition hover:bg-black/[0.06] hover:text-[#333]"
              aria-label="Clear tools search"
            >
              <X className="h-3.5 w-3.5" strokeWidth={2.2} />
            </button>
          ) : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pb-8 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
        {search ? (
          <div>
            {visibleSearchRows.length ? (
              visibleSearchRows.map(renderToolRow)
            ) : (
              <div className="px-4 py-8 text-center text-[13px] font-medium text-[#777]">
                No tools found.
              </div>
            )}
          </div>
        ) : (
          ENRICHMENT_TOOL_SECTIONS.map((section) => {
            const rows = getEnrichmentRowsForKeys(section.keys);
            if (!rows.length) return null;

            return (
              <div key={section.title} className="border-b border-black/[0.06] last:border-b-0">
                <div className="px-4 pb-2 pt-4">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#999]">
                    {section.title}
                  </p>
                  <p className="mt-1 line-clamp-2 text-[12px] leading-4 text-[#777]">
                    {section.description}
                  </p>
                </div>

                <div>{rows.map(renderToolRow)}</div>
              </div>
            );
          })
        )}
      </div>

      <div className="overflow-hidden">
        <BlurEffect
          className="pointer-events-none absolute bottom-0 left-0 right-0 h-12 bg-gradient-to-t from-white/20 to-transparent"
          intensity={100}
          position="bottom"
        />
      </div>
    </div>
  );
}


export default function EnrichmentPanel({
  open,
  item,
  onClose,
}: {
  open: boolean;
  item: ClientWorkPanelItem | null;
  onClose: () => void;
}) {
  const [activeKey, setActiveKey] =
    React.useState<EnrichmentKey>("client_country");
  const [toolModalOpen, setToolModalOpen] = React.useState(false);
  const [savedKeys, setSavedKeys] = React.useState<Set<EnrichmentKey>>(
    () => new Set()
  );
  const [savingKey, setSavingKey] = React.useState<EnrichmentKey | "">("");
  const [saveError, setSaveError] = React.useState("");
  const [liveItem, setLiveItem] = React.useState<ClientWorkPanelItem | null>(
    null
  );

  const [selectedClientCountryId, setSelectedClientCountryId] =
    React.useState("");
  const [customClientCountry, setCustomClientCountry] = React.useState("");
  const [selectedSellerCountryId, setSelectedSellerCountryId] =
    React.useState("");
  const [selectedCity, setSelectedCity] = React.useState("");
  const [selectedIndustry, setSelectedIndustry] = React.useState("");
  const [countryOptions, setCountryOptions] = React.useState<CountryOption[]>(
    () => mergeCountryOptions([]),
  );
  const [countryOptionsLoading, setCountryOptionsLoading] =
    React.useState(false);
  const [cityOptionsByCountry, setCityOptionsByCountry] = React.useState<
    Record<string, string[]>
  >({});
  const [citySuggestionsLoading, setCitySuggestionsLoading] =
    React.useState(false);

  const previousItemKeyRef = React.useRef("");
  const userTouchedRef = React.useRef({
    clientCountry: false,
    sellerCountry: false,
    city: false,
    industry: false,
  });

  const panelItem = liveItem || item;

  React.useEffect(() => {
    if (!open) {
      setToolModalOpen(false);
      setSaveError("");
      setSavingKey("");
    }
  }, [open]);

  function hydrateSelectionsFromItem(
    nextItem: ClientWorkPanelItem | null,
    options?: { force?: boolean }
  ) {
    const force = Boolean(options?.force);

    const clientCountryLabel = getClientCountryLabelFromItem(nextItem);
    const clientCountry = getCountryByLabel(clientCountryLabel, countryOptions);
    const sellerCountry = getCountryByLabel(
      getSellerCountryLabelFromItem(nextItem),
      countryOptions,
    );
    const city = getCityFromItem(nextItem);
    const industry = getIndustryFromItem(nextItem);

    if (force || !userTouchedRef.current.clientCountry) {
      setSelectedClientCountryId(clientCountry?.id || "");
      setCustomClientCountry(clientCountry ? "" : clientCountryLabel);
    }

    if (force || !userTouchedRef.current.sellerCountry) {
      setSelectedSellerCountryId(sellerCountry?.id || "");
    }

    if (force || !userTouchedRef.current.city) {
      setSelectedCity(city);
    }

    if (force || !userTouchedRef.current.industry) {
      setSelectedIndustry(industry);
    }
  }

  React.useEffect(() => {
    if (!open || !item?.ownerUid || !item?.projectId || !item?.workId) {
      setLiveItem(null);
      return;
    }

    const workRef = doc(
      db,
      "businesses",
      item.ownerUid,
      "Projects",
      item.projectId,
      "ClientWorks",
      item.workId
    );

    const unsubscribe = onSnapshot(
      workRef,
      (snapshot) => {
        if (!snapshot.exists()) {
          setLiveItem(item);
          return;
        }

        const firestoreData = snapshot.data() as Partial<ClientWorkPanelItem>;

        setLiveItem({
          ...item,
          ...firestoreData,
          id: item.id || firestoreData.id,
          workId: item.workId || firestoreData.workId,
          clientId: item.clientId || firestoreData.clientId,
          projectId: item.projectId || firestoreData.projectId,
          workspaceId: item.workspaceId || firestoreData.workspaceId,
          ownerUid: item.ownerUid || firestoreData.ownerUid,
        });
      },
      (error) => {
        console.error("[ClientWorkRightPanel] live row listener error:", error);
        setLiveItem(item);
      }
    );

    return () => unsubscribe();
  }, [
    open,
    item?.id,
    item?.workId,
    item?.clientId,
    item?.projectId,
    item?.ownerUid,
  ]);

  React.useEffect(() => {
    if (!open) return;

    let cancelled = false;

    setCountryOptionsLoading(true);

    fetchCountryOptionsFromApi()
      .then((countries) => {
        if (!cancelled) setCountryOptions(countries);
      })
      .catch((error) => {
        console.error("[ClientWorkRightPanel] country API failed:", error);
        if (!cancelled) setCountryOptions(mergeCountryOptions([]));
      })
      .finally(() => {
        if (!cancelled) setCountryOptionsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open]);

  const selectedClientCountryForCities =
    getCountryById(selectedClientCountryId, countryOptions) ||
    getCountryByLabel(customClientCountry, countryOptions) ||
    getCountryByLabel(getClientCountryLabelFromItem(panelItem), countryOptions);

  const selectedClientCountryForCitiesLabel =
    cleanString(customClientCountry) ||
    selectedClientCountryForCities?.label ||
    getClientCountryLabelFromItem(panelItem);

  const selectedClientCountryCitiesCacheKey = normalizeCompare(
    selectedClientCountryForCitiesLabel,
  );

  const loadedCitySuggestions =
    cityOptionsByCountry[selectedClientCountryCitiesCacheKey];
  const citySuggestions = Array.isArray(loadedCitySuggestions)
    ? loadedCitySuggestions
    : [];

  React.useEffect(() => {
    if (!open) return;

    const countryLabel = selectedClientCountryForCitiesLabel;
    const cacheKey = selectedClientCountryCitiesCacheKey;

    if (!countryLabel || !cacheKey || cityOptionsByCountry[cacheKey]) return;

    let cancelled = false;

    setCitySuggestionsLoading(true);

    fetchCitiesForCountry(countryLabel)
      .then((cities) => {
        if (cancelled) return;

        setCityOptionsByCountry((previous) => ({
          ...previous,
          [cacheKey]: cities,
        }));
      })
      .catch((error) => {
        console.error("[ClientWorkRightPanel] cities API failed:", error);
        if (cancelled) return;

        setCityOptionsByCountry((previous) => ({
          ...previous,
          [cacheKey]: selectedClientCountryForCities?.cities || [],
        }));
      })
      .finally(() => {
        if (!cancelled) setCitySuggestionsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    open,
    activeKey,
    selectedClientCountryForCitiesLabel,
    selectedClientCountryCitiesCacheKey,
    selectedClientCountryForCities?.id,
    cityOptionsByCountry,
  ]);

  React.useEffect(() => {
    if (!open) return;

    const itemKey = `${item?.id || ""}:${item?.workId || ""}:${
      item?.clientId || ""
    }`;

    const isNewItem = previousItemKeyRef.current !== itemKey;

    if (isNewItem) {
      previousItemKeyRef.current = itemKey;
      userTouchedRef.current = {
        clientCountry: false,
        sellerCountry: false,
        city: false,
        industry: false,
      };

      setSaveError("");
      setSavingKey("");
      setToolModalOpen(false);
      setActiveKey("client_country");
      hydrateSelectionsFromItem(panelItem, { force: true });
      setSavedKeys(getSavedEnrichmentKeys(panelItem));
      return;
    }

    hydrateSelectionsFromItem(panelItem, { force: false });

    setSavedKeys((previous) => {
      const next = new Set<EnrichmentKey>();
      const firebaseSavedKeys = getSavedEnrichmentKeys(panelItem);

      firebaseSavedKeys.forEach((key) => next.add(key));
      previous.forEach((key) => next.add(key));

      return next;
    });
  }, [
    open,
    item?.id,
    item?.workId,
    item?.clientId,
    panelItem?.country,
    panelItem?.clientCountry,
    panelItem?.market,
    panelItem?.city,
    panelItem?.clientCity,
    panelItem?.sellerCountry,
    panelItem?.industry,
    panelItem?.selectedPricingAmount,
    panelItem?.selectedPricingDisplay,
    panelItem?.recommendedStartingPrice,
    panelItem?.suggestedPriceLow,
    panelItem?.suggestedPriceHigh,
    panelItem?.price,
    panelItem?.amount,
    panelItem?.revenueAmount,
    panelItem?.monthlyRevenue,
    panelItem?.totalRevenue,
    panelItem?.priceLabel,
    panelItem?.paymentPriceLabel,
    panelItem?.paymentAmountCents,
    panelItem?.revenueDisplay,
    panelItem?.taxReservePercent,
    panelItem?.taxReserveAmount,
    panelItem?.taxReserveDisplay,
    panelItem?.takeHomeEstimateAmount,
    panelItem?.takeHomeEstimateDisplay,
    panelItem?.exchangeRateDisplay,
    panelItem?.convertedAmountDisplay,
    panelItem?.vatGstObligation,
    panelItem?.vatGstNote,
    panelItem?.invoiceDueDateSuggestion,
    panelItem?.typicalPaymentTerms,
    panelItem?.riskLevel,
    panelItem?.riskReason,
    panelItem?.latePaymentProbability,
    panelItem?.recommendedDepositPercent,
    panelItem?.recommendedDepositDisplay,
    panelItem?.contractRecommendation,
    panelItem?.scopeCreepRisk,
    panelItem?.revisionLimit,
    panelItem?.bestPaymentMethod,
    panelItem?.languageTimezone,
    panelItem?.culturalNote,
    panelItem?.protectionSummary,
    panelItem?.insuranceSuggestion,
    panelItem?.liabilityRiskLevel,
    panelItem?.depositRecommendation,
    panelItem?.cancellationPolicySuggestion,
    panelItem?.safetyOrPropertyRiskNote,
    panelItem?.protectionDisclaimer,
  ]);

  async function handleSave(key: EnrichmentKey) {
    setSaveError("");

    try {
      setSavingKey(key);

      const savedClientCountryLabel = getClientCountryLabelFromItem(panelItem);
      const savedClientCountry = getCountryByLabel(
        savedClientCountryLabel,
        countryOptions,
      );
      const savedSellerCountry = getCountryByLabel(
        getSellerCountryLabelFromItem(panelItem),
        countryOptions,
      );

      const selectedClientCountry = getCountryById(
        selectedClientCountryId,
        countryOptions,
      );
      const clientCountryLabel =
        cleanString(customClientCountry) ||
        selectedClientCountry?.label ||
        savedClientCountryLabel;

      const clientCountry =
        selectedClientCountry ||
        getCountryByLabel(clientCountryLabel, countryOptions) ||
        savedClientCountry;

      const sellerCountry =
        getCountryById(selectedSellerCountryId, countryOptions) || savedSellerCountry;
      const sellerCountryLabel =
        sellerCountry?.label || getSellerCountryLabelFromItem(panelItem);

      const effectiveCity = selectedCity || getCityFromItem(panelItem);
      const effectiveIndustry =
        selectedIndustry || getIndustryFromItem(panelItem);

      const amount = estimatePriceAmount(panelItem);
      const currency = getItemCurrency(panelItem, clientCountry);

      if (key === "client_country" && !clientCountryLabel) {
        throw new Error("Select or enter a client country first.");
      }

      if (key === "client_city" && !effectiveCity) {
        throw new Error("Select or enter a client city first.");
      }

      if (key === "industry" && !effectiveIndustry) {
        throw new Error("Select or enter an industry first.");
      }

      if (key === "tax_reserve" || key === "take_home") {
        if (!sellerCountry) throw new Error("Select a seller country first.");
        if (!amount) throw new Error("Generate or select a price first.");
      }

      if (isSmartEnrichmentKey(key) && !panelItem?.workId) {
        throw new Error("Select a client row before saving this enrichment.");
      }

      const proposedFields = isSmartEnrichmentKey(key)
        ? getSmartInsightPreview({
            key,
            item: panelItem,
            clientCountryLabel,
            sellerCountry,
            city: effectiveCity,
            industry: effectiveIndustry,
            amount,
            currency,
          }).proposedFields
        : {};

      await callClientWorkEnrichmentFunction({
        item: panelItem,
        action: key,
        selectedClientCountryLabel: clientCountryLabel,
        selectedCity: effectiveCity,
        selectedIndustry: effectiveIndustry,
        selectedSellerCountryLabel: sellerCountryLabel,
        currentPrice: amount,
        currency,
        proposedFields,
      });

      setSavedKeys((previous) => {
        const next = new Set(previous);
        next.add(key);
        return next;
      });

      setToolModalOpen(false);
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : "Could not save enrichment."
      );
    } finally {
      setSavingKey("");
    }
  }

  function handleSelectTool(key: EnrichmentKey) {
    setActiveKey(key);
    setSaveError("");
    setToolModalOpen(true);
  }

  function handleCloseToolModal() {
    if (savingKey) return;

    setToolModalOpen(false);
    setSaveError("");
  }

  function handleClosePanel() {
    setToolModalOpen(false);
    setSaveError("");
    onClose();
  }

  return (
    <AnimatePresence>
      {open ? (
        <>
          <motion.button
            type="button"
            aria-label="Close enrichment panel backdrop"
            className="fixed inset-0 z-40 hidden bg-transparent md:block"
            onClick={handleClosePanel}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          />

          <motion.div
            className="fixed bottom-0 right-0 top-0 z-50 flex w-full max-w-[390px] overflow-hidden bg-[#eeecec] shadow-[-20px_0_60px_rgba(0,0,0,0.08)] sm:bottom-[8px] sm:right-[8px] sm:top-[8px] sm:rounded-[15px]"
            initial={{ x: 440, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 440, opacity: 0 }}
            transition={PANEL_TRANSITION}
          >
            <aside className="relative h-full min-w-0 flex-1 overflow-hidden rounded-[15px] bg-white">
              <EnrichmentToolsPanel
                activeKey={toolModalOpen ? activeKey : ""}
                savedKeys={savedKeys}
                onSelect={handleSelectTool}
                onClose={handleClosePanel}
              />
            </aside>
          </motion.div>

          <AnimatePresence>
            {toolModalOpen ? (
              <motion.div
                className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={handleCloseToolModal}
              >
                <motion.div
                  role="dialog"
                  aria-modal="true"
                  className="relative h-[min(780px,calc(100vh-56px))] w-full max-w-[720px] overflow-hidden rounded-[18px] bg-white shadow-[0_24px_80px_rgba(0,0,0,0.24)]"
                  initial={{ y: 18, scale: 0.985, opacity: 0 }}
                  animate={{ y: 0, scale: 1, opacity: 1 }}
                  exit={{ y: 18, scale: 0.985, opacity: 0 }}
                  transition={PANEL_TRANSITION}
                  onClick={(event) => event.stopPropagation()}
                >
                  <button
                    type="button"
                    aria-label="Close selected enrichment tool"
                    onClick={handleCloseToolModal}
                    className="absolute right-4 top-4 z-20 flex h-8 w-8 items-center justify-center rounded-full bg-[#F5F5F5] text-[#999] transition-colors hover:text-[#111] disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={Boolean(savingKey)}
                  >
                    <X className="h-4 w-4" strokeWidth={2.2} />
                  </button>

                  <SelectionPanel
                    activeKey={activeKey}
                    item={panelItem}
                    selectedSellerCountryId={selectedSellerCountryId}
                    selectedClientCountryId={selectedClientCountryId}
                    customClientCountry={customClientCountry}
                    selectedCity={selectedCity}
                    selectedIndustry={selectedIndustry}
                    savedKeys={savedKeys}
                    savingKey={savingKey}
                    saveError={saveError}
                    countryOptions={countryOptions}
                    countryOptionsLoading={countryOptionsLoading}
                    citySuggestions={citySuggestions}
                    citySuggestionsLoading={citySuggestionsLoading}
                    onSellerCountry={(id) => {
                      userTouchedRef.current.sellerCountry = true;
                      setSelectedSellerCountryId(id);
                    }}
                    onClientCountry={(id) => {
                      userTouchedRef.current.clientCountry = true;
                      setSelectedClientCountryId(id);
                      setCustomClientCountry("");

                      if (selectedCity) {
                        userTouchedRef.current.city = true;
                        setSelectedCity("");
                      }
                    }}
                    onCustomClientCountry={(value) => {
                      userTouchedRef.current.clientCountry = true;
                      setCustomClientCountry(value);
                      setSelectedClientCountryId("");

                      if (selectedCity) {
                        userTouchedRef.current.city = true;
                        setSelectedCity("");
                      }
                    }}
                    onCity={(city) => {
                      userTouchedRef.current.city = true;
                      setSelectedCity(city);
                    }}
                    onIndustry={(industry) => {
                      userTouchedRef.current.industry = true;
                      setSelectedIndustry(industry);
                    }}
                    onSave={handleSave}
                  />
                </motion.div>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </>
      ) : null}
    </AnimatePresence>
  );
}