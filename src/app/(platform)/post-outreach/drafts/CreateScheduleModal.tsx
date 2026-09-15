"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { CircleFlag } from "react-circle-flags";
import { createPortal } from "react-dom";
import { getFunctions, httpsCallable } from "firebase/functions";

import { auth } from "@/lib/firebaseClient";

export type ScheduleDraftPost = {
  id: string;
  subreddit: string;
  status?: string;
  scheduledForMs?: number;
  timezone?: string;
};

export type ScheduleWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

type CreateScheduleModalProps = {
  open: boolean;
  onClose: () => void;
  onScheduled?: () => void;
  draft: ScheduleDraftPost | null;
  workspaceContext: ScheduleWorkspaceContext | null;
  subreddit: string;
  title: string;
  body: string;
};

type AppSelectOption = {
  value: string;
  label: string;
  countryCode?: string;
};

type AppSelectProps = {
  value: string;
  options: AppSelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  placement?: "auto" | "up" | "down";
  searchable?: boolean;
  searchPlaceholder?: string;
  menuMaxHeight?: number;
};

const TIMEZONE_COUNTRY_CODES: Record<string, string> = {
  'Africa/Abidjan': 'ci',
  'Africa/Accra': 'gh',
  'Africa/Addis_Ababa': 'et',
  'Africa/Algiers': 'dz',
  'Africa/Asmara': 'er',
  'Africa/Asmera': 'er',
  'Africa/Bamako': 'ml',
  'Africa/Bangui': 'cf',
  'Africa/Banjul': 'gm',
  'Africa/Bissau': 'gw',
  'Africa/Blantyre': 'mw',
  'Africa/Brazzaville': 'cg',
  'Africa/Bujumbura': 'bi',
  'Africa/Cairo': 'eg',
  'Africa/Casablanca': 'ma',
  'Africa/Ceuta': 'es',
  'Africa/Conakry': 'gn',
  'Africa/Dakar': 'sn',
  'Africa/Dar_es_Salaam': 'tz',
  'Africa/Djibouti': 'dj',
  'Africa/Douala': 'cm',
  'Africa/El_Aaiun': 'eh',
  'Africa/Freetown': 'sl',
  'Africa/Gaborone': 'bw',
  'Africa/Harare': 'zw',
  'Africa/Johannesburg': 'za',
  'Africa/Juba': 'ss',
  'Africa/Kampala': 'ug',
  'Africa/Khartoum': 'sd',
  'Africa/Kigali': 'rw',
  'Africa/Kinshasa': 'cd',
  'Africa/Lagos': 'ng',
  'Africa/Libreville': 'ga',
  'Africa/Lome': 'tg',
  'Africa/Luanda': 'ao',
  'Africa/Lubumbashi': 'cd',
  'Africa/Lusaka': 'zm',
  'Africa/Malabo': 'gq',
  'Africa/Maputo': 'mz',
  'Africa/Maseru': 'ls',
  'Africa/Mbabane': 'sz',
  'Africa/Mogadishu': 'so',
  'Africa/Monrovia': 'lr',
  'Africa/Nairobi': 'ke',
  'Africa/Ndjamena': 'td',
  'Africa/Niamey': 'ne',
  'Africa/Nouakchott': 'mr',
  'Africa/Ouagadougou': 'bf',
  'Africa/Porto-Novo': 'bj',
  'Africa/Sao_Tome': 'st',
  'Africa/Tripoli': 'ly',
  'Africa/Tunis': 'tn',
  'Africa/Windhoek': 'na',
  'America/Adak': 'us',
  'America/Anchorage': 'us',
  'America/Anguilla': 'ai',
  'America/Antigua': 'ag',
  'America/Araguaina': 'br',
  'America/Argentina/Buenos_Aires': 'ar',
  'America/Argentina/Catamarca': 'ar',
  'America/Argentina/Cordoba': 'ar',
  'America/Argentina/Jujuy': 'ar',
  'America/Argentina/La_Rioja': 'ar',
  'America/Argentina/Mendoza': 'ar',
  'America/Argentina/Rio_Gallegos': 'ar',
  'America/Argentina/Salta': 'ar',
  'America/Argentina/San_Juan': 'ar',
  'America/Argentina/San_Luis': 'ar',
  'America/Argentina/Tucuman': 'ar',
  'America/Argentina/Ushuaia': 'ar',
  'America/Aruba': 'aw',
  'America/Asuncion': 'py',
  'America/Atikokan': 'ca',
  'America/Bahia': 'br',
  'America/Bahia_Banderas': 'mx',
  'America/Barbados': 'bb',
  'America/Belem': 'br',
  'America/Belize': 'bz',
  'America/Blanc-Sablon': 'ca',
  'America/Boa_Vista': 'br',
  'America/Bogota': 'co',
  'America/Boise': 'us',
  'America/Buenos_Aires': 'ar',
  'America/Cambridge_Bay': 'ca',
  'America/Campo_Grande': 'br',
  'America/Cancun': 'mx',
  'America/Caracas': 've',
  'America/Catamarca': 'ar',
  'America/Cayenne': 'gf',
  'America/Cayman': 'ky',
  'America/Chicago': 'us',
  'America/Chihuahua': 'mx',
  'America/Ciudad_Juarez': 'mx',
  'America/Coral_Harbour': 'ca',
  'America/Cordoba': 'ar',
  'America/Costa_Rica': 'cr',
  'America/Coyhaique': 'cl',
  'America/Creston': 'ca',
  'America/Cuiaba': 'br',
  'America/Curacao': 'cw',
  'America/Danmarkshavn': 'gl',
  'America/Dawson': 'ca',
  'America/Dawson_Creek': 'ca',
  'America/Denver': 'us',
  'America/Detroit': 'us',
  'America/Dominica': 'dm',
  'America/Edmonton': 'ca',
  'America/Eirunepe': 'br',
  'America/El_Salvador': 'sv',
  'America/Fort_Nelson': 'ca',
  'America/Fortaleza': 'br',
  'America/Glace_Bay': 'ca',
  'America/Godthab': 'gl',
  'America/Goose_Bay': 'ca',
  'America/Grand_Turk': 'tc',
  'America/Grenada': 'gd',
  'America/Guadeloupe': 'gp',
  'America/Guatemala': 'gt',
  'America/Guayaquil': 'ec',
  'America/Guyana': 'gy',
  'America/Halifax': 'ca',
  'America/Havana': 'cu',
  'America/Hermosillo': 'mx',
  'America/Indiana/Indianapolis': 'us',
  'America/Indiana/Knox': 'us',
  'America/Indiana/Marengo': 'us',
  'America/Indiana/Petersburg': 'us',
  'America/Indiana/Tell_City': 'us',
  'America/Indiana/Vevay': 'us',
  'America/Indiana/Vincennes': 'us',
  'America/Indiana/Winamac': 'us',
  'America/Indianapolis': 'us',
  'America/Inuvik': 'ca',
  'America/Iqaluit': 'ca',
  'America/Jamaica': 'jm',
  'America/Jujuy': 'ar',
  'America/Juneau': 'us',
  'America/Kentucky/Louisville': 'us',
  'America/Kentucky/Monticello': 'us',
  'America/Kralendijk': 'bq',
  'America/La_Paz': 'bo',
  'America/Lima': 'pe',
  'America/Los_Angeles': 'us',
  'America/Louisville': 'us',
  'America/Lower_Princes': 'sx',
  'America/Maceio': 'br',
  'America/Managua': 'ni',
  'America/Manaus': 'br',
  'America/Marigot': 'mf',
  'America/Martinique': 'mq',
  'America/Matamoros': 'mx',
  'America/Mazatlan': 'mx',
  'America/Mendoza': 'ar',
  'America/Menominee': 'us',
  'America/Merida': 'mx',
  'America/Metlakatla': 'us',
  'America/Mexico_City': 'mx',
  'America/Miquelon': 'pm',
  'America/Moncton': 'ca',
  'America/Monterrey': 'mx',
  'America/Montevideo': 'uy',
  'America/Montserrat': 'ms',
  'America/Nassau': 'bs',
  'America/New_York': 'us',
  'America/Nome': 'us',
  'America/Noronha': 'br',
  'America/North_Dakota/Beulah': 'us',
  'America/North_Dakota/Center': 'us',
  'America/North_Dakota/New_Salem': 'us',
  'America/Nuuk': 'gl',
  'America/Ojinaga': 'mx',
  'America/Panama': 'pa',
  'America/Paramaribo': 'sr',
  'America/Phoenix': 'us',
  'America/Port-au-Prince': 'ht',
  'America/Port_of_Spain': 'tt',
  'America/Porto_Velho': 'br',
  'America/Puerto_Rico': 'pr',
  'America/Punta_Arenas': 'cl',
  'America/Rankin_Inlet': 'ca',
  'America/Recife': 'br',
  'America/Regina': 'ca',
  'America/Resolute': 'ca',
  'America/Rio_Branco': 'br',
  'America/Santarem': 'br',
  'America/Santiago': 'cl',
  'America/Santo_Domingo': 'do',
  'America/Sao_Paulo': 'br',
  'America/Scoresbysund': 'gl',
  'America/Sitka': 'us',
  'America/St_Barthelemy': 'bl',
  'America/St_Johns': 'ca',
  'America/St_Kitts': 'kn',
  'America/St_Lucia': 'lc',
  'America/St_Thomas': 'vi',
  'America/St_Vincent': 'vc',
  'America/Swift_Current': 'ca',
  'America/Tegucigalpa': 'hn',
  'America/Thule': 'gl',
  'America/Tijuana': 'mx',
  'America/Toronto': 'ca',
  'America/Tortola': 'vg',
  'America/Vancouver': 'ca',
  'America/Whitehorse': 'ca',
  'America/Winnipeg': 'ca',
  'America/Yakutat': 'us',
  'Antarctica/Casey': 'aq',
  'Antarctica/Davis': 'aq',
  'Antarctica/DumontDUrville': 'aq',
  'Antarctica/Macquarie': 'au',
  'Antarctica/Mawson': 'aq',
  'Antarctica/McMurdo': 'aq',
  'Antarctica/Palmer': 'aq',
  'Antarctica/Rothera': 'aq',
  'Antarctica/Syowa': 'aq',
  'Antarctica/Troll': 'aq',
  'Antarctica/Vostok': 'aq',
  'Arctic/Longyearbyen': 'sj',
  'Asia/Aden': 'ye',
  'Asia/Almaty': 'kz',
  'Asia/Amman': 'jo',
  'Asia/Anadyr': 'ru',
  'Asia/Aqtau': 'kz',
  'Asia/Aqtobe': 'kz',
  'Asia/Ashgabat': 'tm',
  'Asia/Atyrau': 'kz',
  'Asia/Baghdad': 'iq',
  'Asia/Bahrain': 'bh',
  'Asia/Baku': 'az',
  'Asia/Bangkok': 'th',
  'Asia/Barnaul': 'ru',
  'Asia/Beirut': 'lb',
  'Asia/Bishkek': 'kg',
  'Asia/Brunei': 'bn',
  'Asia/Calcutta': 'in',
  'Asia/Chita': 'ru',
  'Asia/Colombo': 'lk',
  'Asia/Damascus': 'sy',
  'Asia/Dhaka': 'bd',
  'Asia/Dili': 'tl',
  'Asia/Dubai': 'ae',
  'Asia/Dushanbe': 'tj',
  'Asia/Famagusta': 'cy',
  'Asia/Gaza': 'ps',
  'Asia/Hebron': 'ps',
  'Asia/Ho_Chi_Minh': 'vn',
  'Asia/Hong_Kong': 'hk',
  'Asia/Hovd': 'mn',
  'Asia/Irkutsk': 'ru',
  'Asia/Jakarta': 'id',
  'Asia/Jayapura': 'id',
  'Asia/Jerusalem': 'il',
  'Asia/Kabul': 'af',
  'Asia/Kamchatka': 'ru',
  'Asia/Karachi': 'pk',
  'Asia/Kathmandu': 'np',
  'Asia/Katmandu': 'np',
  'Asia/Khandyga': 'ru',
  'Asia/Kolkata': 'in',
  'Asia/Krasnoyarsk': 'ru',
  'Asia/Kuala_Lumpur': 'my',
  'Asia/Kuching': 'my',
  'Asia/Kuwait': 'kw',
  'Asia/Macau': 'mo',
  'Asia/Magadan': 'ru',
  'Asia/Makassar': 'id',
  'Asia/Manila': 'ph',
  'Asia/Muscat': 'om',
  'Asia/Nicosia': 'cy',
  'Asia/Novokuznetsk': 'ru',
  'Asia/Novosibirsk': 'ru',
  'Asia/Omsk': 'ru',
  'Asia/Oral': 'kz',
  'Asia/Phnom_Penh': 'kh',
  'Asia/Pontianak': 'id',
  'Asia/Pyongyang': 'kp',
  'Asia/Qatar': 'qa',
  'Asia/Qostanay': 'kz',
  'Asia/Qyzylorda': 'kz',
  'Asia/Rangoon': 'mm',
  'Asia/Riyadh': 'sa',
  'Asia/Saigon': 'vn',
  'Asia/Sakhalin': 'ru',
  'Asia/Samarkand': 'uz',
  'Asia/Seoul': 'kr',
  'Asia/Shanghai': 'cn',
  'Asia/Singapore': 'sg',
  'Asia/Srednekolymsk': 'ru',
  'Asia/Taipei': 'tw',
  'Asia/Tashkent': 'uz',
  'Asia/Tbilisi': 'ge',
  'Asia/Tehran': 'ir',
  'Asia/Thimphu': 'bt',
  'Asia/Tokyo': 'jp',
  'Asia/Tomsk': 'ru',
  'Asia/Ulaanbaatar': 'mn',
  'Asia/Urumqi': 'cn',
  'Asia/Ust-Nera': 'ru',
  'Asia/Vientiane': 'la',
  'Asia/Vladivostok': 'ru',
  'Asia/Yakutsk': 'ru',
  'Asia/Yangon': 'mm',
  'Asia/Yekaterinburg': 'ru',
  'Asia/Yerevan': 'am',
  'Atlantic/Azores': 'pt',
  'Atlantic/Bermuda': 'bm',
  'Atlantic/Canary': 'es',
  'Atlantic/Cape_Verde': 'cv',
  'Atlantic/Faeroe': 'fo',
  'Atlantic/Faroe': 'fo',
  'Atlantic/Madeira': 'pt',
  'Atlantic/Reykjavik': 'is',
  'Atlantic/South_Georgia': 'gs',
  'Atlantic/St_Helena': 'sh',
  'Atlantic/Stanley': 'fk',
  'Australia/Adelaide': 'au',
  'Australia/Brisbane': 'au',
  'Australia/Broken_Hill': 'au',
  'Australia/Darwin': 'au',
  'Australia/Eucla': 'au',
  'Australia/Hobart': 'au',
  'Australia/Lindeman': 'au',
  'Australia/Lord_Howe': 'au',
  'Australia/Melbourne': 'au',
  'Australia/Perth': 'au',
  'Australia/Sydney': 'au',
  'Etc/GMT': 'un',
  'Etc/UTC': 'un',
  'Europe/Amsterdam': 'nl',
  'Europe/Andorra': 'ad',
  'Europe/Astrakhan': 'ru',
  'Europe/Athens': 'gr',
  'Europe/Belgrade': 'rs',
  'Europe/Berlin': 'de',
  'Europe/Bratislava': 'sk',
  'Europe/Brussels': 'be',
  'Europe/Bucharest': 'ro',
  'Europe/Budapest': 'hu',
  'Europe/Busingen': 'de',
  'Europe/Chisinau': 'md',
  'Europe/Copenhagen': 'dk',
  'Europe/Dublin': 'ie',
  'Europe/Gibraltar': 'gi',
  'Europe/Guernsey': 'gg',
  'Europe/Helsinki': 'fi',
  'Europe/Isle_of_Man': 'im',
  'Europe/Istanbul': 'tr',
  'Europe/Jersey': 'je',
  'Europe/Kaliningrad': 'ru',
  'Europe/Kiev': 'ua',
  'Europe/Kirov': 'ru',
  'Europe/Kyiv': 'ua',
  'Europe/Lisbon': 'pt',
  'Europe/Ljubljana': 'si',
  'Europe/London': 'gb',
  'Europe/Luxembourg': 'lu',
  'Europe/Madrid': 'es',
  'Europe/Malta': 'mt',
  'Europe/Mariehamn': 'ax',
  'Europe/Minsk': 'by',
  'Europe/Monaco': 'mc',
  'Europe/Moscow': 'ru',
  'Europe/Oslo': 'no',
  'Europe/Paris': 'fr',
  'Europe/Podgorica': 'me',
  'Europe/Prague': 'cz',
  'Europe/Riga': 'lv',
  'Europe/Rome': 'it',
  'Europe/Samara': 'ru',
  'Europe/San_Marino': 'sm',
  'Europe/Sarajevo': 'ba',
  'Europe/Saratov': 'ru',
  'Europe/Simferopol': 'ua',
  'Europe/Skopje': 'mk',
  'Europe/Sofia': 'bg',
  'Europe/Stockholm': 'se',
  'Europe/Tallinn': 'ee',
  'Europe/Tirane': 'al',
  'Europe/Ulyanovsk': 'ru',
  'Europe/Vaduz': 'li',
  'Europe/Vatican': 'va',
  'Europe/Vienna': 'at',
  'Europe/Vilnius': 'lt',
  'Europe/Volgograd': 'ru',
  'Europe/Warsaw': 'pl',
  'Europe/Zagreb': 'hr',
  'Europe/Zurich': 'ch',
  'GMT': 'un',
  'Indian/Antananarivo': 'mg',
  'Indian/Chagos': 'io',
  'Indian/Christmas': 'cx',
  'Indian/Cocos': 'cc',
  'Indian/Comoro': 'km',
  'Indian/Kerguelen': 'tf',
  'Indian/Mahe': 'sc',
  'Indian/Maldives': 'mv',
  'Indian/Mauritius': 'mu',
  'Indian/Mayotte': 'yt',
  'Indian/Reunion': 're',
  'Pacific/Apia': 'ws',
  'Pacific/Auckland': 'nz',
  'Pacific/Bougainville': 'pg',
  'Pacific/Chatham': 'nz',
  'Pacific/Chuuk': 'fm',
  'Pacific/Easter': 'cl',
  'Pacific/Efate': 'vu',
  'Pacific/Enderbury': 'ki',
  'Pacific/Fakaofo': 'tk',
  'Pacific/Fiji': 'fj',
  'Pacific/Funafuti': 'tv',
  'Pacific/Galapagos': 'ec',
  'Pacific/Gambier': 'pf',
  'Pacific/Guadalcanal': 'sb',
  'Pacific/Guam': 'gu',
  'Pacific/Honolulu': 'us',
  'Pacific/Kanton': 'ki',
  'Pacific/Kiritimati': 'ki',
  'Pacific/Kosrae': 'fm',
  'Pacific/Kwajalein': 'mh',
  'Pacific/Majuro': 'mh',
  'Pacific/Marquesas': 'pf',
  'Pacific/Midway': 'um',
  'Pacific/Nauru': 'nr',
  'Pacific/Niue': 'nu',
  'Pacific/Norfolk': 'nf',
  'Pacific/Noumea': 'nc',
  'Pacific/Pago_Pago': 'as',
  'Pacific/Palau': 'pw',
  'Pacific/Pitcairn': 'pn',
  'Pacific/Pohnpei': 'fm',
  'Pacific/Ponape': 'fm',
  'Pacific/Port_Moresby': 'pg',
  'Pacific/Rarotonga': 'ck',
  'Pacific/Saipan': 'mp',
  'Pacific/Tahiti': 'pf',
  'Pacific/Tarawa': 'ki',
  'Pacific/Tongatapu': 'to',
  'Pacific/Truk': 'fm',
  'Pacific/Wake': 'um',
  'Pacific/Wallis': 'wf',
  'UTC': 'un',
};

function getTimeZoneCountryCode(timeZone: string) {
  return TIMEZONE_COUNTRY_CODES[timeZone] || "un";
}

// Regions where a 12-hour clock with AM/PM is the common/default UI convention.
// The stored scheduleHour stays 00-23 internally so scheduling logic is unchanged.
const TWELVE_HOUR_COUNTRY_CODES = new Set([
  "au",
  "bd",
  "ca",
  "co",
  "eg",
  "gb",
  "gh",
  "hk",
  "ie",
  "in",
  "jo",
  "ke",
  "kw",
  "lb",
  "my",
  "ng",
  "nz",
  "ph",
  "pk",
  "pr",
  "sa",
  "sg",
  "tt",
  "tw",
  "us",
  "za",
]);

function timeZoneUsesTwelveHourClock(timeZone: string) {
  return TWELVE_HOUR_COUNTRY_CODES.has(getTimeZoneCountryCode(timeZone));
}

function toTwelveHourValue(hour24: string) {
  const hour = Number(hour24);
  const normalized = hour % 12 || 12;
  return pad2(normalized);
}

function toTwentyFourHourValue(hour12: string, period: "AM" | "PM") {
  const parsed = Number(hour12);
  const normalized = parsed % 12;
  return pad2(period === "PM" ? normalized + 12 : normalized);
}

function pad2(value: number) {
  return String(value).padStart(2, "0");
}

function toDateKey(date: Date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function getTimeZoneOffsetMs(date: Date, timeZone: string) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });

  const values: Record<string, number> = {};

  for (const part of formatter.formatToParts(date)) {
    if (part.type !== "literal") values[part.type] = Number(part.value);
  }

  const asUtc = Date.UTC(
    values.year,
    values.month - 1,
    values.day,
    values.hour,
    values.minute,
    values.second,
  );

  return asUtc - date.getTime();
}

function getZonedWallClockParts(
  date: Date,
  timeZone: string,
) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });

  const values: Record<string, string> = {};

  for (const part of formatter.formatToParts(date)) {
    if (part.type !== "literal") values[part.type] = part.value;
  }

  return {
    dateKey: `${values.year}-${values.month}-${values.day}`,
    hour: values.hour,
    minute: values.minute,
  };
}

function zonedDateTimeToIso(
  dateKey: string,
  hour: string,
  minute: string,
  timeZone: string,
) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const hourNumber = Number(hour);
  const minuteNumber = Number(minute);

  if (
    !year ||
    !month ||
    !day ||
    !Number.isInteger(hourNumber) ||
    !Number.isInteger(minuteNumber)
  ) {
    throw new Error("Choose a valid date and time.");
  }

  const wallClockUtc = new Date(
    Date.UTC(year, month - 1, day, hourNumber, minuteNumber, 0),
  );

  let offset = getTimeZoneOffsetMs(wallClockUtc, timeZone);
  let instant = new Date(wallClockUtc.getTime() - offset);

  const correctedOffset = getTimeZoneOffsetMs(instant, timeZone);
  if (correctedOffset !== offset) {
    instant = new Date(wallClockUtc.getTime() - correctedOffset);
  }

  return instant.toISOString();
}

function getSupportedTimeZones(currentTimeZone: string) {
  const intl = Intl as typeof Intl & {
    supportedValuesOf?: (key: "timeZone") => string[];
  };

  const supported =
    typeof intl.supportedValuesOf === "function"
      ? intl.supportedValuesOf("timeZone")
      : [
          "Europe/Berlin",
          "Europe/London",
          "America/New_York",
          "America/Chicago",
          "America/Denver",
          "America/Los_Angeles",
          "Asia/Dubai",
          "Asia/Singapore",
          "Asia/Tokyo",
          "Australia/Sydney",
          "UTC",
        ];

  return Array.from(new Set([currentTimeZone, ...supported])).filter(Boolean);
}

function CompactSelect({
  value,
  options,
  onChange,
  disabled = false,
  placement = "auto",
  searchable = false,
  searchPlaceholder = "Search…",
  menuMaxHeight = 220,
}: AppSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const selected = options.find((option) => option.value === value);

  const filteredOptions = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    if (!searchable || !normalizedQuery) return options;

    return options.filter((option) =>
      `${option.label} ${option.value}`.toLowerCase().includes(normalizedQuery),
    );
  }, [options, query, searchable]);

  const updateMenuPosition = () => {
    const button = buttonRef.current;
    if (!button || typeof window === "undefined") return;

    const rect = button.getBoundingClientRect();
    const gap = 6;
    const viewportPadding = 8;
    const spaceBelow = window.innerHeight - rect.bottom - gap - viewportPadding;
    const spaceAbove = rect.top - gap - viewportPadding;
    const openUpward =
      placement === "up" ||
      (placement === "auto" && spaceBelow < 150 && spaceAbove > spaceBelow);
    const availableSpace = openUpward ? spaceAbove : spaceBelow;
    const resolvedHeight = Math.max(
      searchable ? 160 : 96,
      Math.min(menuMaxHeight, availableSpace),
    );

    setMenuStyle(
      openUpward
        ? {
            position: "fixed",
            left: rect.left,
            bottom: window.innerHeight - rect.top + gap,
            width: rect.width,
            ...(searchable
              ? { height: resolvedHeight }
              : { maxHeight: resolvedHeight }),
            zIndex: 2147483647,
          }
        : {
            position: "fixed",
            left: rect.left,
            top: rect.bottom + gap,
            width: rect.width,
            ...(searchable
              ? { height: resolvedHeight }
              : { maxHeight: resolvedHeight }),
            zIndex: 2147483647,
          },
    );
  };

  const toggleOpen = () => {
    if (disabled) return;

    if (open) {
      setOpen(false);
      return;
    }

    updateMenuPosition();
    setOpen(true);
  };

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }

    updateMenuPosition();

    if (searchable) {
      window.setTimeout(() => searchInputRef.current?.focus(), 0);
    }

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        !rootRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };

    const onViewportChange = () => {
      updateMenuPosition();
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);

    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [open, searchable, menuMaxHeight, placement]);

  return (
    <div ref={rootRef} className="relative w-full overflow-visible">
      <button
        ref={buttonRef}
        type="button"
        onClick={toggleOpen}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex h-9 w-full items-center justify-between rounded-[9px] bg-white px-3 text-left text-[12px] text-[#24252D] outline-none ring-1 ring-inset ring-[#E1E1E5] transition hover:ring-[#D2D2D7] disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {selected?.countryCode ? (
            <span className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full">
              <CircleFlag
                inline
                countryCode={selected.countryCode}
                height="16"
                className="block !h-4 !w-4 !min-w-4 !max-w-4"
                style={{ width: 16, height: 16 }}
              />
            </span>
          ) : null}
          <span className="min-w-0 truncate">{selected?.label || value}</span>
        </span>

        <ChevronDown
          className={`ml-2 h-3.5 w-3.5 shrink-0 text-[#A1A1A8] transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open && typeof document !== "undefined"
        ? createPortal(
            <AnimatePresence>
              <motion.div
                ref={menuRef}
                initial={{ opacity: 0, y: -3, scale: 0.99 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -3, scale: 0.99 }}
                transition={{ duration: 0.1, ease: "easeOut" }}
                role="listbox"
                style={menuStyle}
                className="z-[2147483647] flex flex-col overflow-hidden rounded-[10px] border border-[#E7E7EA] bg-white shadow-[0_12px_36px_rgba(0,0,0,0.14)]"
              >
                {searchable ? (
                  <div className="shrink-0 border-b border-[#EEEEF1] bg-white p-2">
                    <div className="flex h-8 items-center gap-2 rounded-[8px] bg-[#F7F7F8] px-2.5 ring-1 ring-inset ring-[#E7E7EA] focus-within:ring-[#CFCFD5]">
                      <Search className="h-3.5 w-3.5 shrink-0 text-[#A0A0A7]" />
                      <input
                        ref={searchInputRef}
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder={searchPlaceholder}
                        className="min-w-0 flex-1 border-0 bg-transparent p-0 text-[12px] text-[#24252D] outline-none placeholder:text-[#A9A9AF]"
                      />
                    </div>
                  </div>
                ) : null}

                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                  {filteredOptions.length ? (
                    filteredOptions.map((option) => {
                      const active = option.value === value;

                      return (
                        <button
                          key={option.value}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => {
                            onChange(option.value);
                            setOpen(false);
                            setQuery("");
                          }}
                          className="flex min-h-8 w-full items-center justify-between rounded-[7px] px-2.5 py-1.5 text-left text-[12px] text-[#24252D] transition hover:bg-[#F7F7F8]"
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            {option.countryCode ? (
                              <span className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full">
                                <CircleFlag
                                  inline
                                  countryCode={option.countryCode}
                                  height="16"
                                  className="block !h-4 !w-4 !min-w-4 !max-w-4"
                                  style={{ width: 16, height: 16 }}
                                />
                              </span>
                            ) : null}
                            <span className="min-w-0 truncate">{option.label}</span>
                          </span>

                          {active ? (
                            <Check className="ml-2 h-3 w-3 shrink-0 text-[#6962E8]" />
                          ) : null}
                        </button>
                      );
                    })
                  ) : (
                    <div className="px-2.5 py-3 text-[11.5px] text-[#999AA1]">
                      No timezones found
                    </div>
                  )}
                </div>
              </motion.div>
            </AnimatePresence>,
            document.body,
          )
        : null}
    </div>
  );
}

export default function CreateScheduleModal({
  open,
  onClose,
  onScheduled,
  draft,
  workspaceContext,
  subreddit,
  title,
  body,
}: CreateScheduleModalProps) {
  const [mounted, setMounted] = useState(false);
  const [scheduleDate, setScheduleDate] = useState("");
  const [scheduleHour, setScheduleHour] = useState("09");
  const [scheduleMinute, setScheduleMinute] = useState("00");
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [timezone, setTimezone] = useState(
    Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Berlin",
  );
  const [repeatEveryDays, setRepeatEveryDays] = useState("0");
  const [scheduling, setScheduling] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open) return;

    const currentTimezone =
      draft?.timezone ||
      Intl.DateTimeFormat().resolvedOptions().timeZone ||
      "Europe/Berlin";

    setTimezone(currentTimezone);

    const existingScheduledForMs =
      Number(draft?.scheduledForMs || 0);

    if (
      existingScheduledForMs > Date.now() + 60 * 1000
    ) {
      const existing = new Date(existingScheduledForMs);
      const wallClock = getZonedWallClockParts(
        existing,
        currentTimezone,
      );

      setScheduleDate(wallClock.dateKey);
      setScheduleHour(wallClock.hour);
      setScheduleMinute(wallClock.minute);
      setCalendarMonth(
        new Date(
          Number(wallClock.dateKey.slice(0, 4)),
          Number(wallClock.dateKey.slice(5, 7)) - 1,
          1,
        ),
      );
    } else {
      const next = new Date(Date.now() + 60 * 60 * 1000);
      const roundedMinute = Math.ceil(next.getMinutes() / 5) * 5;

      if (roundedMinute === 60) {
        next.setHours(next.getHours() + 1, 0, 0, 0);
      } else {
        next.setMinutes(roundedMinute, 0, 0);
      }

      setScheduleDate(toDateKey(next));
      setScheduleHour(pad2(next.getHours()));
      setScheduleMinute(pad2(next.getMinutes()));
      setCalendarMonth(
        new Date(next.getFullYear(), next.getMonth(), 1),
      );
    }

    setRepeatEveryDays("0");
    setError("");
  }, [
    open,
    draft?.id,
    draft?.scheduledForMs,
    draft?.timezone,
  ]);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  const timezoneOptions = useMemo(
    () =>
      getSupportedTimeZones(timezone).map((zone) => ({
        value: zone,
        label: zone.replaceAll("_", " "),
        countryCode: getTimeZoneCountryCode(zone),
      })),
    [timezone],
  );

  const usesTwelveHourClock = useMemo(
    () => timeZoneUsesTwelveHourClock(timezone),
    [timezone],
  );

  const period: "AM" | "PM" = Number(scheduleHour) >= 12 ? "PM" : "AM";
  const displayedHour = usesTwelveHourClock
    ? toTwelveHourValue(scheduleHour)
    : scheduleHour;

  const hourOptions = useMemo(
    () =>
      usesTwelveHourClock
        ? Array.from({ length: 12 }, (_, index) => {
            const value = pad2(index + 1);
            return { value, label: value };
          })
        : Array.from({ length: 24 }, (_, hour) => {
            const value = pad2(hour);
            return { value, label: value };
          }),
    [usesTwelveHourClock],
  );

  const periodOptions = useMemo<AppSelectOption[]>(
    () => [
      { value: "AM", label: "AM" },
      { value: "PM", label: "PM" },
    ],
    [],
  );

  const minuteOptions = useMemo(
    () =>
      Array.from({ length: 12 }, (_, index) => {
        const value = pad2(index * 5);
        return { value, label: value };
      }),
    [],
  );

  const repeatOptions = useMemo<AppSelectOption[]>(
    () => [
      { value: "0", label: "Don’t repeat" },
      { value: "1", label: "Every day" },
      { value: "2", label: "Every 2 days" },
      { value: "5", label: "Every 5 days" },
      { value: "7", label: "Every 7 days" },
      { value: "14", label: "Every 14 days" },
      { value: "30", label: "Every 30 days" },
    ],
    [],
  );

  const calendarDays = useMemo(() => {
    const year = calendarMonth.getFullYear();
    const month = calendarMonth.getMonth();
    const firstDay = new Date(year, month, 1);
    const leadingDays = (firstDay.getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cellCount = Math.ceil((leadingDays + daysInMonth) / 7) * 7;
    const gridStart = new Date(year, month, 1 - leadingDays);
    const todayKey = toDateKey(new Date());

    return Array.from({ length: cellCount }, (_, index) => {
      const date = new Date(
        gridStart.getFullYear(),
        gridStart.getMonth(),
        gridStart.getDate() + index,
      );
      const dateKey = toDateKey(date);

      return {
        date,
        dateKey,
        day: date.getDate(),
        inCurrentMonth: date.getMonth() === month,
        isToday: dateKey === todayKey,
        isPast: dateKey < todayKey,
      };
    });
  }, [calendarMonth]);

  const scheduleDraft = async () => {
    if (!workspaceContext || !draft || !scheduleDate || scheduling) return;

    if (!title.trim()) {
      setError("Add a post title before scheduling.");
      return;
    }

    setScheduling(true);
    setError("");

    try {
      const scheduledFor = zonedDateTimeToIso(
        scheduleDate,
        scheduleHour,
        scheduleMinute,
        timezone,
      );

      if (new Date(scheduledFor).getTime() <= Date.now() + 60 * 1000) {
        throw new Error("Choose a time that is at least a few minutes in the future.");
      }

      const functions = getFunctions(auth.app, "europe-west1");

      /*
       * A scheduled post cannot be saved through savePostOutreachDraft because
       * that callable intentionally blocks scheduled posts. When rescheduling,
       * skip the draft-save call and let schedulePostOutreachPost replace the
       * remote Zernio schedule and persist the current title/body together with
       * the new schedule.
       */
      if (draft.status !== "scheduled") {
        const save = httpsCallable<
          {
            organisationId: string;
            workspaceId: string;
            postId: string;
            title: string;
            body: string;
          },
          { success?: boolean; postId?: string }
        >(functions, "savePostOutreachDraft");

        await save({
          organisationId: workspaceContext.organisationId,
          workspaceId: workspaceContext.workspaceId,
          postId: draft.id,
          title: title.trim(),
          body,
        });
      }

      const schedule = httpsCallable<
        {
          organisationId: string;
          workspaceId: string;
          postId: string;
          subreddit: string;
          title: string;
          body: string;
          scheduledFor: string;
          timezone: string;
          repeatEveryDays: number | null;
        },
        { success?: boolean; postId?: string; status?: string }
      >(functions, "schedulePostOutreachPost", { timeout: 180_000 });

      await schedule({
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        postId: draft.id,
        subreddit: subreddit || draft.subreddit,
        title: title.trim(),
        body,
        scheduledFor,
        timezone,
        repeatEveryDays:
          repeatEveryDays === "0" ? null : Number(repeatEveryDays),
      });

      onScheduled?.();
      onClose();
    } catch (scheduleError) {
      console.error("[Bantico Schedule Modal] Schedule failed:", scheduleError);
      setError(
        scheduleError instanceof Error
          ? scheduleError.message
          : "Could not schedule draft.",
      );
    } finally {
      setScheduling(false);
    }
  };

  if (!mounted || !draft) return null;

  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div
          className="fixed inset-0 z-[1000000] flex items-center justify-center bg-white/20 px-3 py-4 backdrop-blur-[3px]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
        >
          <button
            type="button"
            aria-label="Close schedule modal"
            onClick={onClose}
            className="absolute inset-0 cursor-default bg-transparent"
          />

          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Schedule Reddit post"
            initial={{ opacity: 0, y: 8, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.985 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            className="relative z-10 flex h-[640px] max-h-[calc(100vh-32px)] w-[calc(100vw-24px)] max-w-[420px] flex-col overflow-hidden rounded-3xl bg-white shadow-[0px_1px_1px_rgba(0,0,0,0.04),0px_8px_24px_rgba(0,0,0,0.06)]"
          >
            <div className="flex shrink-0 items-start justify-between px-5 pb-2.5 pt-4">
              <div>
                <h2 className="text-[15px] font-semibold tracking-[-0.02em] text-[#20212A]">
                  Schedule post
                </h2>
                <p className="mt-0.5 text-[11px] leading-4 text-[#9A9AA1]">
                  Choose when this post should be published.
                </p>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close schedule modal"
                className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-[#9A9AA1] ring-1 ring-inset ring-[#E8E8EC] transition hover:bg-[#F8F8F9]"
              >
                <X className="h-3 w-3" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5 pt-3 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
              <label className="mb-1.5 block text-[11.5px] font-medium text-[#31323A]">
                Date
              </label>

              <div className="rounded-[10px] border border-[#E4E4E8] bg-white p-3">
                <div className="mb-1.5 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() =>
                      setCalendarMonth(
                        new Date(
                          calendarMonth.getFullYear(),
                          calendarMonth.getMonth() - 1,
                          1,
                        ),
                      )
                    }
                    className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#8A8B92] transition hover:bg-[#F6F6F8]"
                    aria-label="Previous month"
                  >
                    <ChevronLeft className="h-3 w-3" />
                  </button>

                  <div className="text-[11.5px] font-medium text-[#31323A]">
                    {new Intl.DateTimeFormat("en-US", {
                      month: "long",
                      year: "numeric",
                    }).format(calendarMonth)}
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setCalendarMonth(
                        new Date(
                          calendarMonth.getFullYear(),
                          calendarMonth.getMonth() + 1,
                          1,
                        ),
                      )
                    }
                    className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#8A8B92] transition hover:bg-[#F6F6F8]"
                    aria-label="Next month"
                  >
                    <ChevronRight className="h-3 w-3" />
                  </button>
                </div>

                <div className="grid grid-cols-7 gap-y-1.5">
                  {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(
                    (day) => (
                      <div
                        key={day}
                        className="mb-0.5 flex h-5 items-center justify-center text-[8px] font-medium uppercase tracking-[0.04em] text-[#B0B0B6]"
                      >
                        {day}
                      </div>
                    ),
                  )}

                  {calendarDays.map((calendarDay) => {
                    const selected = calendarDay.dateKey === scheduleDate;

                    return (
                      <button
                        key={calendarDay.dateKey}
                        type="button"
                        disabled={calendarDay.isPast}
                        onClick={() => {
                          setScheduleDate(calendarDay.dateKey);
                          if (!calendarDay.inCurrentMonth) {
                            setCalendarMonth(
                              new Date(
                                calendarDay.date.getFullYear(),
                                calendarDay.date.getMonth(),
                                1,
                              ),
                            );
                          }
                        }}
                        className={`flex h-[28px] w-[28px] items-center justify-center justify-self-center rounded-[6px] text-[10.5px] transition ${
                          selected
                            ? "bg-[#F1F0FF] font-medium text-[#605BDE] ring-1 ring-inset ring-[#8B86F2]"
                            : calendarDay.isPast
                              ? "cursor-not-allowed text-[#D7D7DB]"
                              : calendarDay.inCurrentMonth
                                ? "text-[#5E5F66] hover:bg-[#F6F6F8]"
                                : "text-[#B8B8BE] hover:bg-[#F8F8F9]"
                        } ${
                          calendarDay.isToday && !selected
                            ? "ring-1 ring-inset ring-[#D9D9DE]"
                            : ""
                        }`}
                      >
                        {calendarDay.day}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mt-4">
                <label className="mb-1.5 block text-[11.5px] font-medium text-[#31323A]">
                  Time
                </label>
                <div className="flex w-full items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <CompactSelect
                      value={displayedHour}
                      onChange={(nextHour) => {
                        setScheduleHour(
                          usesTwelveHourClock
                            ? toTwentyFourHourValue(nextHour, period)
                            : nextHour,
                        );
                      }}
                      options={hourOptions}
                    />
                  </div>

                  <span className="shrink-0 text-[13px] text-[#A0A0A6]">:</span>

                  <div className="min-w-0 flex-1">
                    <CompactSelect
                      value={scheduleMinute}
                      onChange={setScheduleMinute}
                      options={minuteOptions}
                    />
                  </div>

                  {usesTwelveHourClock ? (
                    <div className="w-[76px] shrink-0">
                      <CompactSelect
                        value={period}
                        onChange={(nextPeriod) => {
                          setScheduleHour(
                            toTwentyFourHourValue(
                              toTwelveHourValue(scheduleHour),
                              nextPeriod as "AM" | "PM",
                            ),
                          );
                        }}
                        options={periodOptions}
                      />
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="mt-4">
                <label className="mb-1.5 block text-[11.5px] font-medium text-[#31323A]">
                  Timezone
                </label>
                <CompactSelect
                  value={timezone}
                  onChange={setTimezone}
                  options={timezoneOptions}
                  searchable
                  searchPlaceholder="Search timezone…"
                  menuMaxHeight={300}
                />
              </div>

              <div className="mt-4">
                <label className="mb-1.5 block text-[11.5px] font-medium text-[#31323A]">
                  Repeat
                </label>
                <CompactSelect
                  value={repeatEveryDays}
                  onChange={setRepeatEveryDays}
                  options={repeatOptions}
                  placement="up"
                />
              </div>

              {error ? (
                <div className="mt-3 rounded-[8px] bg-red-50 px-3 py-2.5 text-[11px] leading-4 text-red-500">
                  {error}
                </div>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[#EEEEF0] bg-white px-5 py-3">
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-8 items-center justify-center rounded-[8px] bg-white px-3.5 text-[12px] font-medium text-[#66676D] ring-1 ring-inset ring-[#E3E3E7] transition hover:bg-[#F8F8F9]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={scheduleDraft}
                disabled={scheduling || !scheduleDate}
                className="inline-flex h-8 items-center justify-center rounded-[8px] bg-[#6C63E8] px-3.5 text-[12px] font-medium text-white transition hover:bg-[#5F57DB] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {scheduling
                      ? "Saving…"
                      : draft?.status === "scheduled"
                        ? "Update schedule"
                        : "Schedule post"}
              </button>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
