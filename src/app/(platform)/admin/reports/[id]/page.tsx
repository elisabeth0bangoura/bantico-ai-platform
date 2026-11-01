"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { ArrowLeft, ChevronRight, Link as LinkIcon, PenLine, RefreshCw, Repeat, Search, X } from "lucide-react";
import { CircleFlag } from "react-circle-flags";
import { collection, doc, getDocs, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../../WorkspaceContext";
import StanlyChart from "./StanlyChart";
import MarketLocationMap, { type MarketMapLead } from "./MarketLocationMap";
import OutreachActivityChart, { type OutreachActivityEvent } from "./OutreachActivityChart";

type MarketRecord = Record<string, unknown>;
const clean = (value: unknown) => typeof value === "string" ? value.trim() : "";
const texts = (value: unknown) => Array.isArray(value) ? value.map(clean).filter(Boolean) : clean(value) ? [clean(value)] : [];

// Local ISO country lookup keeps flags tied to the country saved in targeting.
// City/state-only location strings are not assigned a guessed country flag.
const REPORT_COUNTRY_CODES: Record<string, string> = {
  'afghanistan': 'af',
  'aland islands': 'ax',
  'albania': 'al',
  'algeria': 'dz',
  'america': 'us',
  'american samoa': 'as',
  'andorra': 'ad',
  'angola': 'ao',
  'anguilla': 'ai',
  'antarctica': 'aq',
  'antigua and barbuda': 'ag',
  'arab republic of egypt': 'eg',
  'argentina': 'ar',
  'argentine republic': 'ar',
  'armenia': 'am',
  'aruba': 'aw',
  'australia': 'au',
  'austria': 'at',
  'azerbaijan': 'az',
  'bahamas': 'bs',
  'bahrain': 'bh',
  'bangladesh': 'bd',
  'barbados': 'bb',
  'belarus': 'by',
  'belgium': 'be',
  'belize': 'bz',
  'benin': 'bj',
  'bermuda': 'bm',
  'bhutan': 'bt',
  'bolivarian republic of venezuela': 've',
  'bolivia': 'bo',
  'bolivia plurinational state of': 'bo',
  'bonaire sint eustatius and saba': 'bq',
  'bosnia and herzegovina': 'ba',
  'botswana': 'bw',
  'bouvet island': 'bv',
  'brazil': 'br',
  'britain': 'gb',
  'british indian ocean territory': 'io',
  'british virgin islands': 'vg',
  'brunei': 'bn',
  'brunei darussalam': 'bn',
  'bulgaria': 'bg',
  'burkina faso': 'bf',
  'burma': 'mm',
  'burundi': 'bi',
  'cabo verde': 'cv',
  'cambodia': 'kh',
  'cameroon': 'cm',
  'canada': 'ca',
  'cape verde': 'cv',
  'cayman islands': 'ky',
  'central african republic': 'cf',
  'chad': 'td',
  'chile': 'cl',
  'china': 'cn',
  'christmas island': 'cx',
  'cocos keeling islands': 'cc',
  'colombia': 'co',
  'commonwealth of dominica': 'dm',
  'commonwealth of the bahamas': 'bs',
  'commonwealth of the northern mariana islands': 'mp',
  'comoros': 'km',
  'congo': 'cg',
  'congo brazzaville': 'cg',
  'congo kinshasa': 'cd',
  'congo the democratic republic of the': 'cd',
  'cook islands': 'ck',
  'costa rica': 'cr',
  'cote d ivoire': 'ci',
  'croatia': 'hr',
  'cuba': 'cu',
  'curacao': 'cw',
  'cyprus': 'cy',
  'czech republic': 'cz',
  'czechia': 'cz',
  'democratic people s republic of korea': 'kp',
  'democratic republic of sao tome and principe': 'st',
  'democratic republic of the congo': 'cd',
  'democratic republic of timor leste': 'tl',
  'democratic socialist republic of sri lanka': 'lk',
  'denmark': 'dk',
  'deutschland': 'de',
  'djibouti': 'dj',
  'dominica': 'dm',
  'dominican republic': 'do',
  'dr congo': 'cd',
  'drc': 'cd',
  'eastern republic of uruguay': 'uy',
  'ecuador': 'ec',
  'egypt': 'eg',
  'el salvador': 'sv',
  'england': 'gb',
  'equatorial guinea': 'gq',
  'eritrea': 'er',
  'estonia': 'ee',
  'eswatini': 'sz',
  'ethiopia': 'et',
  'falkland islands malvinas': 'fk',
  'faroe islands': 'fo',
  'federal democratic republic of ethiopia': 'et',
  'federal democratic republic of nepal': 'np',
  'federal republic of germany': 'de',
  'federal republic of nigeria': 'ng',
  'federal republic of somalia': 'so',
  'federated states of micronesia': 'fm',
  'federative republic of brazil': 'br',
  'fiji': 'fj',
  'finland': 'fi',
  'france': 'fr',
  'french guiana': 'gf',
  'french polynesia': 'pf',
  'french republic': 'fr',
  'french southern territories': 'tf',
  'gabon': 'ga',
  'gabonese republic': 'ga',
  'gambia': 'gm',
  'georgia': 'ge',
  'germany': 'de',
  'ghana': 'gh',
  'gibraltar': 'gi',
  'grand duchy of luxembourg': 'lu',
  'great britain': 'gb',
  'greece': 'gr',
  'greenland': 'gl',
  'grenada': 'gd',
  'guadeloupe': 'gp',
  'guam': 'gu',
  'guatemala': 'gt',
  'guernsey': 'gg',
  'guinea': 'gn',
  'guinea bissau': 'gw',
  'guyana': 'gy',
  'haiti': 'ht',
  'hashemite kingdom of jordan': 'jo',
  'heard island and mcdonald islands': 'hm',
  'hellenic republic': 'gr',
  'holland': 'nl',
  'holy see vatican city state': 'va',
  'honduras': 'hn',
  'hong kong': 'hk',
  'hong kong special administrative region of china': 'hk',
  'hungary': 'hu',
  'iceland': 'is',
  'independent state of papua new guinea': 'pg',
  'independent state of samoa': 'ws',
  'india': 'in',
  'indonesia': 'id',
  'iran': 'ir',
  'iran islamic republic of': 'ir',
  'iraq': 'iq',
  'ireland': 'ie',
  'islamic republic of afghanistan': 'af',
  'islamic republic of iran': 'ir',
  'islamic republic of mauritania': 'mr',
  'islamic republic of pakistan': 'pk',
  'isle of man': 'im',
  'israel': 'il',
  'italian republic': 'it',
  'italy': 'it',
  'ivory coast': 'ci',
  'jamaica': 'jm',
  'japan': 'jp',
  'jersey': 'je',
  'jordan': 'jo',
  'kazakhstan': 'kz',
  'kenya': 'ke',
  'kingdom of bahrain': 'bh',
  'kingdom of belgium': 'be',
  'kingdom of bhutan': 'bt',
  'kingdom of cambodia': 'kh',
  'kingdom of denmark': 'dk',
  'kingdom of eswatini': 'sz',
  'kingdom of lesotho': 'ls',
  'kingdom of morocco': 'ma',
  'kingdom of norway': 'no',
  'kingdom of saudi arabia': 'sa',
  'kingdom of spain': 'es',
  'kingdom of sweden': 'se',
  'kingdom of thailand': 'th',
  'kingdom of the netherlands': 'nl',
  'kingdom of tonga': 'to',
  'kiribati': 'ki',
  'korea democratic people s republic of': 'kp',
  'korea republic of': 'kr',
  'kosovo': 'xk',
  'kuwait': 'kw',
  'kyrgyz republic': 'kg',
  'kyrgyzstan': 'kg',
  'lao people s democratic republic': 'la',
  'laos': 'la',
  'latvia': 'lv',
  'lebanese republic': 'lb',
  'lebanon': 'lb',
  'lesotho': 'ls',
  'liberia': 'lr',
  'libya': 'ly',
  'liechtenstein': 'li',
  'lithuania': 'lt',
  'luxembourg': 'lu',
  'macao': 'mo',
  'macao special administrative region of china': 'mo',
  'macedonia': 'mk',
  'madagascar': 'mg',
  'malawi': 'mw',
  'malaysia': 'my',
  'maldives': 'mv',
  'mali': 'ml',
  'malta': 'mt',
  'marshall islands': 'mh',
  'martinique': 'mq',
  'mauritania': 'mr',
  'mauritius': 'mu',
  'mayotte': 'yt',
  'mexico': 'mx',
  'micronesia': 'fm',
  'micronesia federated states of': 'fm',
  'moldova': 'md',
  'moldova republic of': 'md',
  'monaco': 'mc',
  'mongolia': 'mn',
  'montenegro': 'me',
  'montserrat': 'ms',
  'morocco': 'ma',
  'mozambique': 'mz',
  'myanmar': 'mm',
  'namibia': 'na',
  'nauru': 'nr',
  'nepal': 'np',
  'netherlands': 'nl',
  'new caledonia': 'nc',
  'new zealand': 'nz',
  'nicaragua': 'ni',
  'niger': 'ne',
  'nigeria': 'ng',
  'niue': 'nu',
  'norfolk island': 'nf',
  'north korea': 'kp',
  'north macedonia': 'mk',
  'northern mariana islands': 'mp',
  'norway': 'no',
  'oman': 'om',
  'pakistan': 'pk',
  'palau': 'pw',
  'palestine': 'ps',
  'palestine state of': 'ps',
  'panama': 'pa',
  'papua new guinea': 'pg',
  'paraguay': 'py',
  'people s democratic republic of algeria': 'dz',
  'people s republic of bangladesh': 'bd',
  'people s republic of china': 'cn',
  'peru': 'pe',
  'philippines': 'ph',
  'pitcairn': 'pn',
  'plurinational state of bolivia': 'bo',
  'poland': 'pl',
  'portugal': 'pt',
  'portuguese republic': 'pt',
  'principality of andorra': 'ad',
  'principality of liechtenstein': 'li',
  'principality of monaco': 'mc',
  'puerto rico': 'pr',
  'qatar': 'qa',
  'republic of albania': 'al',
  'republic of angola': 'ao',
  'republic of armenia': 'am',
  'republic of austria': 'at',
  'republic of azerbaijan': 'az',
  'republic of belarus': 'by',
  'republic of benin': 'bj',
  'republic of bosnia and herzegovina': 'ba',
  'republic of botswana': 'bw',
  'republic of bulgaria': 'bg',
  'republic of burundi': 'bi',
  'republic of cabo verde': 'cv',
  'republic of cameroon': 'cm',
  'republic of chad': 'td',
  'republic of chile': 'cl',
  'republic of colombia': 'co',
  'republic of costa rica': 'cr',
  'republic of cote d ivoire': 'ci',
  'republic of croatia': 'hr',
  'republic of cuba': 'cu',
  'republic of cyprus': 'cy',
  'republic of djibouti': 'dj',
  'republic of ecuador': 'ec',
  'republic of el salvador': 'sv',
  'republic of equatorial guinea': 'gq',
  'republic of estonia': 'ee',
  'republic of fiji': 'fj',
  'republic of finland': 'fi',
  'republic of ghana': 'gh',
  'republic of guatemala': 'gt',
  'republic of guinea': 'gn',
  'republic of guinea bissau': 'gw',
  'republic of guyana': 'gy',
  'republic of haiti': 'ht',
  'republic of honduras': 'hn',
  'republic of iceland': 'is',
  'republic of india': 'in',
  'republic of indonesia': 'id',
  'republic of iraq': 'iq',
  'republic of kazakhstan': 'kz',
  'republic of kenya': 'ke',
  'republic of kiribati': 'ki',
  'republic of korea': 'kr',
  'republic of latvia': 'lv',
  'republic of liberia': 'lr',
  'republic of lithuania': 'lt',
  'republic of madagascar': 'mg',
  'republic of malawi': 'mw',
  'republic of maldives': 'mv',
  'republic of mali': 'ml',
  'republic of malta': 'mt',
  'republic of mauritius': 'mu',
  'republic of moldova': 'md',
  'republic of mozambique': 'mz',
  'republic of myanmar': 'mm',
  'republic of namibia': 'na',
  'republic of nauru': 'nr',
  'republic of nicaragua': 'ni',
  'republic of north macedonia': 'mk',
  'republic of palau': 'pw',
  'republic of panama': 'pa',
  'republic of paraguay': 'py',
  'republic of peru': 'pe',
  'republic of poland': 'pl',
  'republic of san marino': 'sm',
  'republic of senegal': 'sn',
  'republic of serbia': 'rs',
  'republic of seychelles': 'sc',
  'republic of sierra leone': 'sl',
  'republic of singapore': 'sg',
  'republic of slovenia': 'si',
  'republic of south africa': 'za',
  'republic of south sudan': 'ss',
  'republic of suriname': 'sr',
  'republic of tajikistan': 'tj',
  'republic of the congo': 'cg',
  'republic of the gambia': 'gm',
  'republic of the marshall islands': 'mh',
  'republic of the niger': 'ne',
  'republic of the philippines': 'ph',
  'republic of the sudan': 'sd',
  'republic of trinidad and tobago': 'tt',
  'republic of tunisia': 'tn',
  'republic of turkiye': 'tr',
  'republic of uganda': 'ug',
  'republic of uzbekistan': 'uz',
  'republic of vanuatu': 'vu',
  'republic of yemen': 'ye',
  'republic of zambia': 'zm',
  'republic of zimbabwe': 'zw',
  'reunion': 're',
  'romania': 'ro',
  'russia': 'ru',
  'russian federation': 'ru',
  'rwanda': 'rw',
  'rwandese republic': 'rw',
  'saint barthelemy': 'bl',
  'saint helena ascension and tristan da cunha': 'sh',
  'saint kitts and nevis': 'kn',
  'saint lucia': 'lc',
  'saint martin french part': 'mf',
  'saint pierre and miquelon': 'pm',
  'saint vincent and the grenadines': 'vc',
  'samoa': 'ws',
  'san marino': 'sm',
  'sao tome and principe': 'st',
  'saudi arabia': 'sa',
  'scotland': 'gb',
  'senegal': 'sn',
  'serbia': 'rs',
  'seychelles': 'sc',
  'sierra leone': 'sl',
  'singapore': 'sg',
  'sint maarten dutch part': 'sx',
  'slovak republic': 'sk',
  'slovakia': 'sk',
  'slovenia': 'si',
  'socialist republic of viet nam': 'vn',
  'solomon islands': 'sb',
  'somalia': 'so',
  'south africa': 'za',
  'south georgia and the south sandwich islands': 'gs',
  'south korea': 'kr',
  'south sudan': 'ss',
  'spain': 'es',
  'sri lanka': 'lk',
  'state of israel': 'il',
  'state of kuwait': 'kw',
  'state of qatar': 'qa',
  'sudan': 'sd',
  'sultanate of oman': 'om',
  'suriname': 'sr',
  'svalbard and jan mayen': 'sj',
  'swaziland': 'sz',
  'sweden': 'se',
  'swiss confederation': 'ch',
  'switzerland': 'ch',
  'syria': 'sy',
  'syrian arab republic': 'sy',
  'taiwan': 'tw',
  'taiwan province of china': 'tw',
  'tajikistan': 'tj',
  'tanzania': 'tz',
  'tanzania united republic of': 'tz',
  'thailand': 'th',
  'the bahamas': 'bs',
  'the netherlands': 'nl',
  'the state of eritrea': 'er',
  'the state of palestine': 'ps',
  'timor leste': 'tl',
  'togo': 'tg',
  'togolese republic': 'tg',
  'tokelau': 'tk',
  'tonga': 'to',
  'trinidad and tobago': 'tt',
  'tunisia': 'tn',
  'turkey': 'tr',
  'turkiye': 'tr',
  'turkmenistan': 'tm',
  'turks and caicos islands': 'tc',
  'tuvalu': 'tv',
  'u a e': 'ae',
  'u k': 'gb',
  'u s': 'us',
  'u s a': 'us',
  'uae': 'ae',
  'uganda': 'ug',
  'uk': 'gb',
  'ukraine': 'ua',
  'union of the comoros': 'km',
  'united arab emirates': 'ae',
  'united kingdom': 'gb',
  'united kingdom of great britain and northern ireland': 'gb',
  'united mexican states': 'mx',
  'united republic of tanzania': 'tz',
  'united states': 'us',
  'united states minor outlying islands': 'um',
  'united states of america': 'us',
  'uruguay': 'uy',
  'us': 'us',
  'usa': 'us',
  'uzbekistan': 'uz',
  'vanuatu': 'vu',
  'venezuela': 've',
  'venezuela bolivarian republic of': 've',
  'viet nam': 'vn',
  'vietnam': 'vn',
  'virgin islands british': 'vg',
  'virgin islands of the united states': 'vi',
  'virgin islands u s': 'vi',
  'wales': 'gb',
  'wallis and futuna': 'wf',
  'western sahara': 'eh',
  'yemen': 'ye',
  'zambia': 'zm',
  'zimbabwe': 'zw',
};

function countryFlagCode(location: string): string {
  const normalized = location.toLowerCase().normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ").trim();
  if (!normalized) return "";
  // A single country, an ISO code, or an explicit "City, Country" value.
  const byFullName = REPORT_COUNTRY_CODES[normalized];
  if (byFullName) return byFullName;
  const lastPart = location.split(",").pop()?.trim() || "";
  const normalizedLastPart = lastPart.toLowerCase().normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ").trim();
  return REPORT_COUNTRY_CODES[normalizedLastPart] || "";
}



// A market is the prospecting agent that launched the outreach. Match the same
// Firestore collections/lead ownership rules used by the Reports list.
type MarketChannel = "linkedin" | "reddit";
type FunnelCounts = { contacted: number; accepted: number; replied: number; interested: number };
type FunnelData = Record<MarketChannel, FunnelCounts>;
type FunnelLead = {
  id: string;
  raw: MarketRecord;
  channel: MarketChannel;
  touchAt: number;
  acceptedAt: number;
  replyAt: number;
  interestedAt: number;
  replied: boolean;
  interested: boolean;
  accepted: boolean;
};

const EMPTY_FUNNEL: FunnelData = {
  linkedin: { contacted: 0, accepted: 0, replied: 0, interested: 0 },
  reddit: { contacted: 0, accepted: 0, replied: 0, interested: 0 },
};
const REPLY_STATES = new Set(["replied", "in_conversation", "not_interested", "interested", "qualified", "meeting", "meeting_booked", "booked"]);
const INTEREST_STATES = new Set(["interested", "qualified", "meeting", "meeting_booked", "booked"]);
const LINKEDIN_REQUEST_STATES = new Set([
  "connection_requested", "connection_request_sent", "invite_sent", "invitation_sent",
  "connection_pending", "request_sent", "requested", "already_pending", "connected",
  "accepted", "message_sent", "dm_sent", "sent", ...REPLY_STATES,
]);
const REDDIT_MESSAGE_STATES = new Set(["sent", "message_sent", "dm_sent", ...REPLY_STATES]);
const marketDateMs = (value: unknown): number => {
  if (!value) return 0;
  if (typeof value === "number") return value < 10_000_000_000 ? value * 1000 : value;
  if (typeof value === "string") return Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0;
  if (typeof value === "object") {
    const ts = value as { toMillis?: () => number; seconds?: number; _seconds?: number };
    if (typeof ts.toMillis === "function") return ts.toMillis();
    return Number(ts.seconds ?? ts._seconds ?? 0) * 1000;
  }
  return 0;
};
const norm = (value: unknown) => clean(value).toLowerCase();
const normalizedName = (value: unknown) => String(value ?? "").toLowerCase().replace(/\([^)]*\)/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
const redditHandle = (value: unknown) => clean(value).replace(/^https?:\/\/(?:www\.)?reddit\.com\/user\//i, "").replace(/^\/?u\//i, "").replace(/\/+$/, "").toLowerCase();
const contactChannel = (raw: MarketRecord): MarketChannel | null => {
  const platform = norm(raw.platform || raw.source);
  if (platform === "reddit") return "reddit";
  if (platform === "linkedin" || clean(raw.linkedinProviderId || raw.linkedinId || raw.linkedinProfileUrl)) return "linkedin";
  return null;
};
const firstTouch = (raw: MarketRecord, channel: MarketChannel) => channel === "linkedin"
  ? marketDateMs(raw.linkedinInviteSentAt) || marketDateMs(raw.manualConnectionRequestSentAt) || marketDateMs(raw.outreachSentAt)
  : marketDateMs(raw.outreachSentAt) || marketDateMs(raw.redditDmSentAt) || marketDateMs(raw.dmSentAt) || marketDateMs(raw.everContactedAt);
const wasContacted = (raw: MarketRecord, channel: MarketChannel, at: number) => {
  const state = norm(raw.outreachStatus);
  if (channel === "reddit") return Boolean(at || clean(raw.zernioConversationId) || REDDIT_MESSAGE_STATES.has(state));
  return Boolean(at || clean(raw.linkedinInvitationId) || raw.linkedinInviteAlreadyExisted === true ||
    raw.linkedinConnectionAccepted === true || LINKEDIN_REQUEST_STATES.has(state));
};
const wasAccepted = (raw: MarketRecord) => {
  const state = norm(raw.outreachStatus);
  return raw.linkedinConnectionAccepted === true || norm(raw.linkedinConnectionRequestStatus) === "accepted" ||
    Boolean(marketDateMs(raw.linkedinConnectedAt) || marketDateMs(raw.linkedinConnectionAcceptedAt) ||
      marketDateMs(raw.connectionAcceptedAt) || marketDateMs(raw.linkedinFirstMessageSentAt) ||
      marketDateMs(raw.postAcceptanceMessageSentAt)) ||
    ["connected", "accepted", "message_sent", "dm_sent", "replied", "interested", "qualified", "meeting", "booked"].includes(state);
};
const keysForLead = (lead: FunnelLead): string[] => {
  const raw = lead.raw;
  if (lead.channel === "reddit") {
    const handle = redditHandle(raw.redditUsername || raw.username);
    return handle ? [`rd:${handle}`] : [];
  }
  const ids = [raw.linkedinProviderId, raw.linkedinId, raw.providerId, raw.linkedinPublicIdentifier, raw.publicIdentifier]
    .map(clean).filter(Boolean).map((id) => `li:${id.toLowerCase()}`);
  const name = normalizedName(raw.name || raw.fullName || raw.displayName ||
    [raw.firstName, raw.lastName].map(clean).filter(Boolean).join(" "));
  return name ? [...ids, `nm:${name}`] : ids;
};
const keysForChat = (raw: MarketRecord, channel: MarketChannel): string[] => {
  if (channel === "reddit") {
    const handle = redditHandle(raw.participantUsername || raw.username);
    return handle ? [`rd:${handle}`] : [];
  }
  const ids = [raw.participantId, raw.linkedinProviderId, raw.publicIdentifier]
    .map(clean).filter(Boolean).map((id) => `li:${id.toLowerCase()}`);
  const name = normalizedName(raw.participantName || raw.name);
  return name ? [...ids, `nm:${name}`] : ids;
};
const inboundMessage = (message: MarketRecord) => {
  const direction = norm(message.direction);
  if (["outgoing", "sent"].includes(direction) || message.isMine === true || message.fromMe === true ||
    message.is_sender === true || message.isSender === true) return false;
  return ["incoming", "received"].includes(direction) || message.isIncoming === true ||
    message.incoming === true || message.is_sender === false || message.isSender === false;
};
const contentOf = (message: MarketRecord) => clean(message.message || message.text || message.body || message.content);
const rejected = (value: string) => /\b(not interested|no thanks|no thank you|unsubscribe|please stop|remove me|not for us|no interest)\b/i.test(value);

// Read geography from the lead itself, never the agent's targeting settings.
// Coordinates are used only if both numbers are present and valid. Otherwise
// Mapbox resolves the saved city/region/country name to an approximate center.
function getLeadLocation(raw: MarketRecord): Pick<MarketMapLead, "place" | "longitude" | "latitude"> {
  const asObj = (value: unknown): MarketRecord =>
    value && typeof value === "object" && !Array.isArray(value) ? value as MarketRecord : {};
  const location = asObj(raw.location);
  const geo = asObj(raw.geo);
  const coords = asObj(raw.coordinates);
  const locationData = asObj(raw.locationData);
  const firstCoord = (...values: unknown[]): number | null => {
    for (const value of values) {
      if (typeof value !== "number" && typeof value !== "string") continue;
      if (value === "" || value === null) continue;
      const number = Number(value);
      if (Number.isFinite(number)) return number;
    }
    return null;
  };
  const latitude = firstCoord(raw.latitude, raw.lat, location.latitude, location.lat,
    geo.latitude, geo.lat, coords.latitude, coords.lat, locationData.latitude, locationData.lat);
  const longitude = firstCoord(raw.longitude, raw.lng, raw.lon, raw.long, location.longitude,
    location.lng, location.lon, geo.longitude, geo.lng, geo.lon, coords.longitude, coords.lng,
    coords.lon, locationData.longitude, locationData.lng);
  const validCoords = latitude !== null && longitude !== null &&
    latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
  const city = clean(raw.city || raw.locationCity || location.city || geo.city);
  const region = clean(raw.region || raw.state || raw.province || location.region || location.state);
  const country = clean(raw.countryName || raw.country || raw.countryCode ||
    location.countryName || location.country || geo.country);
  const place = [city, region, country].filter(Boolean).join(", ") ||
    [raw.linkedinLocation, raw.locationName, raw.profileLocation, raw.location, raw.geoLocation]
      .map(clean).find(Boolean) || "";
  // Don't plot vague/non-geographic descriptions or profile URLs as places.
  const usablePlace = /^(remote|global|worldwide|hybrid|anywhere|n\/?a|unknown)$/i.test(place) ||
    /^https?:\/\//i.test(place) || place.length > 180 ? "" : place;
  return { place: usablePlace, latitude: validCoords ? latitude : null,
    longitude: validCoords ? longitude : null };
}


type PersonRow = {
  id: string; name: string; title: string; channel: MarketChannel; sentNote: string; sentFirst: string;
  touchAt: number; acceptedAt: number; replyAt: number; interestedAt: number;
  accepted: boolean; replied: boolean; interested: boolean;
};
type FunnelResult = {
  data: FunnelData; chatsAvailable: boolean; mapLeads: MarketMapLead[]; activityEvents: OutreachActivityEvent[];
  people: PersonRow[]; campaigns: MarketRecord[]; tests: (MarketRecord & { id: string })[];
};

async function readFunnelData(orgId: string, wsId: string, marketId: string): Promise<FunnelResult> {
  const base = ["Organisation", orgId, "WorkSpace", wsId] as const;
  const [agentsSnap, leadsSnap] = await Promise.all([
    getDocs(collection(db, ...base, "Agents")),
    getDocs(collection(db, ...base, "Leads")),
  ]);
  const possibleMarkets = agentsSnap.docs.filter(item =>
    ["icp", "prospecting", "ideal_customers"].includes(norm((item.data() as MarketRecord).type)));
  const agentsById = new Map(agentsSnap.docs.map(item => [item.id, item.data() as MarketRecord]));
  const soleMarket: Partial<Record<MarketChannel, string>> = {};
  for (const channel of ["linkedin", "reddit"] as const) {
    const matching = possibleMarkets.filter(item => texts((item.data() as MarketRecord).sources).includes(channel));
    if (matching.length === 1) soleMarket[channel] = matching[0].id;
  }

  const entries: FunnelLead[] = [];
  leadsSnap.docs.forEach(item => {
    const raw = item.data() as MarketRecord;
    if (raw.excluded === true || raw.hiddenFromCustomer === true) return;
    const channel = contactChannel(raw);
    if (!channel) return;
    const touchAt = firstTouch(raw, channel);
    if (!wasContacted(raw, channel, touchAt)) return;
    // The lead's own test ID first (same fields and order as Home and GTM History).
    const owned = [raw.emailOutreachAgentId, raw.icpAgentId, raw.prospectingAgentId, raw.agentId, raw.sourceAgentId, raw.foundByAgentId, raw.experimentId]
      .map(clean).find((agentId) => agentId && agentsById.has(agentId));
    let attributedId = owned || "__other__";
    // Untagged leads go to the only test on this channel, but only if they were
    // contacted after that test started. Older outreach is not part of it.
    if (!owned && soleMarket[channel]) {
      const sole = agentsById.get(soleMarket[channel]!) || {};
      const startedAt = marketDateMs(sole.startedAt) || marketDateMs(sole.createdAt);
      if (!startedAt || !touchAt || touchAt >= startedAt - 86_400_000) attributedId = soleMarket[channel]!;
    }
    if (attributedId !== marketId) return;
    const state = norm(raw.outreachStatus);
    entries.push({ id: item.id, raw, channel, touchAt,
      // Use only recorded milestone timestamps for the time-series chart.
      // A status alone confirms a count but does not identify a date.
      acceptedAt: channel === "linkedin" ? (
        marketDateMs(raw.linkedinConnectionAcceptedAt) || marketDateMs(raw.connectionAcceptedAt) ||
        marketDateMs(raw.linkedinConnectedAt) || marketDateMs(raw.linkedinFirstMessageSentAt) ||
        marketDateMs(raw.postAcceptanceMessageSentAt)
      ) : 0,
      replyAt: marketDateMs(raw.firstReplyAt) || marketDateMs(raw.repliedAt) ||
        marketDateMs(raw.replyReceivedAt) || marketDateMs(raw.lastInboundMessageAt),
      interestedAt: marketDateMs(raw.interestedAt) || marketDateMs(raw.qualifiedAt),
      accepted: channel === "linkedin" && wasAccepted(raw),
      replied: REPLY_STATES.has(state),
      interested: INTEREST_STATES.has(state),
    });
  });

  // Chat messages provide reply evidence even when a lead's status has not yet
  // been updated. Scan only chats matching a contacted lead in this market.
  const keyMap = new Map<string, FunnelLead>();
  entries.forEach(lead => keysForLead(lead).forEach(key => {
    if (!keyMap.has(key)) keyMap.set(key, lead);
  }));
  let chatsAvailable = true;
  await Promise.all((["linkedin", "reddit"] as const).map(async channel => {
    let chats;
    try {
      chats = await getDocs(collection(db, ...base, channel === "linkedin" ? "linkedinChats" : "redditChats"));
    } catch {
      chatsAvailable = false;
      return;
    }
    await Promise.all(chats.docs.slice(0, 400).map(async chat => {
      const chatInfo = chat.data() as MarketRecord;
      if (chatInfo.hiddenFromCustomer === true) return;
      const lead = keysForChat(chatInfo, channel).map(key => keyMap.get(key))
        .find(candidate => candidate?.channel === channel);
      if (!lead) return;
      let messages;
      try { messages = await getDocs(collection(chat.ref, "messages")); }
      catch { chatsAvailable = false; return; }
      const received = messages.docs.map(item => item.data() as MarketRecord)
        .filter(message => inboundMessage(message) && contentOf(message))
        .map(message => ({ text: contentOf(message), at: marketDateMs(message.sentAt || message.createdAt || message.timestamp) }))
        .filter(message => !lead.touchAt || !message.at || message.at >= lead.touchAt)
        .sort((a, b) => b.at - a.at);
      if (!received.length) return;
      lead.replied = true;
      const datedReplies = received.map(message => message.at).filter((at): at is number => at > 0);
      if (datedReplies.length) {
        const firstReply = Math.min(...datedReplies);
        lead.replyAt = lead.replyAt ? Math.min(lead.replyAt, firstReply) : firstReply;
      }
      const intent = norm(chatInfo.intent || chatInfo.intentLabel || chatInfo.status);
      if (!rejected(received[0].text) && !/not[_ ]interested|declined/.test(intent) &&
          /interested|positive|qualified|pricing|demo|meeting|booked/.test(intent)) {
        lead.interested = true;
        if (received[0].at) lead.interestedAt = lead.interestedAt || received[0].at;
      }
    }));
  }));

  const data: FunnelData = {
    linkedin: { contacted: 0, accepted: 0, replied: 0, interested: 0 },
    reddit: { contacted: 0, accepted: 0, replied: 0, interested: 0 },
  };
  entries.forEach(lead => {
    const count = data[lead.channel];
    count.contacted += 1;
    if (lead.accepted) count.accepted += 1;
    if (lead.replied || lead.interested) count.replied += 1;
    if (lead.interested) count.interested += 1;
  });
  // A verified LinkedIn reply also establishes acceptance even when the webhook
  // acceptance flag has not arrived yet.
  data.linkedin.accepted = Math.max(data.linkedin.accepted, data.linkedin.replied);
  const mapLeads: MarketMapLead[] = entries.map(lead => ({
    id: lead.id,
    channel: lead.channel,
    ...getLeadLocation(lead.raw),
    accepted: lead.channel === "linkedin" && (lead.accepted || lead.replied || lead.interested),
    replied: lead.replied || lead.interested,
    interested: lead.interested,
  }));
  // An event requires both confirmed stage membership and a real event timestamp.
  // Do not assign the lead's creation date to an undated reply/acceptance.
  const activityEvents: OutreachActivityEvent[] = [];
  const recordEvent = (lead: FunnelLead, stage: OutreachActivityEvent["stage"], at: number) => {
    if (at > 0 && at <= Date.now() + 60_000) {
      activityEvents.push({ id: `${lead.channel}:${lead.id}:${stage}`, channel: lead.channel, stage, at });
    }
  };
  entries.forEach(lead => {
    recordEvent(lead, "contacted", lead.touchAt);
    if (lead.channel === "linkedin" && (lead.accepted || lead.replied || lead.interested)) {
      recordEvent(lead, "accepted", lead.acceptedAt);
    }
    if (lead.replied || lead.interested) recordEvent(lead, "replied", lead.replyAt);
    if (lead.interested) recordEvent(lead, "interested", lead.interestedAt);
  });
  const people: PersonRow[] = entries.map((lead) => {
    const raw = lead.raw;
    return {
      id: lead.id,
      name: clean(raw.name || raw.fullName || raw.displayName) || [raw.firstName, raw.lastName].map(clean).filter(Boolean).join(" "),
      title: clean(raw.jobTitle) || clean(raw.title) || clean(raw.position) || clean(raw.headline),
      channel: lead.channel,
      sentNote: clean(raw.connectionRequestMessageSent) || clean(raw.sentMessage),
      sentFirst: clean(raw.postAcceptanceMessageSent),
      touchAt: lead.touchAt, acceptedAt: lead.acceptedAt, replyAt: lead.replyAt, interestedAt: lead.interestedAt,
      accepted: lead.accepted, replied: lead.replied, interested: lead.interested,
    };
  });
  // The campaign holds the invite note and first message that were actually used.
  const campaignIds = new Set(entries.map((lead) => clean(lead.raw.campaignId)).filter(Boolean));
  let campaigns: MarketRecord[] = [];
  if (campaignIds.size) {
    try {
      const snap = await getDocs(collection(db, ...base, "Campaigns"));
      campaigns = snap.docs.filter((d) => campaignIds.has(d.id)).map((d) => d.data() as MarketRecord);
    } catch { campaigns = []; }
  }
  const tests = agentsSnap.docs.map((item) => ({ ...(item.data() as MarketRecord), id: item.id }));
  return { data, chatsAvailable, mapLeads, activityEvents, people, campaigns, tests };
}

// ---------------------------------------------------------------------------
// Test page, laid out like a Vercel deployment: what ran, did it work, what
// happened, and what to change next. Every number comes from real outreach.
// ---------------------------------------------------------------------------

type Outcome = "stopped" | "kept" | "default";
const OUTCOME: Record<Outcome, string> = { stopped: "Stopped", kept: "Kept", default: "Default" };
type Verdict = "winning" | "promising" | "weak" | "wrong" | "early";
const VERDICT: Record<Verdict, string> = { winning: "Working", promising: "Promising", weak: "Not landing", wrong: "Wrong channel", early: "Too early" };
const DAY = 86_400_000;

// Same thresholds as GTM History, Audiences and the dashboard.
function verdictOf(contacted: number, accepted: number, replied: number, interested: number, firstAt: number, linkedin: boolean): Verdict {
  const ageDays = firstAt ? (Date.now() - firstAt) / DAY : 0;
  const replyRate = contacted ? replied / contacted : 0;
  if (replied >= 3 && replyRate >= 0.05) return "winning";
  if (interested >= 1) return "promising";
  if (contacted < 100 || ageDays < 7) return "early";
  if (linkedin) {
    const acceptRate = accepted / contacted;
    if (acceptRate < 0.03) return "wrong";
    if (acceptRate < 0.15) return "weak";
    if (ageDays >= 28 && replied === 0) return "weak";
    return acceptRate >= 0.25 ? "promising" : "early";
  }
  if (ageDays >= 14 && replied === 0) return "weak";
  return replyRate >= 0.02 ? "promising" : "early";
}

const ROLES: { key: string; label: string; test: RegExp }[] = [
  { key: "investors", label: "Investors", test: /\b(investor|venture|vc|angel|limited partner|general partner)\b/i },
  { key: "founders", label: "Founders & CEOs", test: /\b(founder|co-?founder|ceo|chief executive)\b/i },
  { key: "owners", label: "Owners", test: /\b(owner|proprietor|inhaber(in)?)\b/i },
  { key: "execs", label: "Executives", test: /\b(chief|cto|cfo|coo|cmo|cro|president|vp|vice president|svp|evp|director|head of|managing director|geschäftsführer(in)?|partner)\b/i },
  { key: "sales", label: "Sales", test: /\b(sales|business development|bdr|sdr|account executive|account manager|revenue|vertrieb)\b/i },
  { key: "marketing", label: "Marketing", test: /\b(marketing|growth|brand|content|seo|demand gen|communications)\b/i },
  { key: "ops", label: "Operations", test: /\b(operations|ops|supply chain|logistics|procurement)\b/i },
  { key: "product", label: "Product & engineering", test: /\b(product|engineer|engineering|developer|software|designer|architect)\b/i },
  { key: "people", label: "HR & recruiting", test: /\b(recruit(er|ing)?|talent|hr|human resources|people)\b/i },
  { key: "consult", label: "Consultants & freelancers", test: /\b(consultant|advisor|freelance(r)?|coach)\b/i },
];
const roleOf = (title: string) => ROLES.find((r) => r.test.test(title)) || { key: "other", label: "Other roles", test: /$^/ };
const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 1000) / 10}%` : "–");
const fmtDay = (t: number) => (t ? new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "–");
const fmtTime = (t: number) => new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
const sameList = (a: string[], b: string[]) => a.map((x) => x.toLowerCase()).sort().join("|") === b.map((x) => x.toLowerCase()).sort().join("|");
const obj = (value: unknown): MarketRecord => (value && typeof value === "object" && !Array.isArray(value) ? value as MarketRecord : {});

type SectionKey = "recs" | "roles" | "funnel" | "log" | "activity" | "map";
type OtherTest = { id: string; imported: boolean; rec: MarketRecord };
const splitList = (v: unknown) => clean(v).split(/[,;·|]/).map((x) => x.trim()).filter(Boolean);
/** What two tests are compared on, whether Bantico ran them or they were imported. */
function factsOf(rec: MarketRecord, imported: boolean) {
  if (imported) {
    return {
      start: marketDateMs(rec.startedAt) || marketDateMs(rec.importedAt),
      audience: splitList(rec.audience),
      channel: [clean(rec.channel).toLowerCase() === "linkedin" ? "linkedin" : "email"],
      message: clean(rec.message),
      tool: clean(rec.tool) || "Imported",
    };
  }
  const followUp = obj(rec.followUp);
  const email = texts(rec.sources).map((x) => x.toLowerCase()).includes("email") || clean(rec.type).toLowerCase() === "outreach";
  return {
    start: marketDateMs(rec.startedAt) || marketDateMs(rec.createdAt),
    audience: [...texts(rec.titles), ...texts(rec.industry), ...texts(rec.targetIndustries), ...texts(rec.locations)],
    channel: texts(rec.sources).map((x) => x.toLowerCase()).filter(Boolean).length
      ? texts(rec.sources).map((x) => x.toLowerCase()) : [email ? "email" : "linkedin"],
    message: clean(followUp.afterConnectionAccepted) || clean(rec.postAcceptanceMessage) || clean(rec.message),
    tool: "Bantico",
  };
}

// Collapsible row, like Vercel's Build Logs / Deployment Summary rows.
function Section({ k, title, right, open, onToggle, grey, children }: {
  k: SectionKey; title: React.ReactNode; right?: React.ReactNode; open: Set<SectionKey>; onToggle: (k: SectionKey) => void; grey?: boolean; children: React.ReactNode;
}) {
  const isOpen = open.has(k);
  return (
    <div className={`td-sec${isOpen ? " is-open" : ""}`}>
      <button type="button" className="td-secHead" aria-expanded={isOpen} onClick={() => onToggle(k)}>
        <ChevronRight size={16} className="td-chev" aria-hidden="true" />
        <span className="td-secTitle">{title}</span>
        <span className="td-secRight">{right}</span>
      </button>
      {isOpen ? <div className={`td-secBody${grey ? " is-grey" : ""}`}>{children}</div> : null}
    </div>
  );
}

export default function MarketTestDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { organisationId, workspaceId } = useWorkspace();
  const pathname = usePathname() || "";
  const linkTo = (path: string) => (pathname.startsWith("/admin") ? `/admin${path}` : path);
  const orgId = typeof organisationId === "string" ? organisationId : "";
  const wsId = typeof workspaceId === "string" ? workspaceId : "";
  const [market, setMarket] = useState<MarketRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [funnel, setFunnel] = useState<FunnelResult | null>(null);
  const [funnelLoading, setFunnelLoading] = useState(true);
  const [funnelError, setFunnelError] = useState("");
  const [reload, setReload] = useState(0);
  const [decision, setDecision] = useState<{ outcome: Outcome; why: string } | null>(null);
  const [open, setOpen] = useState<Set<SectionKey>>(new Set(["recs", "roles"]));
  const [logSearch, setLogSearch] = useState("");
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftOutcome, setDraftOutcome] = useState<Outcome>("stopped");
  const [draftWhy, setDraftWhy] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [others, setOthers] = useState<OtherTest[]>([]);
  // Tests imported from another tool live in ImportedTests and have no people.
  const isImported = String(id || "").startsWith("imported_");
  const docId = isImported ? String(id).slice("imported_".length) : String(id || "");

  useEffect(() => {
    if (!orgId || !wsId || !id) return;
    if (isImported) { setFunnel(null); setFunnelLoading(false); return; }
    let current = true;
    setFunnelLoading(true);
    setFunnelError("");
    void readFunnelData(orgId, wsId, id).then((result) => {
      if (current) setFunnel(result);
    }).catch((error) => {
      if (current) setFunnelError(error instanceof Error ? error.message : "Could not load outreach results.");
    }).finally(() => { if (current) setFunnelLoading(false); });
    return () => { current = false; };
  }, [orgId, wsId, id, reload, isImported]);

  // Every other test, Bantico-run and imported, for "Compared with the previous test".
  useEffect(() => {
    if (!orgId || !wsId) return;
    let current = true;
    const base = ["Organisation", orgId, "WorkSpace", wsId] as const;
    void Promise.all([
      getDocs(collection(db, ...base, "Agents")).catch(() => null),
      getDocs(collection(db, ...base, "ImportedTests")).catch(() => null),
    ]).then(([agentsSnap, importedSnap]) => {
      if (!current) return;
      setOthers([
        ...(agentsSnap?.docs || []).map((d) => ({ id: d.id, imported: false, rec: d.data() as MarketRecord })),
        ...(importedSnap?.docs || []).map((d) => ({ id: `imported_${d.id}`, imported: true, rec: d.data() as MarketRecord })),
      ]);
    });
    return () => { current = false; };
  }, [orgId, wsId, reload]);

  useEffect(() => {
    if (!id || !orgId || !wsId) return;
    if (id === "__other__") {
      setMarket({ name: "Earlier outreach", description: "Previous outreach without a linked test." });
      setLoading(false);
      setFailed(false);
      return;
    }
    setLoading(true);
    setFailed(false);
    const offMarket = onSnapshot(doc(db, "Organisation", orgId, "WorkSpace", wsId, isImported ? "ImportedTests" : "Agents", docId), (snapshot) => {
      setMarket(snapshot.exists() ? snapshot.data() as MarketRecord : null);
      setLoading(false);
    }, () => { setMarket(null); setFailed(true); setLoading(false); });
    // The decision and its "why" are shared with GTM History.
    const offDecision = onSnapshot(doc(db, "Organisation", orgId, "WorkSpace", wsId, "GtmDecisions", id), (snapshot) => {
      const v = snapshot.exists() ? snapshot.data() as MarketRecord : {};
      const outcome = clean(v.outcome) as Outcome;
      setDecision(OUTCOME[outcome] && clean(v.why) ? { outcome, why: clean(v.why) } : null);
    }, () => setDecision(null));
    return () => { offMarket(); offDecision(); };
  }, [id, orgId, wsId, isImported, docId]);

  const view = useMemo(() => {
    if (!market) return null;
    const people = funnel?.people || [];
    // Imported email results use the 3-stage funnel slot (sent, replied, interested).
    const importedSlot: MarketChannel = clean(market.channel).toLowerCase() === "linkedin" ? "linkedin" : "reddit";
    const data: FunnelData = isImported ? {
      linkedin: importedSlot === "linkedin" ? { contacted: Number(market.contacted) || 0, accepted: Number(market.accepted) || 0, replied: Number(market.replied) || 0, interested: Number(market.interested) || 0 } : { ...EMPTY_FUNNEL.linkedin },
      reddit: importedSlot === "reddit" ? { contacted: Number(market.contacted) || 0, accepted: 0, replied: Number(market.replied) || 0, interested: Number(market.interested) || 0 } : { ...EMPTY_FUNNEL.reddit },
    } : funnel?.data || EMPTY_FUNNEL;
    const prospecting = obj(market.prospecting);
    const status = (clean(prospecting.status) || clean(market.status)).toLowerCase();
    const running = !isImported && market.archived !== true && (market.active === true || /running|active|live|searching/.test(status)) && !/paused|stopped|completed|archived|disabled/.test(status);
    const contacted = data.linkedin.contacted + data.reddit.contacted;
    const accepted = data.linkedin.accepted;
    const replied = data.linkedin.replied + data.reddit.replied;
    const interested = data.linkedin.interested + data.reddit.interested;
    const touches = people.map((p) => p.touchAt).filter(Boolean);
    const firstAt = isImported ? marketDateMs(market.startedAt) : touches.length ? Math.min(...touches) : 0;
    const lastAt = isImported ? marketDateMs(market.endedAt) || marketDateMs(market.startedAt)
      : Math.max(0, ...people.flatMap((p) => [p.touchAt, p.acceptedAt, p.replyAt, p.interestedAt]));
    const startedAt = marketDateMs(market.startedAt) || marketDateMs(market.createdAt) || firstAt;
    const endAt = running ? Date.now() : (lastAt || startedAt);
    const days = startedAt ? Math.max(1, Math.round((endAt - startedAt) / DAY)) : 0;
    const linkedin = isImported ? importedSlot === "linkedin" : data.linkedin.contacted > 0 || texts(market.sources).map((s) => s.toLowerCase()).includes("linkedin");
    const verdict = verdictOf(contacted, accepted, replied, interested, firstAt, linkedin);
    const channels = (["linkedin", "reddit"] as const).filter((c) => data[c].contacted > 0 || texts(market.sources).map((s) => s.toLowerCase()).includes(c));
    const channelNames = isImported ? [linkedin ? "LinkedIn" : "Email"] : channels.map((c) => (c === "linkedin" ? "LinkedIn" : "Reddit"));

    // What was sent. Campaign copy first, then the test's own follow-up settings.
    const campaign = funnel?.campaigns[0] || {};
    const followUp = obj(market.followUp);
    // Templates first; otherwise the newest message actually sent to someone.
    const newest = (pick: (p: PersonRow) => string, at: (p: PersonRow) => number) =>
      [...people].filter((p) => pick(p)).sort((a, b) => at(b) - at(a))[0];
    const inviteTpl = clean(campaign.connectionRequestMessage);
    const inviteSent = inviteTpl ? undefined : newest((p) => p.sentNote, (p) => p.touchAt);
    const firstTpl = clean(campaign.postAcceptanceMessage) || clean(followUp.afterConnectionAccepted) || clean(market.postAcceptanceMessage) || clean(market.message);
    const firstSent = firstTpl ? undefined : newest((p) => p.sentFirst, (p) => p.acceptedAt);
    const noReply = clean(followUp.noReply);
    const messages = isImported ? [{ label: "Message", text: clean(market.message), to: "" }].filter((m) => m.text) : [
      { label: "Invite note", text: inviteTpl || inviteSent?.sentNote || "", to: inviteSent?.name || "" },
      { label: "After they accept", text: firstTpl || firstSent?.sentFirst || "", to: firstSent?.name || "" },
      { label: "If no reply", text: noReply, to: "" },
    ].filter((m) => m.text);

    const audience = isImported ? [
      { label: "Target", values: splitList(market.audience) },
    ].filter((a) => a.values.length) : [
      { label: "Roles", values: texts(market.titles) },
      { label: "Industry", values: [...new Set([...texts(market.industry), ...texts(market.targetIndustries)])] },
      { label: "Locations", values: texts(market.locations) },
      { label: "Company size", values: texts(market.companySizes) },
    ].filter((a) => a.values.length);

    // Results by role, from each person's own title.
    const byRole = new Map<string, { label: string; reached: number; accepted: number; replied: number; interested: number }>();
    people.forEach((p) => {
      const role = roleOf(p.title);
      const r = byRole.get(role.key) || { label: role.label, reached: 0, accepted: 0, replied: 0, interested: 0 };
      r.reached++; if (p.accepted || p.replied) r.accepted++; if (p.replied || p.interested) r.replied++; if (p.interested) r.interested++;
      byRole.set(role.key, r);
    });
    const roleRows = [...byRole.entries()].map(([key, r]) => ({ key, ...r }))
      .sort((a, b) => (a.key === "other" ? 1 : 0) - (b.key === "other" ? 1 : 0) || b.reached - a.reached);

    // Recommendations: concrete fixes for the next run.
    const recs: { title: string; text: string }[] = [];
    const targetRoles = new Set(texts(market.titles).map((t) => roleOf(t).key).filter((k) => k !== "other"));
    if (targetRoles.size && people.length >= 20) {
      const off = people.filter((p) => !targetRoles.has(roleOf(p.title).key)).length;
      if (off / people.length >= 0.2) recs.push({ title: "Targeting is loose",
        text: `${off} of ${people.length} people (${pct(off, people.length)}) are outside the roles you targeted. Tighten the search before the next test.` });
    }
    if (linkedin && data.linkedin.contacted >= 50 && accepted / data.linkedin.contacted < 0.15) recs.push({ title: "Invites aren't accepted",
      text: `Only ${pct(accepted, data.linkedin.contacted)} accepted the invite. Change the invite note or the audience, not both.` });
    if (accepted >= 20 && replied === 0) recs.push({ title: "Nobody replies after accepting",
      text: `${accepted} people accepted and nobody replied. The first message is the problem: test a new one with the same audience.` });
    if (running && contacted >= 100 && replied === 0 && days >= 14) recs.push({ title: "Time to decide",
      text: `Running for ${days} days with no replies. Stop it and write why, so the next test starts from what you learned.` });
    if (!messages.length && contacted) recs.push({ title: "No message on record",
      text: "No message text is saved for this test, so the next test can't be compared with it." });

    // Compared with the test that ran before this one (Bantico-run or imported).
    const mine = factsOf(market, isImported);
    const thisStart = mine.start || startedAt;
    const prevTest = others
      .filter((t) => t.id !== id && t.rec.deleted !== true && factsOf(t.rec, t.imported).start > 0 && factsOf(t.rec, t.imported).start < thisStart)
      .filter((t) => t.imported || ["icp", "outreach", "prospecting", "ideal_customers"].includes(clean(t.rec.type).toLowerCase()))
      .sort((a, b) => factsOf(b.rec, b.imported).start - factsOf(a.rec, a.imported).start)[0];
    const diff = prevTest ? (() => {
      const prev = prevTest.rec;
      const theirs = factsOf(prev, prevTest.imported);
      const rows: { label: string; changed: boolean }[] = !isImported && !prevTest.imported ? [
        { label: "Roles", changed: !sameList(texts(market.titles), texts(prev.titles)) },
        { label: "Industry", changed: !sameList([...texts(market.industry), ...texts(market.targetIndustries)], [...texts(prev.industry), ...texts(prev.targetIndustries)]) },
        { label: "Locations", changed: !sameList(texts(market.locations), texts(prev.locations)) },
      ] : [
        ...(mine.audience.length && theirs.audience.length ? [{ label: "Audience", changed: !sameList(mine.audience, theirs.audience) }] : []),
        { label: "Tool", changed: mine.tool !== theirs.tool },
      ];
      rows.push({ label: "Channel", changed: !sameList(mine.channel, theirs.channel) });
      // A message added where there was none is a change too.
      if (mine.message || theirs.message) rows.push({ label: "Message", changed: mine.message !== theirs.message });
      const prevName = clean(prev.name) || clean(prev.marketName) || "Previous test";
      return { id: prevTest.id, name: prevTest.imported ? `${prevName} (${theirs.tool})` : prevName, rows };
    })() : null;

    // Activity log: one line per real event, newest first.
    const log = people.flatMap((p) => [
      p.touchAt ? { at: p.touchAt, what: p.channel === "linkedin" ? "Invite sent" : "Message sent", kind: "sent", p } : null,
      p.acceptedAt ? { at: p.acceptedAt, what: "Accepted", kind: "accepted", p } : null,
      p.replyAt ? { at: p.replyAt, what: "Replied", kind: "replied", p } : null,
      p.interestedAt ? { at: p.interestedAt, what: "Interested", kind: "interested", p } : null,
    ]).filter((e): e is { at: number; what: string; kind: string; p: PersonRow } => Boolean(e)).sort((a, b) => b.at - a.at);

    const source = isImported ? `Imported from ${clean(market.tool) || "CSV"}` : "";
    return { running, contacted, accepted, replied, interested, firstAt, startedAt, days, verdict, channels, channelNames, messages, audience, roleRows, recs, diff, log, linkedin, source, data };
  }, [market, funnel, id, isImported, others]);

  const name = clean(market?.name) || clean(market?.marketName) || "Untitled test";
  const suggestion = view ? (view.replied
    ? `${view.replied} of ${view.contacted} replied (${pct(view.replied, view.contacted)}).`
    : view.contacted ? `No replies from ${view.contacted} people${view.linkedin ? `, ${pct(view.accepted, view.contacted)} accepted` : ""}.` : "") : "";

  const openDecision = () => {
    setDraftOutcome(decision?.outcome || (view?.verdict === "winning" ? "kept" : "stopped"));
    setDraftWhy(decision?.why || suggestion);
    setSaveError("");
    setEditing(true);
  };
  const saveDecision = async () => {
    if (!orgId || !wsId || !id || !draftWhy.trim()) return;
    setSaving(true);
    setSaveError("");
    try {
      await setDoc(doc(db, "Organisation", orgId, "WorkSpace", wsId, "GtmDecisions", id),
        { outcome: draftOutcome, why: draftWhy.trim(), testName: name, at: serverTimestamp() }, { merge: true });
      setEditing(false);
    } catch (e) {
      console.error("[Bantico test] decision could not be saved", e);
      setSaveError("Could not save. Check your workspace permissions.");
    } finally { setSaving(false); }
  };
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(window.location.href); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { /* clipboard blocked */ }
  };
  const toggle = (key: SectionKey) => setOpen((current) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const rerunHref = market ? `${linkTo("/agents")}?${new URLSearchParams({
    start: "find-customers", from: String(id), market: name,
    roles: texts(market.titles).join(", "), locations: texts(market.locations).join(", "),
  }).toString()}` : "#";
  const back = (
    <Link href={linkTo("/gtm-history")} className="td-round" aria-label="Back to GTM History" title="Back to GTM History"><ArrowLeft size={16} /></Link>
  );

  if (loading || failed || !market || !view) {
    return (
      <main className="mtd-page td-page">
        <style>{CSS + TD_CSS}</style>
        <div className="td-shell">
          <div className="td-bar"><div className="td-crumbs">{back}<span>GTM History</span></div></div>
          <section className="td-card td-pad">{loading ? "Loading test…" : failed ? "Couldn’t load this test. Check your access and try again." : "This test is no longer available."}</section>
        </div>
      </main>
    );
  }

  const v = view;
  // Tests started from a customer's email: the email is the "why".
  const fromRequest = market.createdFrom && typeof market.createdFrom === "object" ? market.createdFrom as Record<string, unknown> : {};
  const requestedBy = fromRequest.kind === "customer_support_email" && typeof fromRequest.requestId === "string" && orgId && wsId
    ? `${linkTo(`/requests/${encodeURIComponent(fromRequest.requestId)}`)}?o=${encodeURIComponent(orgId)}&w=${encodeURIComponent(wsId)}` : "";
  const state = v.running ? "live" : decision ? decision.outcome : "stopped";
  const stateLabel = v.running ? "Running" : decision ? OUTCOME[decision.outcome] : "Stopped";
  const data = v.data;
  const funnelChannel: MarketChannel = data.linkedin.contacted || !data.reddit.contacted ? "linkedin" : "reddit";
  const fc = data[funnelChannel];
  const term = logSearch.trim().toLowerCase();
  const logRows = term ? v.log.filter((e) => [e.what, e.p.name, e.p.title].join(" ").toLowerCase().includes(term)) : v.log;


  return (
    <main className="mtd-page td-page">
      <style>{CSS + TD_CSS}</style>
      <div className="td-shell">
        <div className="td-bar">
          <div className="td-crumbs">
            {back}
            <Link href={linkTo("/gtm-history")} className="td-crumb">GTM History</Link>
            <span className="td-slash">/</span>
            <span className="td-crumbNow" title={name}>{name}</span>
          </div>
          <div className="td-actions">
            <button type="button" className="td-round" disabled={funnelLoading} onClick={() => setReload((n) => n + 1)} aria-label="Refresh" title={funnelLoading ? "Updating…" : "Refresh"}>
              <RefreshCw size={15} strokeWidth={1.8} className={funnelLoading ? "mtd-spin" : ""} />
            </button>
            <button type="button" className="td-btn" onClick={copyLink}><LinkIcon size={14} /> {copied ? "Link copied" : "Copy link"}</button>
            <Link href={rerunHref} className="td-btn"><Repeat size={14} /> Run again with a change</Link>
            <button type="button" className="td-btn td-primary" onClick={openDecision}>
              <PenLine size={14} /> {v.running ? "Stop and write why" : decision ? "Edit why" : "Write why"}
            </button>
          </div>
        </div>

        {funnelError ? <p className="mtd-funnel-error" role="alert">{funnelError}</p> : null}

        <section className="td-card">
          <div className="td-cardHead">Test details</div>
          <div className={`td-details${v.messages.length ? "" : " is-solo"}`}>
            {v.messages.length ? (
              <div className="td-preview" aria-label="What was sent">
                {v.messages.map((m) => (
                  <div key={m.label} className="td-msg">
                    <span className="td-msgLabel">{m.label}{m.to ? <span> · as sent to {m.to}</span> : null}</span>
                    <p className="td-msgText">{m.text}</p>
                  </div>
                ))}
              </div>
            ) : null}
            <div className="td-meta">
              <div className="td-metaGrid">
                <div><span className="td-k">Started</span><span className="td-v">{fmtDay(v.startedAt)}{v.source ? <span className="td-dim">{v.source}</span> : null}</span></div>
                <div><span className="td-k">Status</span>
                  <span className="td-v"><i className={`td-dot is-${state}`} aria-hidden="true" />{stateLabel}<span className={`td-verdict is-${v.verdict}`}>{VERDICT[v.verdict]}</span></span></div>
                <div><span className="td-k">Duration</span><span className="td-v">{v.days ? `${v.days} ${v.days === 1 ? "day" : "days"}` : "–"}<span className="td-dim">{v.running ? "so far" : ""}</span></span></div>
                <div><span className="td-k">Channel</span><span className="td-v">{v.channelNames.length ? v.channelNames.map((c) => <span key={c} className="td-chip">{c}</span>) : "–"}</span></div>
              </div>

              <div className="td-block">
                <span className="td-k">Result</span>
                <span className="td-v td-result">
                  <b>{v.contacted.toLocaleString("en-US")}</b> reached
                  {v.linkedin ? <><span className="td-sep">·</span><b>{v.accepted.toLocaleString("en-US")}</b> accepted</> : null}
                  <span className="td-sep">·</span><b>{v.replied.toLocaleString("en-US")}</b> replied ({pct(v.replied, v.contacted)})
                  <span className="td-sep">·</span><b>{v.interested.toLocaleString("en-US")}</b> interested
                </span>
              </div>

              <div className="td-block">
                <span className="td-k">Audience</span>
                <div className="td-aud">
                  {v.audience.length ? v.audience.map(({ label, values }) => (
                    <div key={label} className="td-audRow">
                      <span className="td-audLabel">{label}</span>
                      <span className="td-audValues">
                        {values.map((value, index) => (
                          <span key={`${label}-${index}`} className="td-audValue">
                            {label === "Locations" && countryFlagCode(value) ? <CircleFlag countryCode={countryFlagCode(value)} height={14} width={14} /> : null}
                            {value}{index < values.length - 1 ? "," : ""}
                          </span>
                        ))}
                      </span>
                    </div>
                  )) : <span className="td-dim">No targeting saved.</span>}
                </div>
              </div>

              <div className="td-block">
                <span className="td-k">Why</span>
                {decision ? <p className="td-why">{decision.why}</p>
                  : requestedBy ? (
                    <p className="td-why">Asked for by email.{" "}
                      <Link href={requestedBy} className="td-whyLink">See the request</Link></p>
                  ) : <p className="td-why is-empty">No decision yet. <button type="button" onClick={openDecision}>Write why</button></p>}
              </div>

              {v.diff ? (
                <div className="td-block">
                  <span className="td-k">Compared with the previous test</span>
                  <div className="td-diff">
                    <Link href={linkTo(`/reports/${encodeURIComponent(v.diff.id)}`)} className="td-diffName">{v.diff.name}</Link>
                    <span className="td-diffRows">
                      {v.diff.rows.map((r) => (
                        <span key={r.label} className={`td-diffChip${r.changed ? " is-changed" : ""}`}>{r.label} {r.changed ? "changed" : "same"}</span>
                      ))}
                    </span>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </section>

        <section className="td-card td-sections">
          <Section open={open} onToggle={toggle} grey k="recs" title="Recommendations"
            right={v.recs.length ? <span className="td-count">{v.recs.length}</span> : <span className="td-dim">None</span>}>
            {v.recs.length ? (
              <ul className="td-recs">
                {v.recs.map((r) => <li key={r.title}><b>{r.title}</b><span>{r.text}</span></li>)}
              </ul>
            ) : <p className="td-dim td-padSm">Nothing to fix yet. {v.verdict === "early" ? "A verdict comes after about 100 people and 7 days." : ""}</p>}
            {funnel && !funnel.chatsAvailable ? <p className="td-dim td-padSm">Some conversations couldn&apos;t be read, so replies may be undercounted.</p> : null}
          </Section>

          {!isImported ? (<>
          <Section open={open} onToggle={toggle} k="roles" title="Results by role" right={<span className="td-dim">{v.roleRows.length} {v.roleRows.length === 1 ? "role" : "roles"}</span>}>
            {v.roleRows.length ? (
              <div className="td-table" role="table" aria-label="Results by role">
                <div className="td-tr td-th" role="row"><span>Role</span><span>Reached</span>{v.linkedin ? <span>Accepted</span> : <span />}<span>Replied</span><span>Interested</span></div>
                {v.roleRows.map((r) => (
                  <div key={r.key} className="td-tr" role="row">
                    <span className="td-strong">{r.label}</span>
                    <span>{r.reached}</span>
                    {v.linkedin ? <span>{r.accepted} <i>{pct(r.accepted, r.reached)}</i></span> : <span />}
                    <span>{r.replied} <i>{pct(r.replied, r.reached)}</i></span>
                    <span>{r.interested}</span>
                  </div>
                ))}
              </div>
            ) : <p className="td-dim td-padSm">{funnelLoading ? "Loading…" : "Nobody reached yet."}</p>}
          </Section>
          </>) : null}

          <Section open={open} onToggle={toggle} k="funnel" title="Funnel" right={<span className="td-dim">{v.contacted.toLocaleString("en-US")} reached · {v.replied.toLocaleString("en-US")} replied</span>}>
            {fc.contacted ? (
              <div className="td-funnel">
                <StanlyChart
                  funnelCounts={funnelChannel === "linkedin"
                    ? { reached: fc.contacted, visited: fc.accepted, signups: fc.replied, paid: fc.interested }
                    : { reached: fc.contacted, visited: fc.replied, signups: fc.interested, paid: 0 }}
                  stageLabels={funnelChannel === "linkedin"
                    ? { reached: "Contacted", visited: "Accepted", signups: "Replied", paid: "Interested" }
                    : { reached: "Messages sent", visited: "Replied", signups: "Interested", paid: "" }}
                  stageCount={funnelChannel === "linkedin" ? 4 : 3} height={360} bleed />
              </div>
            ) : <p className="td-dim td-padSm">No confirmed outreach yet.</p>}
          </Section>

          {!isImported ? (<>
          <Section open={open} onToggle={toggle} k="log" title="Activity log" right={<span className="td-dim">{v.log.length.toLocaleString("en-US")} events</span>}>
            <div className="td-logBar">
              <label className="td-search">
                <Search size={14} aria-hidden="true" />
                <input value={logSearch} onChange={(e) => setLogSearch(e.target.value)} placeholder="Find in log" aria-label="Find in log" />
              </label>
            </div>
            {logRows.length ? (
              <ol className="td-log">
                {logRows.slice(0, 300).map((e, i) => (
                  <li key={`${e.p.id}-${e.kind}-${i}`}>
                    <span className="td-logTime">{fmtTime(e.at)}</span>
                    <span className={`td-logKind is-${e.kind}`}>{e.what}</span>
                    <span className="td-logWho">{e.p.name || "Unknown"}{e.p.title ? <span className="td-dim"> · {e.p.title}</span> : null}</span>
                  </li>
                ))}
              </ol>
            ) : <p className="td-dim td-padSm">{term ? "No events match." : "No dated events yet."}</p>}
            {logRows.length > 300 ? <p className="td-dim td-padSm">Showing the latest 300 of {logRows.length.toLocaleString("en-US")}.</p> : null}
          </Section>

          <Section open={open} onToggle={toggle} k="activity" title="Activity over time">
            <OutreachActivityChart events={funnel?.activityEvents || []} totals={data} loading={funnelLoading} />
          </Section>

          <Section open={open} onToggle={toggle} k="map" title="Where they are">
            <MarketLocationMap leads={funnel?.mapLeads || []} loading={funnelLoading} />
          </Section>
          </>) : (
            <p className="td-importNote">{v.source}. Per-person results (roles, activity, locations) aren&apos;t part of an import.</p>
          )}
        </section>
      </div>

      {editing ? (
        <div className="td-modalBg" onClick={() => !saving && setEditing(false)}>
          <div className="td-modal" role="dialog" aria-modal="true" aria-labelledby="td-modal-title" onClick={(e) => e.stopPropagation()}>
            <div className="td-modalHead">
              <div>
                <h3 id="td-modal-title">{name}</h3>
                <p>{v.contacted.toLocaleString("en-US")} reached · {v.replied} replied · {VERDICT[v.verdict]}</p>
              </div>
              <button type="button" className="td-x" onClick={() => setEditing(false)} aria-label="Close"><X size={16} /></button>
            </div>
            <span className="td-label">Decision</span>
            <div className="td-seg" role="radiogroup" aria-label="Decision">
              {(Object.keys(OUTCOME) as Outcome[]).map((o) => (
                <button key={o} type="button" role="radio" aria-checked={draftOutcome === o} className={draftOutcome === o ? "is-on" : ""} onClick={() => setDraftOutcome(o)}>{OUTCOME[o]}</button>
              ))}
            </div>
            <label className="td-label" htmlFor="td-why">Why?</label>
            <textarea id="td-why" className="td-text" rows={3} value={draftWhy} onChange={(e) => setDraftWhy(e.target.value)}
              placeholder="One line: what you learned and why you stopped or kept it." />
            <p className="td-hint">Suggested from the numbers. Change it to what your team actually learned.</p>
            {saveError ? <p className="td-err" role="alert">{saveError}</p> : null}
            <div className="td-modalFoot">
              <button type="button" className="td-btn" onClick={() => setEditing(false)} disabled={saving}>Cancel</button>
              <button type="button" className="td-btn td-primary" onClick={saveDecision} disabled={saving || !draftWhy.trim()}>{saving ? "Saving…" : "Save decision"}</button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}

const CSS = `
.mtd-page{min-height:100%;background:#fafafa;color:#171717;font-family:Geist,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
.mtd-page *{box-sizing:border-box}
.mtd-shell{width:100%;max-width:1440px;margin:0 auto;padding:32px 24px;display:flex;flex-direction:column;gap:18px}
.mtd-back{display:inline-flex;align-items:center;gap:8px;width:fit-content;color:#171717;background:#fff;border-radius:999px;text-decoration:none;padding:10px 14px;font-size:14px;font-weight:500}
.mtd-back:hover{background:#f2f2f2}
.mtd-card{background:#fff;border-radius:24px;padding:24px;box-shadow:none}
.mtd-hero{display:flex;flex-direction:column;gap:18px}
.mtd-title-row{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap}
.mtd-eyebrow{margin:0 0 6px;font-size:13px;color:#8f8f8f}
.mtd-title-row h1{font-size:28px;font-weight:600;letter-spacing:-.6px;line-height:1.2;margin:0}
.mtd-description{font-size:15px;line-height:1.6;color:#666;margin:0}
.mtd-date{margin:0;color:#8f8f8f;font-size:13px}
.mtd-status{font-size:12px;font-weight:600;padding:6px 11px;border-radius:999px;background:#f2f2f2;color:#666;white-space:nowrap}
.mtd-status.active{background:#e1d8fd;color:#483e98}
.mtd-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:16px;margin:4px 0 0;border-top:1px solid #f0f0f0;padding-top:20px}
.mtd-fields div{display:flex;flex-direction:column;gap:6px}
.mtd-fields dt{font-size:13px;color:#8f8f8f}
.mtd-fields dd{margin:0;font-size:14px;line-height:1.6}
.mtd-field-values{display:flex;align-items:center;flex-wrap:wrap;gap:4px 3px}
.mtd-field-value{display:inline-flex;align-items:center;gap:8px;min-width:0}
.mtd-field-value svg{flex-shrink:0;color:#171717}
.mtd-field-value img{display:block;flex-shrink:0;border-radius:50%}
.mtd-field-comma{margin-right:3px}
.mtd-coming h2{font-size:18px;font-weight:600;margin:0 0 8px}
.mtd-coming p{font-size:14px;color:#777;margin:0}
@media(max-width:640px){.mtd-shell{padding:20px 12px}.mtd-card{padding:18px}.mtd-title-row h1{font-size:24px}}
.mtd-funnel-card{display:flex;flex-direction:column;gap:18px}
.mtd-funnel-head{display:flex;align-items:flex-start;justify-content:space-between;gap:20px}
.mtd-funnel-head h2{font-size:21px;letter-spacing:-.4px;margin:0 0 7px;font-weight:600}
.mtd-funnel-head p:not(.mtd-eyebrow){font-size:14px;line-height:1.6;color:#777;margin:0}
.mtd-refresh{border:0;border-radius:999px;background:#f2f2f2;color:#171717;font:inherit;font-size:13px;font-weight:500;white-space:nowrap;cursor:pointer;padding:10px 15px}
.mtd-refresh:hover{background:#eaeaea}.mtd-refresh:disabled{opacity:.55;cursor:default}
.mtd-gap-callout{display:flex;align-items:baseline;flex-wrap:wrap;gap:8px 14px;padding:16px 18px;border-radius:14px;background:#f6f3ff}
.mtd-gap-callout strong{font-size:14px;font-weight:600;color:#483e98}
.mtd-gap-callout span{font-size:12px;color:#7567bf}
.mtd-data-note{margin:0;color:#8f8f8f;font-size:12px;line-height:1.65}
.mtd-channel-tabs{display:flex;gap:4px;padding:4px;border-radius:999px;width:fit-content;background:#f2f2f2}
.mtd-channel-tabs button{border:0;border-radius:999px;background:transparent;color:#666;font:inherit;font-size:13px;font-weight:500;cursor:pointer;padding:7px 15px}
.mtd-channel-tabs button.is-active{background:#e1d8fd;color:#483e98}
.mtd-funnel-error{margin:0;background:#fff0f0;color:#9b2424;border-radius:12px;padding:12px 14px;font-size:13px}
.mtd-funnel-empty{min-height:150px;display:flex;align-items:center;justify-content:center;border-radius:16px;background:#fafafa;color:#888;font-size:14px;text-align:center;padding:24px}
@media(max-width:640px){.mtd-funnel-head{flex-direction:column}.mtd-funnel-card{gap:14px}}


/* ===== Same layout as the Dashboard (Visitors style) =====
   808px centered column, full-width funnel, 2-column card grid. */
.mtd-page{background:#fff!important;--mtd-shadow:0 1px 3px #00000014,0 0 0 1px #00000005}
.mtd-top,.mtd-wrap{width:100%;max-width:808px;margin:0 auto;padding:28px 30px 0}
.mtd-wrap{display:flex;flex-direction:column;gap:24px;padding-top:24px}
.mtd-wrap-end{padding-bottom:56px}
.mtd-bar{display:flex;align-items:center;justify-content:space-between;gap:12px}
.mtd-barLeft,.mtd-barRight{display:flex;align-items:center;gap:10px;min-width:0}
.mtd-round{width:34px;height:34px;flex:none;display:grid;place-items:center;border:0;border-radius:999px;background:#f5f5f5;color:#555;cursor:pointer;text-decoration:none}
.mtd-round:hover{background:#ececec;color:#171717}.mtd-round:disabled{opacity:.6;cursor:default}
.mtd-pill{display:inline-block;max-width:420px;height:34px;line-height:34px;padding:0 12px;border-radius:999px;background:#f5f5f5;color:#181925;font-size:14px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mtd-spin{animation:mtd-spin 1s linear infinite}@keyframes mtd-spin{to{transform:rotate(360deg)}}
.mtd-status{height:34px;display:inline-flex;align-items:center;gap:7px;padding:0 12px!important;font-size:13px!important;font-weight:500!important;background:#f5f5f5!important;color:#555!important;white-space:nowrap}
.mtd-status::before{content:"";width:7px;height:7px;border-radius:50%;background:#b3b3b3}
.mtd-status.active{color:#181925!important}.mtd-status.active::before{background:#33c758}
.mtd-channel-tabs{background:#f5f5f5!important}
.mtd-channel-tabs button.is-active{background:#fff!important;color:#171717!important}
.mtd-stats{display:flex;flex-wrap:wrap;gap:14px 32px;margin:22px 0 0}
.mtd-stat{display:flex;flex-direction:column;align-items:flex-start;gap:2px}
.mtd-statLabel{display:inline-flex;align-items:center;gap:6px;font-size:14px;font-weight:500;color:#999}
.mtd-statLabel i{width:7px;height:7px;border-radius:50%}
.mtd-statValue{font-size:14px;font-weight:500;line-height:1.5;color:#181925;font-variant-numeric:tabular-nums}
.mtd-statPct{width:fit-content;padding:0 4px;border-radius:4px;background:#f2f2f2;color:#999;font-size:11px;line-height:17px;font-weight:500;font-variant-numeric:tabular-nums}
.mtd-statPct.is-up{background:#e3f8e9;color:#1f9d4d}
.mtd-funnel-bleed{width:100%;margin:28px 0 0}
.mtd-funnel-bleed .mtd-funnel-empty{min-height:300px;border-radius:0;background:#fafafa}
.mtd-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px}
.mtd-vcard,.mtd-page .mtd-card{display:flex;flex-direction:column;gap:14px;padding:16px!important;border:0!important;border-radius:16px!important;background:#fff;box-shadow:var(--mtd-shadow)!important;min-width:0}
.mtd-vcardHead{display:flex;align-items:center;justify-content:space-between;gap:10px}
.mtd-vcardTitle{font-size:16px;font-weight:500;letter-spacing:-.01em;color:#181925}
.mtd-muted{color:#999;font-weight:400}
.mtd-linkPill{display:inline-flex;align-items:center;height:26px;padding:0 10px;border-radius:999px;background:#f5f5f5;color:#555;font-size:13px;white-space:nowrap}
.mtd-rows{display:flex;flex-direction:column;gap:6px}
.mtd-row{display:flex;align-items:center;gap:12px;min-height:46px;padding:6px 14px;border-radius:10px;background:#f5f5f5}
.mtd-row-tall{align-items:flex-start;padding:12px 14px}
.mtd-rowDot{width:7px;height:7px;border-radius:50%;flex:none}
.mtd-rowTitle{flex:1;font-size:14px;color:#181925}
.mtd-rowLabel{flex:none;width:72px;color:#999}
.mtd-rowValues{flex:1;display:flex;flex-wrap:wrap;gap:4px 6px;font-size:14px;color:#181925;line-height:20px}
.mtd-rowPct{font-size:13px;color:#999;font-variant-numeric:tabular-nums}
.mtd-rowNum{min-width:28px;text-align:right;font-size:14px;color:#181925;font-variant-numeric:tabular-nums}
.mtd-cardNote{margin:auto 0 0;font-size:12px;line-height:1.6;color:#999}
.mtd-field-value{gap:5px!important}
/* Activity + map cards: Dashboard card header size, no eyebrow or long intro */
.mtd-page .mtd-eyebrow{display:none}
.mtd-page .activity-head h2,.mtd-page .mtd-map-header h2{font-size:16px!important;font-weight:500!important;letter-spacing:-.01em!important;margin:0!important}
.mtd-page .activity-head p:not(.mtd-eyebrow),.mtd-page .mtd-map-header p:not(.mtd-eyebrow){display:none}
.mtd-page .activity-segment{background:#f5f5f5}
.mtd-page .activity-legend-item{background:#f5f5f5}
.mtd-page .mtd-map-total{background:#f5f5f5;height:26px;padding:0 10px;font-size:13px}
.mtd-page .mtd-map-frame{height:440px;border-radius:0}
.mtd-page .mtd-map-note{font-size:12px}
.mtd-shell{max-width:808px!important;padding:28px 30px!important}
.mtd-back{background:#f5f5f5!important}
@media(max-width:720px){.mtd-grid{grid-template-columns:minmax(0,1fr)}.mtd-top,.mtd-wrap{padding-left:16px;padding-right:16px}.mtd-pill{max-width:200px}}
`;

const TD_CSS = `
.td-page{background:#fff!important;color:#2a2a2f}
.td-page *{box-sizing:border-box}
.td-shell{width:100%;padding:28px 32px 64px;display:flex;flex-direction:column;gap:20px}
.td-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.td-crumbs{display:flex;align-items:center;gap:10px;min-width:0;font-size:14px}
.td-crumb{color:#8f8f91;text-decoration:none;white-space:nowrap}.td-crumb:hover{color:#2a2a2f}
.td-slash{color:#d0d0d3}
.td-crumbNow{font-weight:600;color:#2a2a2f;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:420px}
.td-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.td-round{width:34px;height:34px;flex:none;display:grid;place-items:center;border:0;border-radius:8px;background:#f6f6f6;color:#626266;cursor:pointer;text-decoration:none}
.td-round:hover{background:#ececec;color:#2a2a2f}.td-round:disabled{opacity:.6;cursor:default}
.td-btn{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 12px;border:0;border-radius:8px;background:#f6f6f6;color:#2a2a2f;font:inherit;font-size:13px;font-weight:500;text-decoration:none;cursor:pointer;white-space:nowrap}
.td-btn:hover{background:#ececec}.td-btn:disabled{opacity:.55;cursor:default}
.td-primary{background:#7856FF;color:#fff}.td-primary:hover{background:#6845f0}
.td-card{border:1px solid #e9e9e9;border-radius:12px;background:#fff;overflow:hidden}
.td-pad{padding:20px;font-size:14px;color:#626266}
.td-cardHead{padding:16px 20px;border-bottom:1px solid #f0f0f0;font-size:14px;font-weight:600}
.td-details{display:grid;grid-template-columns:minmax(260px,380px) minmax(0,1fr);gap:28px;padding:20px}
.td-details.is-solo{grid-template-columns:minmax(0,1fr)}
.td-msgLabel span{font-weight:400}
.td-preview{display:flex;flex-direction:column;padding:4px 16px;border-radius:10px;background:#fafafa;align-self:start;max-height:440px;overflow:auto}
.td-msg{display:flex;flex-direction:column;gap:5px;padding:12px 0}
.td-msg+.td-msg{border-top:1px solid #eeeeee}
.td-msgLabel{font-size:11px;font-weight:500;color:#8f8f91}
.td-msgText{margin:0;font-size:13px;line-height:19px;color:#2a2a2f;white-space:pre-wrap;overflow-wrap:anywhere}
.td-msgEmpty{margin:0;padding:28px 8px;text-align:center;font-size:13px;color:#8f8f91}
.td-meta{display:flex;flex-direction:column;gap:18px;min-width:0}
.td-metaGrid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px}
.td-metaGrid>div,.td-block{display:flex;flex-direction:column;gap:5px;min-width:0}
.td-k{font-size:12px;color:#8f8f91}
.td-v{display:inline-flex;align-items:center;flex-wrap:wrap;gap:6px;font-size:14px;color:#2a2a2f}
.td-dim{color:#8f8f91;font-size:12px}
.td-dot{width:8px;height:8px;border-radius:50%;background:#c9c9cc;flex:none}
.td-dot.is-live{background:#7856FF}.td-dot.is-kept{background:#3fb57e}.td-dot.is-default{background:#7856FF}.td-dot.is-stopped{background:#FF7557}
.td-verdict{display:inline-flex;align-items:center;height:20px;padding:0 7px;border-radius:4px;font-size:11px;font-weight:500;background:#f6f6f6;color:#626266}
.td-verdict.is-winning{background:#e7f5ee;color:#217d57}.td-verdict.is-promising{background:#edecfc;color:#463dbb}
.td-verdict.is-weak,.td-verdict.is-wrong{background:#fdeeea;color:#bc452d}
.td-chip{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:4px;background:#f6f6f6;color:#626266;font-size:12px;font-weight:500}
.td-result{font-variant-numeric:tabular-nums;color:#626266}.td-result b{color:#2a2a2f;font-weight:600}
.td-sep{color:#d0d0d3}
.td-aud{display:flex;flex-direction:column;gap:6px}
.td-audRow{display:flex;gap:12px;font-size:13px;line-height:19px}
.td-audLabel{flex:none;width:96px;color:#8f8f91}
.td-audValues{display:flex;flex-wrap:wrap;gap:2px 6px;min-width:0}
.td-audValue{display:inline-flex;align-items:center;gap:5px}
.td-audValue img{border-radius:50%}
.td-why{margin:0;font-size:14px;line-height:20px;color:#2a2a2f}
.td-why.is-empty{color:#8f8f91}
.td-whyLink{color:#7856FF;font-weight:500;text-decoration:none}.td-whyLink:hover{text-decoration:underline}
.td-why button{border:0;padding:0;background:transparent;color:#7856FF;font:inherit;font-weight:500;cursor:pointer}
.td-diff{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.td-diffName{font-size:13px;font-weight:500;color:#2a2a2f;text-decoration:none}.td-diffName:hover{color:#7856FF}
.td-diffRows{display:flex;flex-wrap:wrap;gap:6px}
.td-diffChip{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:4px;background:#f6f6f6;color:#8f8f91;font-size:12px}
.td-diffChip.is-changed{background:#edecfc;color:#463dbb;font-weight:500}
.td-sections .td-sec+.td-sec{border-top:1px solid #f0f0f0}
.td-secHead{display:flex;align-items:center;gap:10px;width:100%;min-height:56px;padding:0 20px;border:0;background:#fff;color:#2a2a2f;font:inherit;text-align:left;cursor:pointer}
.td-secHead:hover{background:#fafafa}
.td-secHead:focus{outline:none}.td-secHead:focus-visible{outline:2px solid #7856FF;outline-offset:-2px}
.td-chev{color:#8f8f91;transition:transform .15s;flex:none}
.td-sec.is-open .td-chev{transform:rotate(90deg)}
.td-secTitle{font-size:14px;font-weight:500}
.td-secRight{margin-left:auto;display:inline-flex;align-items:center;gap:8px}
.td-count{display:inline-flex;align-items:center;justify-content:center;min-width:22px;height:22px;padding:0 7px;border-radius:999px;background:#edecfc;color:#463dbb;font-size:12px;font-weight:600}
.td-secBody{padding:0 20px 18px}
.td-padSm{margin:0;padding:4px 0}
.td-importNote{margin:0;padding:14px 20px;border-top:1px solid #f0f0f0;font-size:13px;color:#8f8f91}
.td-secBody.is-grey .td-padSm{padding:12px 0}
.td-secBody.is-grey{margin:0;padding:6px 20px;background:#fafafa;border-top:1px solid #f0f0f0}
.td-recs{margin:0;padding:0;list-style:none;display:flex;flex-direction:column}
.td-recs li{display:flex;flex-direction:column;gap:2px;padding:12px 0;font-size:13px;line-height:19px;color:#626266}
.td-recs li+li{border-top:1px solid #eeeeee}
.td-recs b{color:#2a2a2f;font-weight:600}
.td-table{display:flex;flex-direction:column;font-size:13px}
.td-tr{display:grid;grid-template-columns:minmax(160px,1.6fr) repeat(4,minmax(80px,1fr));gap:12px;align-items:center;min-height:40px;padding:0 4px;border-bottom:1px solid #f4f4f4;font-variant-numeric:tabular-nums}
.td-tr:last-child{border-bottom:0}
.td-tr i{font-style:normal;color:#8f8f91;margin-left:4px}
.td-th{min-height:32px;color:#8f8f91;font-size:12px}
.td-strong{font-weight:500}
.td-funnel{margin:0 -20px}
.td-logBar{display:flex;justify-content:flex-end;margin-bottom:8px}
.td-search{display:inline-flex;align-items:center;gap:6px;height:32px;width:240px;padding:0 10px;border-radius:8px;background:#f6f6f6;color:#8f8f91}
.td-search input{flex:1;min-width:0;border:0;outline:0;background:transparent;font:inherit;font-size:13px;color:#2a2a2f}
.td-log{margin:0 -20px;padding:6px 0;list-style:none;max-height:460px;overflow:auto;background:#fafafa;border-top:1px solid #f0f0f0;font-size:13px}
.td-log li:hover{background:#f3f3f3}
.td-log li{display:grid;grid-template-columns:120px 100px minmax(0,1fr);gap:12px;align-items:baseline;padding:5px 20px}
.td-logTime{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;color:#8f8f91}
.td-logKind{font-weight:500}
.td-logKind.is-accepted{color:#463dbb}.td-logKind.is-replied{color:#217d57}.td-logKind.is-interested{color:#bc6a00}
.td-logWho{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.td-modalBg{position:fixed;inset:0;z-index:100;display:grid;place-items:center;padding:16px;background:#09090b33}
.td-modal{display:flex;flex-direction:column;gap:10px;width:min(480px,100%);padding:22px;border-radius:12px;background:#fff;box-shadow:0 12px 40px #0000001f}
.td-modalHead{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:6px}
.td-modalHead h3{margin:0;font-size:16px;font-weight:600}
.td-modalHead p{margin:4px 0 0;font-size:13px;color:#8f8f91}
.td-x{display:grid;place-items:center;width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:#8f8f91;cursor:pointer}.td-x:hover{background:#f6f6f6}
.td-label{font-size:13px;font-weight:500}
.td-seg{display:inline-flex;align-self:flex-start;gap:2px;padding:3px;margin-bottom:6px;border-radius:8px;background:#f6f6f6}
.td-seg button{height:28px;padding:0 12px;border:0;border-radius:6px;background:transparent;color:#626266;font:inherit;font-size:13px;font-weight:500;cursor:pointer}
.td-seg button.is-on{background:#fff;color:#2a2a2f;box-shadow:0 1px 2px #0000000f}
.td-text{width:100%;padding:10px 12px;border:0;border-radius:8px;background:#f6f6f6;color:#2a2a2f;font:inherit;font-size:14px;line-height:20px;resize:vertical;outline:0}
.td-text:focus{box-shadow:0 0 0 2px #7856FF55}
.td-hint{margin:-2px 0 0;font-size:12px;color:#8f8f91}
.td-err{margin:0;font-size:13px;color:#bc452d}
.td-modalFoot{display:flex;justify-content:flex-end;gap:8px;margin-top:8px}
@media(max-width:980px){.td-details{grid-template-columns:1fr}.td-metaGrid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:640px){.td-shell{padding:16px 16px 48px}.td-crumbNow{max-width:180px}.td-crumb,.td-slash{display:none}.td-tr{grid-template-columns:minmax(110px,1.4fr) repeat(4,minmax(52px,1fr));gap:8px}.td-log li{grid-template-columns:1fr;gap:0}.td-search{width:100%}.td-logBar{display:block}}
`;