import { NextRequest, NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { FieldValue, type DocumentReference } from "firebase-admin/firestore";
import crypto from "crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FALLBACK_REDIRECT = "https://bantico.com";

const VISITOR_COOKIE = "bantico_vid";
const SESSION_COOKIE = "bantico_sid";
const LAST_CLICK_COOKIE = "bantico_last_click";

const VISITOR_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;
const SESSION_COOKIE_MAX_AGE = 60 * 60 * 24;
const SESSION_TIMEOUT_MS = 30 * 60 * 1000;
const CLICK_DEDUPE_MS = 5 * 60 * 1000;

const SECURE_COOKIES = process.env.NODE_ENV === "production";

type TrackingLinkDoc = {
  destination?: string;
  destinationUrl?: string;
  platform?: string;
  source?: string;
  sourcePlatform?: string;
  sourceSlug?: string;
  name?: string;
  label?: string;
  linkName?: string;
  linkSlug?: string;
  variant?: string;
  campaign?: string;
  campaignId?: string;
  campaignName?: string;
  context?: string;
  content?: string;
  placement?: string;
  medium?: string;
  term?: string;
  leadId?: string;
  targetId?: string;
  entityType?: string;
};

type CampaignDoc = {
  id?: string;
  name?: string;
  source?: string;
  medium?: string;
  content?: string;
  term?: string;
  linkName?: string;
  linkSlug?: string;
  linkUrl?: string;
  destinationUrl?: string;
  destination?: string;
  sourcePlatform?: string;
  sourceSlug?: string;
  placement?: string;
  leadId?: string;
  targetId?: string;
};

type ResolvedTrackingTarget = {
  kind: "trackingLink" | "campaign" | "target";
  entityRef: DocumentReference;
  entityId: string;
  data: TrackingLinkDoc | CampaignDoc;
  destination: string;
  sourcePlatform: string;
  sourceSlug: string;
  linkName: string;
  campaignId: string;
  campaignName: string;
  context: string;
  placement: string;
  utmMedium: string;
  utmTerm: string;
  variant: string;
  leadId: string;
  targetId: string;
  trackingType: "open_campaign" | "targeted_campaign" | "tracked_link";
  parentCampaignRef: DocumentReference | null;
};

type ResolvedProjectTarget = {
  projectId: string;
  projectRef: DocumentReference;
  target: ResolvedTrackingTarget;
};

type SessionCookie = {
  id: string;
  startedAt: number;
  lastActive: number;
};

type LastClickCookie = {
  slug: string;
  ts: number;
};

type GeoData = {
  city: string;
  country: string;
  countryCode: string;
  region: string;
  regionCode: string;
  state: string;
  stateCode: string;
  lat: number | null;
  lng: number | null;
  geoBackfillSource: string | null;
};

type CompanyData = {
  companyName: string;
  companyDomain: string;
  companyType: string;
};

function cleanString(value: unknown) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value).trim();
  return "";
}

function safeDecode(value: unknown) {
  const raw = cleanString(value);
  if (!raw) return "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function getDevice(ua: string) {
  const lower = ua.toLowerCase();
  if (/tablet|ipad|playbook|silk/i.test(lower)) return "tablet";
  if (/mobile|iphone|ipod|android|blackberry|mini|windows\sce|palm/i.test(lower)) return "mobile";
  return "desktop";
}

function getBrowser(ua: string) {
  if (ua.includes("Edg")) return "Edge";
  if (ua.includes("Firefox")) return "Firefox";
  if (ua.includes("CriOS")) return "Chrome";
  if (ua.includes("Chrome") && !ua.includes("Edg")) return "Chrome";
  if (ua.includes("Safari") && !ua.includes("Chrome")) return "Safari";
  return "Other";
}

function getLanguage(req: NextRequest) {
  return req.headers.get("accept-language")?.split(",")[0] || "unknown";
}

function getIP(req: NextRequest) {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return req.headers.get("x-real-ip") || "0.0.0.0";
}

function hashString(value: string) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function buildFingerprint(req: NextRequest) {
  const ua = req.headers.get("user-agent") || "";
  const language = getLanguage(req);
  const ip = getIP(req);
  return `fp_${hashString(`${ip}|${ua}|${language}`).slice(0, 24)}`;
}

function parseJsonCookie<T>(value?: string | null): T | null {
  if (!value) return null;
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

function buildSession(existing?: Partial<SessionCookie> | null) {
  const now = Date.now();
  if (existing?.id && typeof existing.lastActive === "number" && now - existing.lastActive < SESSION_TIMEOUT_MS) {
    return { session: { id: existing.id, startedAt: existing.startedAt || now, lastActive: now }, isNewSession: false };
  }
  return { session: { id: crypto.randomUUID(), startedAt: now, lastActive: now }, isNewSession: true };
}

function shouldIgnoreBotLikeTraffic(ua: string) {
  if (!ua.trim()) return true;
  return /bot|crawl|spider|preview|facebookexternalhit|slackbot|discordbot|telegrambot|linkedinbot|twitterbot|embedly|quora link preview|googlebot|bingbot/i.test(ua);
}

function normalizeDestinationUrl(destination: string) {
  const value = destination.trim();
  if (!value) return "";
  const withProtocol = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  const url = new URL(withProtocol);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Invalid destination protocol.");
  return url.toString();
}

function mergeUrlParams(destination: string, params: Record<string, string | undefined>) {
  const url = new URL(normalizeDestinationUrl(destination));
  for (const [key, value] of Object.entries(params)) {
    if (!value) continue;
    if (!url.searchParams.has(key)) url.searchParams.set(key, value);
  }
  return url.toString();
}

function toNumberOrNull(value: string | null) {
  if (!value) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function normalizeGeoString(value: string | null) {
  if (!value) return "";
  let result = value.trim();
  for (let i = 0; i < 3; i++) {
    try {
      const replaced = result.replace(/\+/g, " ");
      const decoded = decodeURIComponent(replaced);
      if (decoded === result) break;
      result = decoded;
    } catch { break; }
  }
  return result.replace(/%20/g, " ").replace(/\s+/g, " ").trim();
}

function getCountryNameFromCode(code: string) {
  const normalized = String(code || "").trim().toUpperCase();
  if (!normalized) return "";
  try {
    const displayNames = new Intl.DisplayNames(["en"], { type: "region" });
    const fullName = displayNames.of(normalized) || "";
    if (fullName && fullName.toUpperCase() !== normalized) return fullName;
  } catch {}
  return "";
}

function emptyGeo(): GeoData {
  return { city: "", country: "", countryCode: "", region: "", regionCode: "", state: "", stateCode: "", lat: null, lng: null, geoBackfillSource: null };
}

function getGeoFromHeaders(req: NextRequest): GeoData {
  const countryCode = normalizeGeoString(req.headers.get("x-vercel-ip-country") || req.headers.get("cf-ipcountry") || "").toUpperCase();
  const regionCode = normalizeGeoString(req.headers.get("x-vercel-ip-country-region") || req.headers.get("x-vercel-ip-region") || "").toUpperCase();
  const city = normalizeGeoString(req.headers.get("x-vercel-ip-city") || req.headers.get("x-vercel-ip-city-name") || "");
  const lat = toNumberOrNull(req.headers.get("x-vercel-ip-latitude")) ?? toNumberOrNull(req.headers.get("x-vercel-ip-lat"));
  const lng = toNumberOrNull(req.headers.get("x-vercel-ip-longitude")) ?? toNumberOrNull(req.headers.get("x-vercel-ip-lng"));
  if (!countryCode && !regionCode && !city && lat == null && lng == null) return emptyGeo();
  const countryName = getCountryNameFromCode(countryCode);
  return { city, country: countryName || countryCode, countryCode, region: "", regionCode, state: "", stateCode: regionCode, lat, lng, geoBackfillSource: "vercel-headers" };
}

async function fetchGeoFromIp(ip: string): Promise<GeoData> {
  if (!ip || ip === "0.0.0.0") return emptyGeo();
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1200);
    const res = await fetch(`https://ipapi.co/${ip}/json/`, { signal: controller.signal, cache: "no-store" });
    clearTimeout(timeout);
    if (!res.ok) return emptyGeo();
    const geo = await res.json() as { city?: string; country_name?: string; country?: string; region?: string; region_code?: string; latitude?: number; longitude?: number };
    return {
      city: normalizeGeoString(geo.city || ""),
      country: normalizeGeoString(geo.country_name || geo.country || ""),
      countryCode: normalizeGeoString(geo.country || "").toUpperCase(),
      region: normalizeGeoString(geo.region || ""),
      regionCode: normalizeGeoString(geo.region_code || "").toUpperCase(),
      state: normalizeGeoString(geo.region || ""),
      stateCode: normalizeGeoString(geo.region_code || "").toUpperCase(),
      lat: typeof geo.latitude === "number" ? geo.latitude : null,
      lng: typeof geo.longitude === "number" ? geo.longitude : null,
      geoBackfillSource: geo.country || geo.city || geo.region ? "ipapi" : null,
    };
  } catch { return emptyGeo(); }
}

function hasGeo(geo: GeoData) {
  return !!(geo.city || geo.country || geo.countryCode || geo.region || geo.regionCode || geo.state || geo.stateCode || geo.lat != null || geo.lng != null);
}

function buildGeoWriteFields(geo: GeoData): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  if (geo.city) fields.city = geo.city;
  if (geo.country) fields.country = geo.country;
  if (geo.countryCode) fields.countryCode = geo.countryCode;
  if (geo.region) fields.region = geo.region;
  if (geo.regionCode) fields.regionCode = geo.regionCode;
  if (geo.state) fields.state = geo.state;
  if (geo.stateCode) fields.stateCode = geo.stateCode;
  if (geo.lat != null) fields.lat = geo.lat;
  if (geo.lng != null) fields.lng = geo.lng;
  return fields;
}

// ── Company from IP (IPinfo) ──────────────────────────────────────────────────
//
// Detects which company is behind the visitor's IP using IPinfo.io.
// Free tier: `org` field = "AS15169 Google LLC" — strips the ASN prefix.
// Core tier ($49/mo): structured `company.name`, `company.domain`, `company.type`.
// Set IPINFO_TOKEN in your Vercel environment variables.
//
// Only useful for orgs with their own IP ranges (large corps, Fortune 500).
// ISP/residential/telecom names are filtered out — not actionable for GTM reps.

async function resolveCompany(ip: string): Promise<CompanyData> {
  const token = process.env.IPINFO_TOKEN;

  if (!token || !ip || ip === "0.0.0.0" || ip === "127.0.0.1" || ip.startsWith("::")) {
    return { companyName: "", companyDomain: "", companyType: "" };
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2500);

    const res = await fetch(`https://ipinfo.io/${ip}/json?token=${token}`, {
      signal: controller.signal,
      cache: "no-store",
    });

    clearTimeout(timeout);

    if (!res.ok) return { companyName: "", companyDomain: "", companyType: "" };

    const data = await res.json() as {
      org?: string;
      company?: { name?: string; domain?: string; type?: string };
    };

    let companyName = "";
    let companyDomain = "";
    let companyType = "";

    // Core tier: structured company object
    if (data.company) {
      companyName = cleanString(data.company.name);
      companyDomain = cleanString(data.company.domain);
      companyType = cleanString(data.company.type);
    }

    // Free tier: org field "AS15169 Google LLC" — strip ASN prefix
    if (!companyName && data.org) {
      companyName = cleanString(data.org).replace(/^AS\d+\s+/, "").trim();
    }

    // Filter out ISPs, telecoms, hosting — not useful for GTM reps
    const isIsp = companyType === "isp" || companyType === "hosting" || companyType === "education";
    const genericTerms = ["telecom", "telecommunications", "broadband", "internet", "fiber", "cable", "wireless", "mobile", "network", "communications", "service provider"];
    const isGenericIsp = genericTerms.some((term) => companyName.toLowerCase().includes(term));

    if (isIsp || isGenericIsp) {
      return { companyName: "", companyDomain: "", companyType: companyType || "" };
    }

    return { companyName, companyDomain, companyType };
  } catch {
    return { companyName: "", companyDomain: "", companyType: "" };
  }
}

function buildCompanyWriteFields(company: CompanyData): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  if (company.companyName) fields.companyName = company.companyName;
  if (company.companyDomain) fields.companyDomain = company.companyDomain;
  if (company.companyType) fields.companyType = company.companyType;
  return fields;
}

function mapCampaignSourceToPlatform(source: string) {
  const normalized = source.trim().toLowerCase();
  if (!normalized) return "direct";
  if (normalized === "reddit") return "reddit";
  if (normalized === "instagram") return "instagram";
  if (normalized === "tiktok") return "tiktok";
  if (normalized === "youtube") return "youtube";
  if (normalized === "facebook") return "facebook";
  if (normalized === "x" || normalized === "twitter") return "twitter";
  if (normalized === "linkedin") return "linkedin";
  if (normalized === "email") return "email";
  if (normalized === "whatsapp") return "whatsapp";
  if (normalized === "discord") return "discord";
  if (normalized === "slack") return "slack";
  return normalized;
}

function getRequestedProjectId(req: NextRequest) {
  return (req.nextUrl.searchParams.get("projectId") || req.nextUrl.searchParams.get("project_id") || req.nextUrl.searchParams.get("project") || "").trim();
}

function getRequestedLeadId(req: NextRequest) {
  return (req.nextUrl.searchParams.get("leadId") || req.nextUrl.searchParams.get("lead_id") || req.nextUrl.searchParams.get("targetId") || req.nextUrl.searchParams.get("target_id") || req.nextUrl.searchParams.get("bnt_lead_id") || req.nextUrl.searchParams.get("bnt_target_id") || "").trim();
}

function resolveTrackingType(params: { isTargetLink: boolean; kind: "trackingLink" | "campaign" | "target" }) {
  if (params.isTargetLink || params.kind === "target") return "targeted_campaign";
  if (params.kind === "trackingLink") return "tracked_link";
  return "open_campaign";
}

async function resolveTrackingTarget(projectRef: DocumentReference, slug: string): Promise<ResolvedTrackingTarget | null> {
  const tlRef = projectRef.collection("TrackingLinks").doc(slug);
  const tlSnap = await tlRef.get();

  if (tlSnap.exists) {
    const tl = (tlSnap.data() || {}) as TrackingLinkDoc;
    const destination = cleanString(tl.destinationUrl || tl.destination);
    if (destination) {
      const isTargetLink = cleanString(tl.entityType).toLowerCase() === "target";
      const campaignId = cleanString(tl.campaignId);
      const targetId = cleanString(tl.targetId || tl.leadId);
      let entityRef: DocumentReference;
      let parentCampaignRef: DocumentReference | null = null;
      let kind: "campaign" | "target" | "trackingLink" = "trackingLink";
      let entityId = slug;
      if (isTargetLink && campaignId && targetId) {
        kind = "target"; entityId = targetId;
        entityRef = projectRef.collection("Campaigns").doc(campaignId).collection("Targets").doc(targetId);
        parentCampaignRef = projectRef.collection("Campaigns").doc(campaignId);
      } else if (campaignId) {
        kind = "campaign"; entityId = campaignId;
        entityRef = projectRef.collection("Campaigns").doc(campaignId);
      } else {
        kind = "trackingLink"; entityId = slug; entityRef = tlRef;
      }
      const sourcePlatform = cleanString(tl.sourcePlatform) || mapCampaignSourceToPlatform(cleanString(tl.source || tl.platform));
      const sourceSlug = cleanString(tl.sourceSlug || tl.linkSlug) || slug;
      const campaignName = cleanString(tl.campaignName || tl.campaign);
      const linkName = cleanString(tl.linkName || tl.name || tl.label) || slug;
      const trackingType = resolveTrackingType({ isTargetLink, kind });
      return { kind, entityRef, entityId, data: tl, destination, sourcePlatform, sourceSlug, linkName, campaignId, campaignName, context: cleanString(tl.content || tl.context), placement: cleanString(tl.placement), utmMedium: cleanString(tl.medium) || "tracked-link", utmTerm: cleanString(tl.term), variant: cleanString(tl.variant), leadId: targetId || cleanString(tl.leadId), targetId: targetId || cleanString(tl.leadId), trackingType, parentCampaignRef };
    }
  }

  const campaignQuery = await projectRef.collection("Campaigns").where("linkSlug", "==", slug).limit(1).get();
  if (!campaignQuery.empty) {
    const campaignSnap = campaignQuery.docs[0];
    const campaign = (campaignSnap.data() || {}) as CampaignDoc;
    const destination = cleanString(campaign.destinationUrl || campaign.destination);
    if (destination) {
      const sourcePlatform = cleanString(campaign.sourcePlatform) || mapCampaignSourceToPlatform(cleanString(campaign.source));
      const sourceSlug = cleanString(campaign.sourceSlug || campaign.linkSlug) || slug;
      return { kind: "campaign", entityRef: campaignSnap.ref, entityId: campaignSnap.id, data: campaign, destination, sourcePlatform, sourceSlug, linkName: cleanString(campaign.linkName || campaign.name) || slug, campaignId: campaignSnap.id, campaignName: cleanString(campaign.name), context: cleanString(campaign.content), placement: cleanString(campaign.placement), utmMedium: cleanString(campaign.medium) || "tracked-link", utmTerm: cleanString(campaign.term), variant: "", leadId: cleanString(campaign.leadId || campaign.targetId), targetId: cleanString(campaign.targetId || campaign.leadId), trackingType: "open_campaign", parentCampaignRef: null };
    }
  }

  const campaignByIdRef = projectRef.collection("Campaigns").doc(slug);
  const campaignByIdSnap = await campaignByIdRef.get();
  if (campaignByIdSnap.exists) {
    const campaign = (campaignByIdSnap.data() || {}) as CampaignDoc;
    const destination = cleanString(campaign.destinationUrl || campaign.destination);
    if (destination) {
      const sourcePlatform = cleanString(campaign.sourcePlatform) || mapCampaignSourceToPlatform(cleanString(campaign.source));
      const sourceSlug = cleanString(campaign.sourceSlug || campaign.linkSlug) || slug;
      return { kind: "campaign", entityRef: campaignByIdRef, entityId: campaignByIdSnap.id, data: campaign, destination, sourcePlatform, sourceSlug, linkName: cleanString(campaign.linkName || campaign.name) || slug, campaignId: campaignByIdSnap.id, campaignName: cleanString(campaign.name), context: cleanString(campaign.content), placement: cleanString(campaign.placement), utmMedium: cleanString(campaign.medium) || "tracked-link", utmTerm: cleanString(campaign.term), variant: "", leadId: cleanString(campaign.leadId || campaign.targetId), targetId: cleanString(campaign.targetId || campaign.leadId), trackingType: "open_campaign", parentCampaignRef: null };
    }
  }

  const legacyLinkRef = projectRef.collection("trackingLinks").doc(slug);
  const legacyLinkSnap = await legacyLinkRef.get();
  if (legacyLinkSnap.exists) {
    const link = (legacyLinkSnap.data() || {}) as TrackingLinkDoc;
    const destination = cleanString(link.destination || link.destinationUrl);
    if (destination) {
      const sourcePlatform = cleanString(link.sourcePlatform) || cleanString(link.platform) || mapCampaignSourceToPlatform(cleanString(link.source));
      return { kind: "trackingLink", entityRef: legacyLinkRef, entityId: slug, data: link, destination, sourcePlatform: sourcePlatform || "direct", sourceSlug: cleanString(link.sourceSlug || link.linkSlug) || slug, linkName: cleanString(link.linkName || link.name || link.label) || slug, campaignId: cleanString(link.campaignId), campaignName: cleanString(link.campaignName || link.campaign), context: cleanString(link.context || link.content), placement: cleanString(link.placement), utmMedium: cleanString(link.medium) || "tracked-link", utmTerm: cleanString(link.term), variant: cleanString(link.variant), leadId: cleanString(link.leadId || link.targetId), targetId: cleanString(link.targetId || link.leadId), trackingType: "tracked_link", parentCampaignRef: null };
    }
  }

  return null;
}

async function resolveProjectTarget(params: { businessRef: DocumentReference; slug: string; requestedProjectId: string }): Promise<ResolvedProjectTarget | null> {
  const { businessRef, slug, requestedProjectId } = params;
  const candidateProjectIds: string[] = [];
  if (requestedProjectId) candidateProjectIds.push(requestedProjectId);

  const businessSnap = await businessRef.get();
  const businessData = businessSnap.exists ? (businessSnap.data() as any) : {};
  const businessProjectIds = [businessData.currentProjectId, businessData.activeProjectId, businessData.selectedProjectId, businessData.defaultProjectId, businessData.lastSelectedProjectId, businessData.lastConnectedProjectId, businessData.lastDodoProjectId, businessData.lastStripeProjectId, businessData.lastPolarProjectId].map((value) => String(value || "").trim()).filter(Boolean);

  for (const id of businessProjectIds) {
    if (!candidateProjectIds.includes(id)) candidateProjectIds.push(id);
  }

  for (const candidateProjectId of candidateProjectIds) {
    const projectRef = businessRef.collection("Projects").doc(candidateProjectId);
    const target = await resolveTrackingTarget(projectRef, slug);
    if (target) return { projectId: candidateProjectId, projectRef, target };
  }

  const projectsSnap = await businessRef.collection("Projects").limit(50).get();
  for (const projectDoc of projectsSnap.docs) {
    if (candidateProjectIds.includes(projectDoc.id)) continue;
    const projectData = projectDoc.data() || {};
    const status = String(projectData.status || "").toLowerCase();
    if (projectData.active === false || projectData.archived === true || projectData.deleted === true || status === "archived" || status === "deleted") continue;
    const target = await resolveTrackingTarget(projectDoc.ref, slug);
    if (target) return { projectId: projectDoc.id, projectRef: projectDoc.ref, target };
  }

  return null;
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ uid: string; slug: string }> }
) {
  try {
    const { uid, slug } = await context.params;
    const ownerUid = uid;

    const db = getAdminDb();
    const businessRef = db.collection("businesses").doc(ownerUid);
    const requestedProjectId = getRequestedProjectId(req);

    const resolved = await resolveProjectTarget({ businessRef, slug, requestedProjectId });

    if (!resolved) {
      console.warn("[tracking] no project target found", { ownerUid, slug, requestedProjectId });
      return NextResponse.redirect(FALLBACK_REDIRECT, 302);
    }

    const { projectId, projectRef, target } = resolved;

    const ua = req.headers.get("user-agent") || "";
    const language = getLanguage(req);
    const ip = getIP(req);
    const referrer = req.headers.get("referer") || "";
    const browser = getBrowser(ua);
    const device = getDevice(ua);
    const fingerprint = buildFingerprint(req);

    const existingVisitorId = req.cookies.get(VISITOR_COOKIE)?.value || "";
    const existingSessionRaw = req.cookies.get(SESSION_COOKIE)?.value || "";
    const existingLastClickRaw = req.cookies.get(LAST_CLICK_COOKIE)?.value || "";

    const parsedSession = parseJsonCookie<SessionCookie>(existingSessionRaw);
    const { session, isNewSession } = buildSession(parsedSession);
    const cookieVisitorId = existingVisitorId || crypto.randomUUID();

    const lastClick = parseJsonCookie<LastClickCookie>(existingLastClickRaw);
    const nowMs = Date.now();
    const isDuplicateClick = !!lastClick && lastClick.slug === `${projectId}:${slug}` && typeof lastClick.ts === "number" && nowMs - lastClick.ts < CLICK_DEDUPE_MS;

    const sourcePlatform = target.sourcePlatform || "direct";
    const sourceSlug = target.sourceSlug || slug;
    const ipHash = hashString(ip).slice(0, 16);
    const clickUrl = req.nextUrl.href;
    const clickId = crypto.randomUUID();

    const leadIdFromQuery = getRequestedLeadId(req);
    const leadId = cleanString(leadIdFromQuery || target.leadId || target.targetId);
    const targetId = cleanString(target.targetId || leadId);
    const campaignId = cleanString(target.campaignId || target.entityId);
    const campaignName = safeDecode(target.campaignName || "");
    const linkName = safeDecode(target.linkName || sourceSlug);
    const trackingType = target.trackingType;

    // ── Resolve geo + company in parallel ────────────────────────────────────
    let geo = getGeoFromHeaders(req);
    const [geoFromIp, company] = await Promise.all([
      !hasGeo(geo) ? fetchGeoFromIp(ip) : Promise.resolve(emptyGeo()),
      resolveCompany(ip),
    ]);

    if (!hasGeo(geo)) geo = geoFromIp;

    const geoFields = buildGeoWriteFields(geo);
    const companyFields = buildCompanyWriteFields(company);

    const visitorsRef = projectRef.collection("visitors");
    let targetVisitorRef = visitorsRef.doc(cookieVisitorId);
    let targetVisitorId = cookieVisitorId;

    const existingCookieVisitorSnap = await targetVisitorRef.get();
    if (!existingCookieVisitorSnap.exists && !existingVisitorId) {
      const fallbackQuery = await visitorsRef.where("fingerprint", "==", fingerprint).limit(1).get();
      if (!fallbackQuery.empty) {
        targetVisitorRef = fallbackQuery.docs[0].ref;
        targetVisitorId = fallbackQuery.docs[0].id;
      }
    }

    let destinationWithParams: string;
    try {
      destinationWithParams = mergeUrlParams(target.destination, {
        bnt_tracking_type: trackingType,
        bnt_source: sourcePlatform,
        bnt_owner_uid: ownerUid,
        bnt_project_id: projectId,
        bnt_uid: targetVisitorId,
        bnt_visitor_id: targetVisitorId,
        bnt_session_id: session.id,
        bnt_click_id: clickId,
        bnt_link_id: sourceSlug,
        bnt_link_name: linkName,
        bnt_link_variant: target.variant || "",
        bnt_link_url: clickUrl,
        bnt_link_slug: sourceSlug,
        bnt_campaign_id: campaignId || "",
        bnt_campaign_slug: sourceSlug,
        bnt_campaign_name: campaignName || "",
        bnt_lead_id: leadId || "",
        bnt_target_id: targetId || leadId || "",
        utm_source: sourcePlatform,
        utm_medium: target.utmMedium || "tracked-link",
        utm_campaign: campaignName || campaignId || "",
        utm_content: target.context || sourceSlug,
        utm_term: target.utmTerm || "",
        p: sourcePlatform,
        c: campaignName || campaignId || "",
      });
    } catch (e) {
      console.error("[tracking] invalid destination URL", { ownerUid, projectId, destination: target.destination, error: e });
      return NextResponse.redirect(FALLBACK_REDIRECT, 302);
    }

    console.log("[tracking] resolved project target", {
      ownerUid, projectId, slug, kind: target.kind, trackingType, entityId: target.entityId,
      campaignId, sourceSlug, leadId, targetId, visitorId: targetVisitorId, sessionId: session.id,
      destination: target.destination, isNewSession, isDuplicateClick, companyName: company.companyName || "",
    });

    const res = NextResponse.redirect(destinationWithParams, 302);

    res.cookies.set(VISITOR_COOKIE, targetVisitorId, { httpOnly: false, sameSite: "lax", secure: SECURE_COOKIES, path: "/", maxAge: VISITOR_COOKIE_MAX_AGE });
    res.cookies.set(SESSION_COOKIE, JSON.stringify(session), { httpOnly: false, sameSite: "lax", secure: SECURE_COOKIES, path: "/", maxAge: SESSION_COOKIE_MAX_AGE });
    res.cookies.set(LAST_CLICK_COOKIE, JSON.stringify({ slug: `${projectId}:${slug}`, ts: nowMs }), { httpOnly: false, sameSite: "lax", secure: SECURE_COOKIES, path: "/", maxAge: 60 * 60 });

    if (shouldIgnoreBotLikeTraffic(ua)) return res;

    const entityVisitorRef = target.entityRef.collection("visitors").doc(targetVisitorId);

    await db.runTransaction(async (transaction) => {
      const nowServer = FieldValue.serverTimestamp();
      const visitorPath = `/tracking/${ownerUid}/${slug}?projectId=${projectId}`;

      const visitorDoc = await transaction.get(targetVisitorRef);
      const entityVisitorDoc = await transaction.get(entityVisitorRef);

      let parentCampaignVisitorDoc: FirebaseFirestore.DocumentSnapshot | null = null;
      let parentCampaignVisitorRef: DocumentReference | null = null;

      if (target.parentCampaignRef) {
        parentCampaignVisitorRef = target.parentCampaignRef.collection("visitors").doc(targetVisitorId);
        parentCampaignVisitorDoc = await transaction.get(parentCampaignVisitorRef);
      }

      const commonTrackingFields: Record<string, unknown> = {
        ownerUid, projectId, projectPath: projectRef.path,
        trackingMode: "campaign", isWebsiteVisit: false, isCampaignVisit: true, trackingType,
        visitorId: targetVisitorId, fingerprint, browser, device, language,
        referrer, source: sourcePlatform, sourcePlatform, sourceSlug,
        destination: target.destination, destinationWithParams,
        campaign: campaignName || "", campaignId: campaignId || "", campaignSlug: sourceSlug, campaignName: campaignName || "",
        context: target.context || "", placement: target.placement || "",
        currentSessionId: session.id, sessionId: session.id,
        ipHash,
        trackingEntityKind: target.kind, trackingEntityId: target.entityId,
        linkSlug: sourceSlug, linkName,
        ...(leadId ? { leadId } : {}),
        ...(targetId || leadId ? { targetId: targetId || leadId } : {}),
        ...geoFields,
        // ── Company detection ──────────────────────────────────────────────
        ...companyFields,
      };

      const projectVisitorPayload: Record<string, unknown> = {
        ...commonTrackingFields,
        lastSeen: nowServer, lastSeenAt: nowServer, lastActivityAt: nowServer,
        lastEventType: "click", lastActivityType: "click",
        lastClickedAt: nowServer, lastClickId: clickId,
        updatedAt: nowServer,
        pages: FieldValue.arrayUnion(visitorPath),
        utmSource: sourcePlatform, utmMedium: target.utmMedium || "tracked-link",
        utmCampaign: campaignName || campaignId || "", utmContent: target.context || sourceSlug, utmTerm: target.utmTerm || "",
      };

      if (visitorDoc.exists) {
        const updatePayload: Record<string, unknown> = {
          ...projectVisitorPayload,
          events: FieldValue.increment(isDuplicateClick ? 0 : 1),
          clicks: FieldValue.increment(isDuplicateClick ? 0 : 1),
          // Update company only if we got one and didn't have one before
          ...(!visitorDoc.data()?.companyName && company.companyName ? companyFields : {}),
        };
        if (isNewSession) { updatePayload.sessions = FieldValue.increment(1); updatePayload.sessionCount = FieldValue.increment(1); }
        transaction.set(targetVisitorRef, updatePayload, { merge: true });
      } else {
        transaction.set(targetVisitorRef, { ...projectVisitorPayload, firstSeen: nowServer, firstSeenAt: nowServer, events: isDuplicateClick ? 0 : 1, clicks: isDuplicateClick ? 0 : 1, sessions: 1, sessionCount: 1, revenue: 0, isBuyer: false, ...(geo.geoBackfillSource ? { geoBackfillSource: geo.geoBackfillSource, geoBackfilledAt: nowServer } : {}) }, { merge: true });
      }

      const globalEventRef = targetVisitorRef.collection("events").doc();
      transaction.set(globalEventRef, {
        ownerUid, projectId, projectPath: projectRef.path,
        trackingMode: "campaign", isWebsiteVisit: false, isCampaignVisit: true, trackingType,
        type: "click", eventType: "click", eventName: "link_clicked",
        clickId, page: visitorPath, url: clickUrl, slug,
        ts: nowServer, deduped: isDuplicateClick,
        sessionId: session.id, visitorId: targetVisitorId, fingerprint,
        source: sourcePlatform, sourcePlatform, sourceSlug,
        referrer, destination: target.destination, destinationWithParams,
        campaign: campaignName || "", context: target.context || "", placement: target.placement || "",
        browser, device, language, ipHash,
        ...(leadId ? { leadId } : {}),
        ...(targetId || leadId ? { targetId: targetId || leadId } : {}),
        utm_source: sourcePlatform, utm_medium: target.utmMedium || "tracked-link",
        utm_campaign: campaignName || campaignId || "", utm_content: target.context || sourceSlug, utm_term: target.utmTerm || "",
        currentLinkId: sourceSlug, currentLinkName: linkName, currentLinkVariant: target.variant || "",
        currentLinkUrl: clickUrl, currentLinkSlug: sourceSlug,
        currentCampaignId: campaignId || "", currentCampaignSlug: sourceSlug, currentCampaignName: campaignName || "",
        campaignId: campaignId || "", campaignSlug: sourceSlug, campaignName: campaignName || "",
        linkSlug: sourceSlug, linkName,
        trackingEntityKind: target.kind, trackingEntityId: target.entityId,
        ...geoFields,
        ...companyFields,
        ...(geo.geoBackfillSource ? { geoBackfillSource: geo.geoBackfillSource, geoBackfilledAt: nowServer } : {}),
      }, { merge: true });

      const entityVisitorPayload: Record<string, unknown> = {
        ...commonTrackingFields,
        lastSeen: nowServer, lastSeenAt: nowServer, lastActivityAt: nowServer,
        lastEventType: "click", lastActivityType: "click",
        lastClickedAt: nowServer, lastClickId: clickId,
        updatedAt: nowServer,
        pages: FieldValue.arrayUnion(visitorPath),
        utmSource: sourcePlatform, utmMedium: target.utmMedium || "tracked-link",
        utmCampaign: campaignName || campaignId || "", utmContent: target.context || sourceSlug, utmTerm: target.utmTerm || "",
      };

      if (entityVisitorDoc.exists) {
        const updateEntityVisitorPayload: Record<string, unknown> = {
          ...entityVisitorPayload,
          events: FieldValue.increment(isDuplicateClick ? 0 : 1),
          clicks: FieldValue.increment(isDuplicateClick ? 0 : 1),
          ...(!entityVisitorDoc.data()?.companyName && company.companyName ? companyFields : {}),
        };
        if (isNewSession) { updateEntityVisitorPayload.sessions = FieldValue.increment(1); updateEntityVisitorPayload.sessionCount = FieldValue.increment(1); }
        transaction.set(entityVisitorRef, updateEntityVisitorPayload, { merge: true });
      } else {
        transaction.set(entityVisitorRef, { ...entityVisitorPayload, firstSeen: nowServer, firstSeenAt: nowServer, events: isDuplicateClick ? 0 : 1, clicks: isDuplicateClick ? 0 : 1, sessions: 1, sessionCount: 1, isBuyer: false, revenue: 0, ...(geo.geoBackfillSource ? { geoBackfillSource: geo.geoBackfillSource, geoBackfilledAt: nowServer } : {}) }, { merge: true });
      }

      const entityEventRef = entityVisitorRef.collection("events").doc();
      transaction.set(entityEventRef, {
        ownerUid, projectId, projectPath: projectRef.path,
        trackingMode: "campaign", isWebsiteVisit: false, isCampaignVisit: true, trackingType,
        type: "click", eventType: "click", eventName: "link_clicked",
        clickId, page: visitorPath, url: clickUrl, slug,
        ts: nowServer, deduped: isDuplicateClick,
        sessionId: session.id, visitorId: targetVisitorId, fingerprint,
        source: sourcePlatform, sourcePlatform, sourceSlug,
        referrer, destination: target.destination, destinationWithParams,
        campaign: campaignName || "", context: target.context || "", placement: target.placement || "",
        browser, device, language, ipHash,
        ...(leadId ? { leadId } : {}),
        ...(targetId || leadId ? { targetId: targetId || leadId } : {}),
        utm_source: sourcePlatform, utm_medium: target.utmMedium || "tracked-link",
        utm_campaign: campaignName || campaignId || "", utm_content: target.context || sourceSlug, utm_term: target.utmTerm || "",
        currentLinkId: sourceSlug, currentLinkName: linkName, currentLinkVariant: target.variant || "",
        currentLinkUrl: clickUrl, currentLinkSlug: sourceSlug,
        currentCampaignId: campaignId || "", currentCampaignSlug: sourceSlug, currentCampaignName: campaignName || "",
        campaignId: campaignId || "", campaignSlug: sourceSlug, campaignName: campaignName || "",
        linkSlug: sourceSlug, linkName,
        trackingEntityKind: target.kind, trackingEntityId: target.entityId,
        ...geoFields,
        ...companyFields,
        ...(geo.geoBackfillSource ? { geoBackfillSource: geo.geoBackfillSource, geoBackfilledAt: nowServer } : {}),
      }, { merge: true });

      if (target.kind === "trackingLink") {
        const linkUpdatePayload: Record<string, unknown> = {
          lastClickedAt: nowServer, lastVisitorId: targetVisitorId, lastClickId: clickId,
          sourcePlatform, sourceSlug, ownerUid, projectId, updatedAt: nowServer,
          ...(leadId ? { lastLeadId: leadId } : {}),
          ...(targetId || leadId ? { lastTargetId: targetId || leadId } : {}),
        };
        if (!isDuplicateClick) { linkUpdatePayload.clicks = FieldValue.increment(1); linkUpdatePayload.eventsCount = FieldValue.increment(1); }
        if (isNewSession) linkUpdatePayload.sessionsCount = FieldValue.increment(1);
        if (!entityVisitorDoc.exists) { linkUpdatePayload.uniqueVisitorsApprox = FieldValue.increment(1); linkUpdatePayload.visitorsCount = FieldValue.increment(1); }
        transaction.set(target.entityRef, linkUpdatePayload, { merge: true });
      } else {
        const entityUpdatePayload: Record<string, unknown> = {
          lastClickedAt: nowServer, lastVisitorId: targetVisitorId, lastClickId: clickId,
          sourcePlatform, sourceSlug, updatedAt: nowServer, ownerUid, projectId, trackingType,
          ...(leadId ? { lastLeadId: leadId } : {}),
          ...(targetId || leadId ? { lastTargetId: targetId || leadId } : {}),
        };
        if (!isDuplicateClick) { entityUpdatePayload.clicks = FieldValue.increment(1); entityUpdatePayload.eventsCount = FieldValue.increment(1); }
        if (isNewSession) entityUpdatePayload.sessionsCount = FieldValue.increment(1);
        if (!entityVisitorDoc.exists) {
          entityUpdatePayload.visitorsCount = FieldValue.increment(1);
          if (target.kind === "target" || target.targetId || target.leadId) {
            entityUpdatePayload.status = "clicked"; entityUpdatePayload.journeyStatus = "Clicked";
            entityUpdatePayload.lifecycleStage = "clicked"; entityUpdatePayload.firstClickedAt = nowServer;
          }
        }
        transaction.set(target.entityRef, entityUpdatePayload, { merge: true });

        if (target.parentCampaignRef && parentCampaignVisitorRef && parentCampaignVisitorDoc !== null) {
          const campaignAggregatePayload: Record<string, unknown> = {
            lastClickedAt: nowServer, lastVisitorId: targetVisitorId, lastClickId: clickId,
            sourcePlatform, sourceSlug, updatedAt: nowServer, ownerUid, projectId,
            trackingType: "targeted_campaign",
            ...(leadId ? { lastLeadId: leadId } : {}),
            ...(targetId || leadId ? { lastTargetId: targetId || leadId } : {}),
          };
          if (!isDuplicateClick) { campaignAggregatePayload.clicks = FieldValue.increment(1); campaignAggregatePayload.eventsCount = FieldValue.increment(1); campaignAggregatePayload.clickedLeads = FieldValue.increment(1); }
          if (isNewSession) campaignAggregatePayload.sessionsCount = FieldValue.increment(1);
          if (!parentCampaignVisitorDoc.exists) {
            campaignAggregatePayload.visitorsCount = FieldValue.increment(1);
            transaction.set(parentCampaignVisitorRef, { ...commonTrackingFields, trackingMode: "campaign", isWebsiteVisit: false, isCampaignVisit: true, trackingType: "targeted_campaign", firstSeen: nowServer, firstSeenAt: nowServer, lastSeen: nowServer, lastSeenAt: nowServer, lastActivityAt: nowServer, lastEventType: "click", lastActivityType: "click", lastClickedAt: nowServer, lastClickId: clickId, updatedAt: nowServer, pages: FieldValue.arrayUnion(visitorPath), events: isDuplicateClick ? 0 : 1, clicks: isDuplicateClick ? 0 : 1, sessions: 1, sessionCount: 1, isBuyer: false, revenue: 0 }, { merge: true });
          } else if (!isDuplicateClick) {
            transaction.set(parentCampaignVisitorRef, { ...commonTrackingFields, trackingMode: "campaign", isWebsiteVisit: false, isCampaignVisit: true, trackingType: "targeted_campaign", lastSeen: nowServer, lastSeenAt: nowServer, lastActivityAt: nowServer, lastClickedAt: nowServer, lastClickId: clickId, updatedAt: nowServer, pages: FieldValue.arrayUnion(visitorPath), events: FieldValue.increment(1), clicks: FieldValue.increment(1), ...(isNewSession ? { sessions: FieldValue.increment(1), sessionCount: FieldValue.increment(1) } : {}) }, { merge: true });
          }
          transaction.set(target.parentCampaignRef, campaignAggregatePayload, { merge: true });
        }
      }
    });

    return res;
  } catch (error) {
    console.error("[tracking] project redirect error", error);
    return NextResponse.redirect(FALLBACK_REDIRECT, 302);
  }
}