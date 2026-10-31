"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, RefreshCw, Store } from "lucide-react";
import { CircleFlag } from "react-circle-flags";
import { collection, doc, getDocs, onSnapshot } from "firebase/firestore";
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

const printDate = (value: unknown) => {
  if (!value) return "";
  if (typeof value === "object" && value !== null && "toDate" in value && typeof (value as {toDate?: unknown}).toDate === "function") {
    return ((value as {toDate: () => Date}).toDate()).toLocaleDateString();
  }
  const when = value instanceof Date ? value : typeof value === "number" ? new Date(value < 1e10 ? value * 1000 : value) : new Date(String(value));
  return Number.isFinite(when.getTime()) ? when.toLocaleDateString() : "";
};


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


async function readFunnelData(orgId: string, wsId: string, marketId: string): Promise<{ data: FunnelData; chatsAvailable: boolean; mapLeads: MarketMapLead[]; activityEvents: OutreachActivityEvent[] }> {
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
    const attributedAgent = clean(raw.prospectingAgentId);
    let attributedId = attributedAgent && agentsById.has(attributedAgent) ? attributedAgent : "__other__";
    if (attributedId === "__other__" && !(attributedAgent && agentsById.has(attributedAgent)) && soleMarket[channel]) {
      attributedId = soleMarket[channel]!;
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
  return { data, chatsAvailable, mapLeads, activityEvents };
}

// Top of the report: Visitors-style toolbar + stats, then the Stanley funnel
// full width and big, then the gap callout. Counts come from real outreach.
function FunnelHero({ data, isLoading, error, chatsAvailable, refreshedAt, onRefresh, title, running, children }: {
  data: FunnelData;
  isLoading: boolean;
  error: string;
  chatsAvailable: boolean;
  refreshedAt: number;
  onRefresh: () => void;
  title: string;
  running: boolean;
  children?: React.ReactNode;
}) {
  const channels: MarketChannel[] = ["linkedin", "reddit"];
  const present = channels.filter(channel => data[channel].contacted > 0);
  const [tab, setTab] = useState<MarketChannel>("linkedin");
  const active = present.includes(tab) ? tab : present[0] || "linkedin";
  const current = data[active];
  const stages = active === "linkedin"
    ? [
        { title: "Contacted", count: current.contacted, color: "#8881FE" },
        { title: "Accepted", count: current.accepted, color: "#286CFB" },
        { title: "Replied", count: current.replied, color: "#00C5DF" },
        { title: "Interested", count: current.interested, color: "#FFA62B" },
      ]
    : [
        { title: "Messages sent", count: current.contacted, color: "#8881FE" },
        { title: "Replied", count: current.replied, color: "#286CFB" },
        { title: "Interested", count: current.interested, color: "#00C5DF" },
      ];
  const funnelCounts = active === "linkedin"
    ? { reached: current.contacted, visited: current.accepted, signups: current.replied, paid: current.interested }
    : { reached: current.contacted, visited: current.replied, signups: current.interested, paid: 0 };
  const stageLabels = active === "linkedin"
    ? { reached: "Contacted", visited: "Accepted", signups: "Replied", paid: "Interested" }
    : { reached: "Messages sent", visited: "Replied", signups: "Interested", paid: "" };
  // For LinkedIn, the first gap is invitations awaiting acceptance, not a
  // definitively lost customer. Stages are observations, not outcomes.
  const stepNames = active === "linkedin"
    ? ["acceptance", "a reply", "interest"] : ["a reply", "interest"];
  const gaps = stages.slice(0, -1).map((stage, index) => ({
    index,
    step: stepNames[index],
    awaiting: Math.max(0, stage.count - stages[index + 1].count),
    rate: stage.count ? (stage.count - stages[index + 1].count) / stage.count : -1,
    of: stage.count,
  }));
  const biggest = gaps.filter(gap => gap.of > 0).sort((a, b) => b.rate - a.rate)[0];
  const first = Math.max(1, stages[0].count);
  return (
    <>
      <div className="mtd-top">
        <div className="mtd-bar">
          <div className="mtd-barLeft">
            <Link href="/admin/reports" className="mtd-round" aria-label="Back to reports" title="Back to reports"><ArrowLeft size={16} /></Link>
            <span className="mtd-pill" title={title}>{title}</span>
          </div>
          <div className="mtd-barRight">
            {present.length > 1 ? (
              <div className="mtd-channel-tabs" role="group" aria-label="Outreach channel">
                {present.map(channel => (
                  <button key={channel} type="button" aria-pressed={active === channel}
                    className={active === channel ? "is-active" : ""} onClick={() => setTab(channel)}>
                    {channel === "linkedin" ? "LinkedIn" : "Reddit"}
                  </button>
                ))}
              </div>
            ) : null}
            <span className={running ? "mtd-status active" : "mtd-status"}>{running ? "Testing now" : "Paused or completed"}</span>
            <button type="button" className="mtd-round" disabled={isLoading} onClick={onRefresh}
              aria-label="Refresh data" title={isLoading ? "Updating…" : "Refresh data"}>
              <RefreshCw size={15} strokeWidth={1.8} className={isLoading ? "mtd-spin" : ""} />
            </button>
          </div>
        </div>
        <div className="mtd-stats">
          {stages.map((stage, index) => (
            <div key={stage.title} className="mtd-stat">
              <span className="mtd-statLabel">{stage.title}<i style={{ background: stage.color }} /></span>
              <span className="mtd-statValue">{stage.count.toLocaleString("en-US")}</span>
              <span className={`mtd-statPct ${index && stage.count ? "is-up" : ""}`}>
                {index ? `${Math.round((stage.count / first) * 1000) / 10}%` : "100%"}
              </span>
            </div>
          ))}
        </div>
        {error ? <p className="mtd-funnel-error" role="alert">{error}</p> : null}
      </div>

      <section className="mtd-funnel-bleed" aria-label="Outreach funnel">
        {isLoading && !refreshedAt ? <div className="mtd-funnel-empty">Loading outreach activity…</div> :
          !present.length ? <div className="mtd-funnel-empty">No confirmed outreach is recorded for this market test yet.</div> : (
            <StanlyChart funnelCounts={funnelCounts} stageLabels={stageLabels}
              stageCount={active === "linkedin" ? 4 : 3} height={480} bleed />
          )}
      </section>

      <div className="mtd-wrap">
        <div className="mtd-grid">
          <section className="mtd-vcard" aria-label="Where outreach stalls">
            <div className="mtd-vcardHead">
              <span className="mtd-vcardTitle">
                {present.length && biggest && biggest.awaiting > 0
                  ? <>{biggest.awaiting} <span className="mtd-muted">awaiting {biggest.step}</span></>
                  : "Funnel"}
              </span>
              <span className="mtd-linkPill">{active === "linkedin" ? "LinkedIn" : "Reddit"}</span>
            </div>
            <div className="mtd-rows">
              {stages.map((stage, index) => (
                <div key={stage.title} className="mtd-row">
                  <span className="mtd-rowDot" style={{ background: stage.color }} />
                  <span className="mtd-rowTitle">{stage.title}</span>
                  <span className="mtd-rowPct">{index ? `${Math.round((stage.count / first) * 1000) / 10}%` : "100%"}</span>
                  <span className="mtd-rowNum">{stage.count.toLocaleString("en-US")}</span>
                </div>
              ))}
            </div>
            <p className="mtd-cardNote">
              “Not yet advanced” can mean someone is still pending, not that they dropped out.
              {!chatsAvailable ? " Some conversations couldn't be read, so replies may be undercounted." : ""}
              {refreshedAt ? ` Updated ${new Date(refreshedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.` : ""}
            </p>
          </section>
          {children}
        </div>
      </div>
    </>
  );
}

export default function MarketTestDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { organisationId, workspaceId } = useWorkspace();
  const orgId = typeof organisationId === "string" ? organisationId : "";
  const wsId = typeof workspaceId === "string" ? workspaceId : "";
  const [market, setMarket] = useState<MarketRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [funnelData, setFunnelData] = useState<FunnelData>(EMPTY_FUNNEL);
  const [mapLeads, setMapLeads] = useState<MarketMapLead[]>([]);
  const [activityEvents, setActivityEvents] = useState<OutreachActivityEvent[]>([]);
  const [funnelLoading, setFunnelLoading] = useState(true);
  const [funnelError, setFunnelError] = useState("");
  const [chatsAvailable, setChatsAvailable] = useState(true);
  const [funnelUpdatedAt, setFunnelUpdatedAt] = useState(0);
  const [reloadFunnel, setReloadFunnel] = useState(0);
  useEffect(() => {
    if (!orgId || !wsId || !id) return;
    let current = true;
    setFunnelLoading(true);
    setFunnelError("");
    void readFunnelData(orgId, wsId, id).then(({ data, chatsAvailable, mapLeads, activityEvents }) => {
      if (!current) return;
      setFunnelData(data);
      setMapLeads(mapLeads);
      setActivityEvents(activityEvents);
      setChatsAvailable(chatsAvailable);
      setFunnelUpdatedAt(Date.now());
    }).catch(error => {
      if (current) setFunnelError(error instanceof Error ? error.message : "Could not load outreach funnel.");
    }).finally(() => { if (current) setFunnelLoading(false); });
    return () => { current = false; };
  }, [orgId, wsId, id, reloadFunnel]);

  useEffect(() => {
    if (!id || !orgId || !wsId) return;
    if (id === "__other__") {
      setMarket({ name: "Earlier outreach", description: "Previous outreach without a linked market test." });
      setLoading(false);
      setFailed(false);
      return;
    }
    setLoading(true);
    setFailed(false);
    // Market test IDs originate from Agents documents on the Reports overview.
    const marketRef = doc(db, "Organisation", orgId, "WorkSpace", wsId, "Agents", id);
    return onSnapshot(marketRef, (snapshot) => {
      setMarket(snapshot.exists() ? snapshot.data() as MarketRecord : null);
      setLoading(false);
    }, () => {
      setMarket(null);
      setFailed(true);
      setLoading(false);
    });
  }, [id, orgId, wsId]);

  const status = clean(market?.status).toLowerCase();
  const running = market?.active !== false && (market?.active === true || ["active", "running", "live"].includes(status)) && !["paused", "disabled", "stopped"].includes(status);
  const fields = [
    { label: "Industry", values: texts(market?.industry) },
    { label: "Roles", values: texts(market?.titles) },
    { label: "Locations", values: texts(market?.locations) },
    { label: "Company size", values: texts(market?.companySizes) },
    { label: "Sources", values: texts(market?.sources) },
  ].filter(item => item.values.length);

  return (
    <main className="mtd-page">
      <style>{CSS}</style>
      {loading ? (
        <div className="mtd-shell"><Link href="/admin/reports" className="mtd-back"><ArrowLeft size={16} /> Back to reports</Link><section className="mtd-card">Loading market test…</section></div>
      ) : failed ? (
        <div className="mtd-shell"><Link href="/admin/reports" className="mtd-back"><ArrowLeft size={16} /> Back to reports</Link><section className="mtd-card">Couldn’t load this market test. Check your access and try again.</section></div>
      ) : !market ? (
        <div className="mtd-shell"><Link href="/admin/reports" className="mtd-back"><ArrowLeft size={16} /> Back to reports</Link><section className="mtd-card">This market test is no longer available.</section></div>
      ) : (
        <>
          <FunnelHero data={funnelData} isLoading={funnelLoading} error={funnelError}
            chatsAvailable={chatsAvailable} refreshedAt={funnelUpdatedAt}
            onRefresh={() => setReloadFunnel(current => current + 1)}
            title={clean(market.name) || "Untitled market"} running={running}>
            <section className="mtd-vcard" aria-label="Market test details">
              <div className="mtd-vcardHead">
                <span className="mtd-vcardTitle">Targeting</span>
                {printDate(market.createdAt || market.startedAt)
                  ? <span className="mtd-linkPill">Started {printDate(market.createdAt || market.startedAt)}</span> : null}
              </div>
              <div className="mtd-rows">
                {fields.map(({ label, values }) => (
                  <div key={label} className="mtd-row mtd-row-tall">
                    <span className="mtd-rowTitle mtd-rowLabel">{label}</span>
                    <span className="mtd-rowValues">
                      {values.map((value, index) => (
                        <span key={`${label}-${value}-${index}`} className="mtd-field-value">
                          {label === "Locations" && countryFlagCode(value) ? (
                            <CircleFlag countryCode={countryFlagCode(value)} height={16} width={16} />
                          ) : null}
                          {label === "Roles" && value.trim().toLowerCase() === "owner" ? (
                            <Store size={14} strokeWidth={1.9} aria-hidden="true" />
                          ) : null}
                          <span>{label === "Sources" && value.toLowerCase() === "linkedin" ? "LinkedIn" : value}{index < values.length - 1 ? "," : ""}</span>
                        </span>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
              {clean(market.description) ? <p className="mtd-cardNote">{clean(market.description)}</p> : null}
            </section>
          </FunnelHero>
          <div className="mtd-wrap mtd-wrap-end">
            <OutreachActivityChart events={activityEvents} totals={funnelData} loading={funnelLoading} />
            <MarketLocationMap leads={mapLeads} loading={funnelLoading} />
          </div>
        </>
      )}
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