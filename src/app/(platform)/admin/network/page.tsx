"use client";

/*
 * Your network: a big Mapbox globe of where your LinkedIn connections are,
 * then small cards per group (overlapping profiles + "161 Investors & VCs"),
 * then the people. Data: discoverLinkedInLeads (network_summary / network_people).
 * Photos are blurred while the workspace is on the free trial.
 */

import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { doc, onSnapshot } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { ArrowLeft, ChevronRight, X } from "lucide-react";
import type { Map as MapboxMap, Marker as MapboxMarker } from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";

import { db, functions } from "@/lib/firebaseClient";
import { useWorkspace } from "@/app/(platform)/WorkspaceContext";

/* ------------------------------ Types ------------------------------ */

type Group = { label: string; count: number; pictures?: string[] };
type Located = { country: string; picture: string; group: string; seed: string };
type Summary = {
  connected?: boolean; total?: number; complete?: boolean; groups?: Group[];
  countries?: { label: string; count: number }[]; countrySample?: number; located?: Located[]; locating?: number;
};
const GROUP_ORDER = ["Investors & VCs", "Founders & CEOs", "C-level", "VPs", "Directors & Heads", "Managers",
  "Sales & Marketing", "Engineers", "Recruiters & HR", "Students", "Other"];
const FAKE_NAMES = ["Alexandra Weber", "Jonas Hartmann", "Maria Lopez", "David Kim", "Sophie Martin", "Lukas Becker",
  "Emma Johnson", "Noah Fischer", "Lena Schulz", "Daniel Brown"];
const FAKE_TITLES = ["Founder & CEO at a growing software company", "Head of Sales, B2B SaaS", "Partner at an early-stage fund",
  "VP Marketing | Growth | Brand", "Senior Engineer building data tools", "Managing Director, consulting"];
type Person = { name: string; headline: string; picture: string; url: string; group: string; country?: string };
type Rec = Record<string, unknown>;

const MAPBOX_TOKEN = process.env.NEXT_PUBLIC_MAPBOX_TOKEN || "";
// The app's page background: the space around the globe uses it, so there's no box.
const PAGE_BG = "#fdfdfd";
// The whole globe in view: you can't zoom out further than this.
const MIN_ZOOM = 2.2;

/* --------------------------- Country lookup --------------------------- */

// Approximate country centres [lng, lat].
const CENTROIDS: Record<string, [number, number]> = {
  US: [-98.6, 39.8], CA: [-106.3, 56.1], MX: [-102.6, 23.6], BR: [-51.9, -14.2], AR: [-63.6, -38.4], CL: [-71.5, -35.7],
  CO: [-74.3, 4.6], PE: [-75.0, -9.2], GB: [-2.5, 54.0], IE: [-8.2, 53.4], DE: [10.4, 51.2], FR: [2.2, 46.6], ES: [-3.7, 40.4],
  PT: [-8.2, 39.4], IT: [12.6, 42.8], NL: [5.3, 52.1], BE: [4.5, 50.5], LU: [6.1, 49.8], CH: [8.2, 46.8], AT: [14.6, 47.5],
  DK: [9.5, 56.3], SE: [18.6, 60.1], NO: [8.5, 60.5], FI: [25.7, 61.9], PL: [19.1, 51.9], CZ: [15.5, 49.8], HU: [19.5, 47.2],
  RO: [24.9, 45.9], GR: [21.8, 39.1], TR: [35.2, 39.0], UA: [31.2, 48.4], RU: [37.6, 55.8], EE: [25.0, 58.6], LT: [23.9, 55.2],
  LV: [24.6, 56.9], IL: [34.9, 31.0], AE: [54.4, 24.0], SA: [45.1, 23.9], QA: [51.2, 25.3], EG: [30.8, 26.8], MA: [-7.1, 31.8],
  NG: [8.7, 9.1], KE: [37.9, -0.02], ZA: [22.9, -30.6], GH: [-1.0, 7.9], IN: [78.9, 20.6], PK: [69.3, 30.4], BD: [90.4, 23.7],
  SG: [103.8, 1.35], MY: [101.9, 4.2], ID: [113.9, -0.8], TH: [100.9, 15.9], VN: [108.3, 14.1], PH: [121.8, 12.9],
  CN: [104.2, 35.9], HK: [114.2, 22.3], TW: [121.0, 23.7], JP: [138.3, 36.2], KR: [127.8, 35.9], AU: [133.8, -25.3],
  NZ: [174.9, -40.9], RS: [21.0, 44.0], HR: [15.2, 45.1], BG: [25.5, 42.7], SK: [19.7, 48.7], SI: [14.9, 46.2], CY: [33.4, 35.1],
  MT: [14.4, 35.9], IS: [-19.0, 64.9], LB: [35.9, 33.9], JO: [36.2, 30.6], TN: [9.5, 33.9], DZ: [1.7, 28.0], ET: [40.5, 9.1],
  UY: [-55.8, -32.5], EC: [-78.2, -1.8], VE: [-66.6, 6.4], CR: [-83.8, 9.7], PA: [-80.8, 8.5], DO: [-70.2, 18.7],
};
// LinkedIn sometimes gives only a metro area ("Metropolregion Chicago").
const CITY_COUNTRY: Record<string, string> = {
  "new york": "US", "nashville": "US", "atlanta": "US", "houston": "US", "phoenix": "US", "san diego": "US",
  "philadelphia": "US", "cologne bonn": "DE", "cologne": "DE", "köln": "DE", "frankfurt rhine-main": "DE",
  "frankfurt": "DE", "stuttgart": "DE", "düsseldorf": "DE", "zurich": "CH", "zürich": "CH", "paris": "FR",
  "amsterdam": "NL", "toronto": "CA", "vancouver": "CA", "new york city": "US", "san francisco bay": "US",
  "san francisco": "US", "los angeles": "US", "chicago": "US", "boston": "US", "seattle": "US", "austin": "US",
  "miami": "US", "dallas-fort worth": "US", "denver": "US", "washington dc-baltimore": "US", "london": "GB",
  "berlin": "DE", "munich": "DE", "münchen": "DE", "hamburg": "DE", "rhein-main": "DE", "vienna": "AT", "wien": "AT",
  "stockholm": "SE", "copenhagen": "DK", "dublin": "IE", "sydney": "AU", "melbourne": "AU", "dubai": "AE",
  "singapore": "SG", "bangalore": "IN", "bengaluru": "IN", "tel aviv": "IL",
};
let nameToCode: Map<string, string> | null = null;
function countryCode(label: string): string {
  const key = label.trim().toLowerCase().replace(/\s+(metropolitan|metro)?\s*(area|region)?$/, "").trim();
  if (!nameToCode) {
    nameToCode = new Map();
    for (const lang of ["en", "de"]) {
      let names: { of: (c: string) => string | undefined } | null = null;
      try { names = new Intl.DisplayNames([lang], { type: "region" }); } catch { names = null; }
      if (!names) continue;
      for (const code of Object.keys(CENTROIDS)) {
        const n = names.of(code);
        if (n) nameToCode.set(n.toLowerCase(), code);
      }
    }
    // LinkedIn spellings that differ from Intl names.
    [["united states of america", "US"], ["vereinigte staaten von amerika", "US"], ["usa", "US"], ["uk", "GB"],
      ["england", "GB"], ["scotland", "GB"], ["türkei", "TR"], ["turkey", "TR"], ["czechia", "CZ"]]
      .forEach(([n, c]) => nameToCode!.set(n, c));
  }
  return nameToCode.get(key) || CITY_COUNTRY[key] || "";
}
function englishName(code: string, fallback: string) {
  try { return new Intl.DisplayNames(["en"], { type: "region" }).of(code) || fallback; } catch { return fallback; }
}

/* --------------------- Marble avatar (no profile photo) --------------------- */

const PALETTES = [
  ["#6BCB77", "#4D96FF", "#845EC2"], ["#EA3546", "#43BCCD", "#2D3047"], ["#F9C80E", "#F86624", "#EA3546"],
  ["#4D96FF", "#845EC2", "#F9C80E"], ["#845EC2", "#F9C80E", "#F86624"], ["#F86624", "#EA3546", "#43BCCD"],
  ["#FFD93D", "#6BCB77", "#4D96FF"], ["#2D3047", "#FF6B6B", "#FFD93D"], ["#43BCCD", "#2D3047", "#FF6B6B"],
  ["#FF6B6B", "#FFD93D", "#6BCB77"],
];
function hash(seed: string) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return Math.abs(h);
}
/** Colourful blurred "marble" avatar, the same style as the reference markers. */
function marbleSvg(seed: string, size = 24): string {
  const h = hash(seed || "x");
  const [a, b, c] = PALETTES[h % PALETTES.length];
  const r1 = (h % 360) - 180, r2 = ((h >> 3) % 360) - 180, t1 = (h % 9) - 4, t2 = ((h >> 2) % 13) - 6, sc = 1.2 + (h % 4) / 10;
  const id = `m${h}`;
  return `<svg viewBox="0 0 80 80" width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg"><mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="80" height="80"><rect width="80" height="80" rx="160" fill="#fff"/></mask><g mask="url(#${id})"><rect width="80" height="80" fill="${a}"/><path filter="url(#f${id})" d="M32.414 59.35L50.376 70.5H72.5v-71H33.728L26.5 13.381l19.057 27.08L32.414 59.35z" fill="${b}" transform="translate(${t1} ${-t1}) rotate(${r1} 40 40) scale(${sc})"/><path filter="url(#f${id})" d="M22.216 24L0 46.75l14.108 38.129L78 86l-3.081-59.276-22.378 4.005 12.972 20.186-23.35 27.395L22.215 24z" fill="${c}" transform="translate(${t2} ${t2}) rotate(${r2} 40 40) scale(${sc})" style="mix-blend-mode:overlay"/></g><defs><filter id="f${id}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feFlood flood-opacity="0" result="BackgroundImageFix"/><feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape"/><feGaussianBlur stdDeviation="7" result="effect1_foregroundBlur"/></filter></defs></svg>`;
}
function Marble({ seed, size }: { seed: string; size: number }) {
  return <span className="nw-marble" style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: marbleSvg(seed, size) }} />;
}

/** Same paid rule as SubscriptionAccessGate ("trialing" is not paid). */
function isPaid(ws: Rec | undefined) {
  const billing = (ws?.billing && typeof ws.billing === "object" ? ws.billing : {}) as Rec;
  const status = String(billing.status || "").toLowerCase();
  return billing.internalAccess === true || (status === "active" && billing.accessAllowed !== false) ||
    (status === "past_due" && billing.accessAllowed === true);
}

/* ------------------------------ Styles ------------------------------ */

const CSS = `
.nw{margin:0;background:${PAGE_BG};min-height:100%;padding:32px 40px 128px;font-family:var(--font-inter,"Inter"),ui-sans-serif,system-ui,sans-serif;font-size:14px;font-weight:450;color:#171717}
.nw *{box-sizing:border-box}
.nw-back{display:inline-flex;align-items:center;gap:6px;font-size:13px;color:#707070;text-decoration:none}
.nw-back:hover{color:#171717}
.nw-title{margin:12px 0 0;font-size:28px;line-height:34px;font-weight:450;letter-spacing:-.01em}
.nw-sub{margin:8px 0 0;font-size:15px;color:#707070}
.nw-mapWrap{position:relative;margin:-32px -40px 0;height:calc(100vh - 48px);min-height:560px;background:transparent;overflow:hidden}
.nw-mapHead{position:absolute;top:32px;left:40px;z-index:2;max-width:560px;opacity:var(--head,1);transition:opacity .2s;pointer-events:none}
.nw-mapHead a,.nw-mapHead .nw-err{pointer-events:auto}
.nw-mapWrap[data-zoomed="1"] .nw-mapHead a,.nw-mapWrap[data-zoomed="1"] .nw-mapHead .nw-err{pointer-events:none}
.nw-mapWrap .mapboxgl-canvas{outline:none}
.nw-map{position:absolute;inset:0}
.nw-mapNote{position:absolute;inset:0;display:grid;place-items:center;color:#707070;font-size:13px;text-align:center;padding:24px}
.nw-count{position:absolute;left:50%;bottom:20px;transform:translateX(-50%);display:inline-flex;align-items:center;gap:8px;height:40px;padding:0 16px;border-radius:999px;background:#171717;color:#fff;font-size:13px;font-weight:400;box-shadow:0 4px 12px rgba(0,0,0,.2)}
.nw-marker{transition:none!important;will-change:transform}
/* Country sheet (opens when you click the number on the map) */
.nw-sheet{position:absolute;top:24px;right:24px;bottom:24px;z-index:4;width:360px;max-width:calc(100% - 48px);display:flex;flex-direction:column;background:#fff;border:1px solid #ebebeb;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.08);overflow:hidden}
.nw-sheetHead{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:16px 16px 12px;border-bottom:1px solid #ebebeb}
.nw-sheetCount{margin-top:4px;font-size:13px;color:#707070}
.nw-sheetX{display:grid;place-items:center;width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:#707070;cursor:pointer}
.nw-sheetX:hover{background:#f5f5f5;color:#171717}
.nw-sheetList{flex:1;min-height:0;overflow-y:auto;padding:4px 0}
.nw-sheetRow{display:flex;align-items:center;gap:12px;padding:8px 16px}
.nw-sheetRow:hover{background:#fafafa}
.nw-sheetText{display:flex;flex-direction:column;min-width:0;flex:1}
.nw-sheetName{font-size:13px;color:#171717;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nw-sheetSub{font-size:12px;color:#707070;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nw-sheetEmpty{padding:16px;font-size:13px;color:#707070}
.nw-sheetFoot{padding:12px 16px;border-top:1px solid #ebebeb}
.nw-avatarLg{width:32px;height:32px}
button.nw-cluster{cursor:pointer;font-family:inherit}
button.nw-cluster:hover{background:#7a6af0}
.nw-cluster{transition:none!important}
.nw-pin{width:var(--pin,46px);height:var(--pin,46px);border-radius:999px;border:2px solid #fff;overflow:hidden;cursor:pointer;background:#e4e4e7;box-shadow:0 1px 1px 1px rgba(0,0,0,.08),0 0 0 .5px rgba(0,0,0,.06);transition:scale .15s;padding:0;display:block}
.nw-pin:hover{scale:1.2}
.nw-pin img{width:100%;height:100%;object-fit:cover;display:block}
.nw-pin.is-blurred img{filter:blur(3px);transform:scale(1.2)}
.nw-pin svg{display:block;width:100%;height:100%}
.nw-cluster{min-width:calc(var(--pin,46px) * .8);height:calc(var(--pin,46px) * .8);font-size:calc(var(--pin,46px) * .42);padding:0 7px;border-radius:999px;border:2px solid #fff;background:#8b7cf6;color:#fff;font-weight:400;display:grid;place-items:center;box-shadow:0 1px 3px rgba(0,0,0,.2)}
.nw-section{margin-top:48px}
.nw-h{margin:0 0 16px;font-size:18px;line-height:28px;font-weight:450;display:flex;align-items:baseline;gap:10px}
.nw-hCount{font-size:13px;color:#8f8f8f}
.nw-meta{display:inline-flex;align-items:center;gap:8px;font-family:"Source Code Pro",Menlo,monospace;font-size:12px;line-height:16px;font-weight:500;letter-spacing:.05em;text-transform:uppercase;color:#171717}
.nw-muted{font-size:13px;color:#707070}
.nw-ellipsis{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
/* Metric cards */
.nw-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.nw-card{display:flex;flex-direction:column;gap:6px;padding:16px 20px;border:1px solid #ececee;border-radius:8px;background:#fff;text-align:left;font:inherit;color:inherit;cursor:pointer;box-shadow:0 1px 2px rgba(0,0,0,.03)}
.nw-card:hover{border-color:#dcdce0}
.nw-card[aria-pressed=true]{border-color:#171717}
.nw-cardTop,.nw-cardBottom{display:flex;align-items:center;justify-content:space-between;gap:12px}
.nw-chev{color:#8f8f8f;flex:none}
.nw-cardNum{font-size:22px;line-height:30px;font-weight:400}
.nw-faces{display:flex;align-items:center}
.nw-face{width:30px;height:30px;border-radius:999px;border:2px solid #fff;overflow:hidden;margin-left:-8px;background:#e4e4e7;flex:none;display:block}
.nw-faces > :first-child{margin-left:0}
.nw-face img{width:100%;height:100%;object-fit:cover;display:block}
.nw-face.is-blurred img{filter:blur(4px);transform:scale(1.2)}
.nw-face .nw-marble,.nw-face svg{width:100%!important;height:100%!important;display:block}
.nw-marble{display:inline-block;border-radius:999px;overflow:hidden;flex:none}
.nw-more{width:30px;height:30px;margin-left:-8px;border-radius:999px;border:2px solid #fff;background:#f2f2f2;color:#525252;font-size:10px;display:grid;place-items:center;flex:none}
/* Panel with cells: Supabase "Service Health" */
.nw-panel{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));border:1px solid #ebebeb;border-radius:6px;background:#fff;overflow:hidden;box-shadow:0 1px 2px rgba(0,0,0,.02)}
.nw-cell{padding:20px 24px 24px;border-top:1px solid #ebebeb;cursor:default}
.nw-cell.is-wide{grid-column:1 / -1;border-top:0}
.nw-cell:not(.is-wide):nth-child(even){border-left:0}
.nw-cell:not(.is-wide):nth-child(odd){border-left:1px solid #ebebeb}
.nw-cell:hover{background:#fcfcfc}
.nw-cellTop{display:flex;justify-content:space-between;align-items:center;gap:12px}
.nw-label{display:inline-flex;align-items:center;gap:8px;font-family:"Source Code Pro",Menlo,monospace;font-size:12px;line-height:16px;font-weight:500;letter-spacing:.06em;text-transform:uppercase;color:#171717}
.nw-cellNum{display:inline-flex;align-items:center;gap:10px;font-size:14px;color:#171717}
.nw-cellNum svg{color:#707070}
.nw-dot{width:6px;height:6px;border-radius:50%;background:#e8e8e8;display:inline-block}
.nw-chart{margin-top:16px;height:48px;display:flex;align-items:flex-end;gap:6px;border-bottom:1px solid #f5f5f5;padding:0 4px}
.nw-slot{flex:1;height:100%;display:flex;align-items:flex-end;justify-content:center}
.nw-slot i{display:block;width:min(100%,14px);background:#6dcc93}
.nw-slot:hover i{background:#3ecf8e}
.nw-foot{margin:12px 0 0;font-size:13px;color:#8f8f8f}
/* Table: full width like Supabase logs */
.nw-tableHead{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:16px;flex-wrap:wrap}
.nw-search{width:260px;height:30px;padding:0 10px;border:1px solid #e4e4e7;border-radius:6px;font:inherit;font-size:13px;outline:none;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.05)}
.nw-search:focus{border-color:#171717}
.nw-table{margin:0 -40px;border-top:1px solid #ebebeb;border-bottom:1px solid #ebebeb;background:#fff}
.nw-tr{display:grid;grid-template-columns:minmax(200px,1fr) minmax(0,2.4fr) 180px 90px;align-items:center;gap:24px;min-height:44px;padding:0 40px;border-top:1px solid #f2f2f2;font-size:13px}
.nw-tr:first-child{border-top:0}
.nw-tr:not(.nw-th):hover{background:#fafafa}
.nw-th{min-height:40px;border-bottom:1px solid #ebebeb;font-family:"Source Code Pro",Menlo,monospace;font-size:12px;font-weight:500;letter-spacing:.06em;text-transform:uppercase;color:#707070}
.nw-th + .nw-tr{border-top:0}
.nw-name{display:flex;align-items:center;gap:10px;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nw-hidden{filter:blur(5px);user-select:none;pointer-events:none;color:#171717}
.nw-avatar{width:24px;height:24px;border-radius:999px;overflow:hidden;flex:none;background:#e4e4e7;display:inline-block}
.nw-avatar img{width:100%;height:100%;object-fit:cover;display:block}
.nw-avatar.is-blurred img{filter:blur(3px);transform:scale(1.2)}
.nw-avatar svg{width:100%;height:100%;display:block}
.nw-btn{display:inline-flex;align-items:center;height:26px;padding:0 10px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;color:#171717;font-family:inherit;font-size:12px;line-height:16px;font-weight:400;text-decoration:none;cursor:pointer;box-shadow:0 1px 2px rgba(0,0,0,.05)}
.nw-btn:hover{background:#fafafa}
.nw-btnPrimary{background:#b5a5f2;border-color:#a593ea;color:#171717}
.nw-btnPrimary:hover{background:#a996ef}
.nw-err{margin-top:16px;padding:10px 12px;border-radius:6px;border:1px solid rgba(229,72,77,.3);background:#fff8f8;color:#b42318;font-size:13px}
@media(max-width:1000px){.nw{padding:24px 16px 96px}.nw-cards{grid-template-columns:1fr}.nw-panel{grid-template-columns:1fr}.nw-cell:not(.is-wide):nth-child(odd){border-left:0}.nw-table{margin:0 -16px}.nw-mapWrap{margin:-24px -16px 0}.nw-mapHead{top:24px;left:16px}.nw-tr{padding:0 16px}.nw-tr{grid-template-columns:minmax(0,1fr) 90px}.nw-tr > :nth-child(2),.nw-tr > :nth-child(3){display:none}}
`;

/* ------------------------------ Globe ------------------------------ */

function Globe({ located, blurred, onCountry }: { located: Located[]; blurred: boolean; onCountry: (code: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  // Latest callback without re-creating the markers.
  const onCountryRef = useRef(onCountry);
  onCountryRef.current = onCountry;
  const map = useRef<MapboxMap | null>(null);
  const markers = useRef<MapboxMarker[]>([]);
  const [failed, setFailed] = useState("");

  useEffect(() => {
    if (!box.current || map.current || !MAPBOX_TOKEN) return;
    let disposed = false;
    import("mapbox-gl").then(({ default: mapboxgl }) => {
      if (disposed || !box.current) return;
      mapboxgl.accessToken = MAPBOX_TOKEN;
      const m = new mapboxgl.Map({
        container: box.current, style: "mapbox://styles/mapbox/streets-v12", projection: "globe",
        center: [10, 30], zoom: MIN_ZOOM, attributionControl: false,
      });
      // Space around the globe = the app's white background, no stars, thin soft halo.
      const applyFog = () => m.setFog({ color: PAGE_BG, "high-color": PAGE_BG, "space-color": PAGE_BG, "star-intensity": 0, "horizon-blend": 0 });
      m.on("style.load", applyFog);
      m.on("load", applyFog);
      // Pinch on the trackpad / mouse wheel zooms the globe.
      m.scrollZoom.enable();
      m.scrollZoom.setWheelZoomRate(1 / 300);
      m.touchZoomRotate.enable();
      m.setMinZoom(MIN_ZOOM);
      m.setMaxZoom(9);
      // Faces are big when zoomed out and shrink to normal as you zoom in.
      const sizePins = () => {
        const z = m.getZoom();
        const t = Math.min(1, Math.max(0, (z - 2.3) / (5 - 2.3)));
        box.current?.style.setProperty("--pin", `${Math.round(46 - t * 18)}px`);
        // The page title sits on the map; it fades out once you zoom in, so the map is its own full section.
        box.current?.parentElement?.style.setProperty("--head", String(Math.min(1, Math.max(0, (3.1 - z) / 0.6))));
        if (box.current?.parentElement) box.current.parentElement.dataset.zoomed = z > 3 ? "1" : "0";
      };
      sizePins();
      m.on("zoom", sizePins);
      // Fully zoomed out + scrolling down = scroll the page, not the map.
      // Pinch (ctrlKey on a trackpad) always zooms.
      const passWheelToPage = (e: WheelEvent) => {
        if (e.ctrlKey) return;
        const atMin = m.getZoom() <= MIN_ZOOM + 0.01;
        // Also when the page is already scrolled past the map's top, so scrolling back up works.
        const scrolledPast = (box.current?.getBoundingClientRect().top ?? 0) < 40;
        if ((atMin && e.deltaY > 0) || (atMin && scrolledPast)) e.stopPropagation();
      };
      box.current.addEventListener("wheel", passWheelToPage, { capture: true });
      map.current = m;
    }).catch((err) => { console.error("[network] Mapbox failed", err); setFailed("The map couldn't load."); });
    return () => { disposed = true; map.current?.remove(); map.current = null; };
  }, []);

  // Pins: everyone we've located, in a spiral around their country's centre (they spread apart
  // as you zoom in), plus a count bubble per country.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    let cancelled = false;
    import("mapbox-gl").then(({ default: mapboxgl }) => {
      if (cancelled) return;
      markers.current.forEach((mk) => mk.remove());
      markers.current = [];
      const byCountry = new Map<string, Located[]>();
      located.forEach((p) => {
        const code = countryCode(p.country);
        if (!code || !CENTROIDS[code]) return;
        byCountry.set(code, [...(byCountry.get(code) || []), p]);
      });
      for (const [code, people] of byCountry) {
        const [lng, lat] = CENTROIDS[code];
        const shownHere = people.slice(0, 120);
        const lngScale = 1 / Math.max(0.35, Math.cos((lat * Math.PI) / 180));
        shownHere.forEach((p, i) => {
          const angle = i * 2.39996; // golden angle
          const spread = people.length > 1 ? 0.55 * Math.sqrt(i + 0.5) : 0;
          const el = document.createElement("button");
          el.type = "button";
          el.className = `nw-pin${blurred ? " is-blurred" : ""}`;
          el.title = englishName(code, p.country);
          el.addEventListener("click", (e) => { e.stopPropagation(); onCountryRef.current(code); });
          if (p.picture) {
            const img = document.createElement("img");
            img.src = p.picture; img.alt = "";
            el.appendChild(img);
          } else {
            el.innerHTML = marbleSvg(p.seed || `${code}${i}`, 24);
          }
          // Mapbox moves the outer element with `transform`; styling and hover live on the inner button,
          // so pins stay glued to the globe instead of trailing behind while dragging.
          const holder = document.createElement("div");
          holder.className = "nw-marker";
          holder.appendChild(el);
          markers.current.push(new mapboxgl.Marker({ element: holder, pitchAlignment: "viewport", rotationAlignment: "viewport" })
            .setLngLat([lng + Math.cos(angle) * spread * lngScale, lat + Math.sin(angle) * spread]).addTo(m));
        });
        if (people.length > 1) {
          const badge = document.createElement("button");
          badge.type = "button";
          badge.className = "nw-cluster";
          // Click the number: zoom to the country and list everyone in it.
          badge.addEventListener("click", (e) => {
            e.stopPropagation();
            onCountryRef.current(code);
            m.flyTo({ center: [lng, lat], zoom: Math.max(m.getZoom(), 4.2), duration: 900 });
          });
          badge.textContent = String(people.length);
          badge.title = `${people.length} in ${englishName(code, people[0].country)}`;
          markers.current.push(new mapboxgl.Marker({ element: badge, pitchAlignment: "viewport", rotationAlignment: "viewport" }).setLngLat([lng, lat - (0.55 * Math.sqrt(shownHere.length) + 1.4)]).addTo(m));
        }
      }
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [located, blurred]);

  return (
    <>
      <div ref={box} className="nw-map" />
      {!MAPBOX_TOKEN ? <div className="nw-mapNote">Add NEXT_PUBLIC_MAPBOX_TOKEN to show the globe.</div> : null}
      {failed ? <div className="nw-mapNote">{failed}</div> : null}
    </>
  );
}

/* ------------------------------ Page ------------------------------ */

function Face({ src, seed, blurred, className }: { src?: string; seed: string; blurred: boolean; className: string }) {
  return (
    <span className={`${className}${blurred && src ? " is-blurred" : ""}`}>
      {src ? <img src={src} alt="" /> : <Marble seed={seed} size={36} />}
    </span>
  );
}

function NetworkPage() {
  const { organisationId, workspaceId } = useWorkspace();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [people, setPeople] = useState<Person[] | null>(null);
  const [error, setError] = useState("");
  const [paid, setPaid] = useState(false);
  const [peopleLocked, setPeopleLocked] = useState(false);
  const [group, setGroup] = useState("All");
  const [openCountry, setOpenCountry] = useState("");
  const [q, setQ] = useState("");

  useEffect(() => {
    setPaid(false);
    if (!organisationId || !workspaceId) return;
    return onSnapshot(doc(db, "Organisation", organisationId, "WorkSpace", workspaceId),
      (snap) => setPaid(isPaid(snap.data() as Rec | undefined)), () => setPaid(false));
  }, [organisationId, workspaceId]);

  useEffect(() => {
    setSummary(null); setPeople(null); setError("");
    if (!organisationId || !workspaceId) return;
    let current = true;
    const call = httpsCallable<{ organisationId: string; workspaceId: string; operation: string }, Summary & { people?: Person[]; locked?: boolean }>(
      functions, "discoverLinkedInLeads", { timeout: 120000 });
    const fail = (err: unknown) => {
      if (!current) return;
      const msg = String((err as { message?: string })?.message || "");
      setError(msg.toLowerCase() === "internal" ? "The network backend isn't deployed yet." : msg || "Couldn't load your connections.");
    };
    call({ organisationId, workspaceId, operation: "network_summary" }).then((r) => current && setSummary(r.data || {})).catch(fail);
    call({ organisationId, workspaceId, operation: "network_people" })
      .then((r) => { if (!current) return; setPeople(r.data?.people || []); setPeopleLocked(r.data?.locked === true); })
      .catch((e) => { fail(e); if (current) setPeople([]); });
    return () => { current = false; };
  }, [organisationId, workspaceId, paid]);

  // While locations are still being found, refresh the map every minute.
  const locating = Number(summary?.locating || 0);
  useEffect(() => {
    if (!locating || !organisationId || !workspaceId) return;
    const call = httpsCallable<{ organisationId: string; workspaceId: string; operation: string }, Summary>(
      functions, "discoverLinkedInLeads", { timeout: 120000 });
    const t = window.setInterval(() => {
      call({ organisationId, workspaceId, operation: "network_summary" }).then((r) => setSummary(r.data || {})).catch(() => undefined);
    }, 60000);
    return () => window.clearInterval(t);
  }, [locating > 0, organisationId, workspaceId]); // eslint-disable-line react-hooks/exhaustive-deps

  const blurred = !paid;
  // Names and titles are only sent by the server to paying workspaces; blur the placeholders otherwise.
  const locked = blurred || peopleLocked;
  const groups = useMemo(() => (summary?.groups || []).filter((g) => g.count > 0), [summary]);
  const countries = useMemo(() => {
    // Merge German/English spellings of the same country.
    const merged = new Map<string, { label: string; count: number; byGroup: Record<string, number> }>();
    (summary?.countries || []).forEach((c) => {
      const code = countryCode(c.label);
      const key = code || c.label;
      const prev = merged.get(key);
      merged.set(key, { label: code ? englishName(code, c.label) : c.label, count: (prev?.count || 0) + c.count, byGroup: prev?.byGroup || {} });
    });
    // Bars inside each cell: how many people per group live there.
    (summary?.located || []).forEach((p) => {
      const code = countryCode(p.country);
      const row = merged.get(code || p.country);
      if (!row) return;
      const g = GROUP_ORDER.includes(p.group) ? p.group : "Other";
      row.byGroup[g] = (row.byGroup[g] || 0) + 1;
    });
    return [...merged.values()].sort((a, b) => b.count - a.count);
  }, [summary]);
  const term = q.trim().toLowerCase();
  const shown = (people || []).filter((p) => (group === "All" || p.group === group) &&
    (!term || `${p.name} ${p.headline}`.toLowerCase().includes(term)));

  return (
    <div className="nw">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      {/* Globe: its own full-width section; the title lies on top and fades out when you zoom in */}
      <div className="nw-mapWrap">
        <Globe located={summary?.located || []} blurred={blurred} onCountry={setOpenCountry} />
        {openCountry ? (() => {
          const here = (people || []).filter((p) => p.country && countryCode(p.country) === openCountry);
          const total = countries.find((c) => countryCode(c.label) === openCountry)?.count || here.length;
          return (
            <aside className="nw-sheet" aria-label={`People in ${englishName(openCountry, openCountry)}`}>
              <div className="nw-sheetHead">
                <div>
                  <div className="nw-label">{englishName(openCountry, openCountry)}</div>
                  <div className="nw-sheetCount">{total} {total === 1 ? "person" : "people"}</div>
                </div>
                <button type="button" className="nw-sheetX" aria-label="Close" onClick={() => setOpenCountry("")}><X size={15} /></button>
              </div>
              <div className="nw-sheetList">
                {people === null ? <div className="nw-sheetEmpty">Loading…</div> : null}
                {people !== null && !here.length ? <div className="nw-sheetEmpty">Nobody here yet.</div> : null}
                {here.map((p, i) => (
                  <div key={`${p.url || p.name}-${i}`} className="nw-sheetRow">
                    <span className={`nw-avatar nw-avatarLg${blurred && p.picture ? " is-blurred" : ""}`}>
                      {p.picture ? <img src={p.picture} alt="" /> : <Marble seed={`${openCountry}${i}`} size={32} />}
                    </span>
                    <span className="nw-sheetText">
                      <span className="nw-sheetName">{locked ? <span className="nw-hidden" aria-hidden="true">{FAKE_NAMES[i % FAKE_NAMES.length]}</span> : p.name || "LinkedIn member"}</span>
                      <span className="nw-sheetSub">{locked ? <span className="nw-hidden" aria-hidden="true">{FAKE_TITLES[i % FAKE_TITLES.length]}</span> : p.headline || p.group}</span>
                    </span>
                    {!locked && p.url ? <a href={p.url} target="_blank" rel="noreferrer" className="nw-btn">Profile</a> : null}
                  </div>
                ))}
              </div>
              {locked ? <div className="nw-sheetFoot"><Link href="/billing" className="nw-btn nw-btnPrimary">Subscribe to see names</Link></div> : null}
            </aside>
          );
        })() : null}
        <div className="nw-mapHead">
          <Link href="/dashboard" className="nw-back"><ArrowLeft size={14} /> Home</Link>
          <h1 className="nw-title">Your network</h1>
          <p className="nw-sub">
            {summary?.total ? `${summary.total.toLocaleString()}${summary.complete === false ? "+" : ""} LinkedIn connections` : summary?.connected === false ? "Connect your LinkedIn to see your network." : "Reading your LinkedIn connections…"}
            {blurred ? " · Names and photos unlock when you subscribe" : ""}
          </p>
          {error ? <div className="nw-err">{error}</div> : null}
        </div>
        {summary?.total ? <div className="nw-count">{summary.total.toLocaleString()} connections</div> : null}
      </div>

      {/* Who they are: Supabase metric cards (mono label, number, chevron) with overlapping faces */}
      <section className="nw-section">
        <h2 className="nw-h">Who they are</h2>
        <div className="nw-cards">
          {groups.map((g) => (
            <button key={g.label} type="button" className="nw-card" aria-pressed={group === g.label}
              onClick={() => setGroup((cur) => (cur === g.label ? "All" : g.label))}>
              <div className="nw-cardTop">
                <span className="nw-meta">{g.label}</span>
                <ChevronRight size={14} className="nw-chev" />
              </div>
              <div className="nw-cardBottom">
                <span className="nw-cardNum">{g.count.toLocaleString()}</span>
                <div className="nw-faces">
                  {Array.from({ length: Math.min(4, Math.max(1, g.count)) }, (_, i) => (
                    <Face key={i} src={g.pictures?.[i]} seed={`${g.label}-${i}`} blurred={blurred} className="nw-face" />
                  ))}
                  {g.count > 4 ? <span className="nw-more">+{g.count - 4 >= 1000 ? `${((g.count - 4) / 1000).toFixed(1)}k` : g.count - 4}</span> : null}
                </div>
              </div>
            </button>
          ))}
          {!groups.length && !error ? <p className="nw-muted">{summary ? "No connections yet." : "Loading…"}</p> : null}
        </div>
      </section>

      {/* Where they are: Supabase "Service Health" panel, one cell per country */}
      <section className="nw-section">
        <h2 className="nw-h">Where they are</h2>
        <div className="nw-panel">
          {countries.length ? countries.slice(0, 7).map((c, ci) => {
            const top = Math.max(1, ...Object.values(c.byGroup));
            return (
              <div key={c.label} className={`nw-cell${ci === 0 ? " is-wide" : ""}`}>
                <div className="nw-cellTop">
                  <span className="nw-label"><i className="nw-dot" />{c.label}</span>
                  <span className="nw-cellNum">{c.count} {c.count === 1 ? "person" : "people"}<ChevronRight size={14} /></span>
                </div>
                <div className="nw-chart">
                  {GROUP_ORDER.map((g) => {
                    const n = c.byGroup[g] || 0;
                    return (
                      <span key={g} className="nw-slot" title={n ? `${g}: ${n}` : g}>
                        {n ? <i style={{ height: `${Math.max(8, (n / top) * 100)}%` }} /> : null}
                      </span>
                    );
                  })}
                </div>
              </div>
            );
          }) : <div className="nw-cell is-wide nw-muted">{summary ? "No locations yet." : "Loading…"}</div>}
        </div>
        {summary?.locating
          ? <p className="nw-foot">Finding where everyone is: {(summary.countrySample || 0).toLocaleString()} of {(summary.total || 0).toLocaleString()} done. The map fills in over the next hours.</p>
          : null}
      </section>

      {/* People: Supabase table */}
      <section className="nw-section">
        <div className="nw-tableHead">
          <h2 className="nw-h" style={{ margin: 0 }}>{group === "All" ? "Everyone" : group}{people ? <span className="nw-hCount">{shown.length.toLocaleString()}</span> : null}</h2>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            {group !== "All" ? <button type="button" className="nw-btn" onClick={() => setGroup("All")}>Show everyone</button> : null}
            {locked
              ? <Link href="/billing" className="nw-btn nw-btnPrimary">Subscribe to see names</Link>
              : <input className="nw-search" placeholder="Search name or title" value={q} onChange={(e) => setQ(e.target.value)} />}
          </div>
        </div>
        <div className="nw-table">
          <div className="nw-tr nw-th"><span>Name</span><span>Title</span><span>Group</span><span /></div>
          {people === null ? <div className="nw-tr"><span className="nw-muted">Reading your connections…</span></div> : null}
          {people !== null && !shown.length ? <div className="nw-tr"><span className="nw-muted">Nobody here.</span></div> : null}
          {shown.slice(0, 300).map((p, i) => (
            <div key={`${p.url || p.name}-${i}`} className="nw-tr">
              <span className="nw-name">
                <span className={`nw-avatar${blurred && p.picture ? " is-blurred" : ""}`}>
                  {p.picture ? <img src={p.picture} alt="" /> : <Marble seed={p.url || p.name} size={24} />}
                </span>
                {locked
                  ? <span className="nw-hidden" aria-hidden="true">{FAKE_NAMES[i % FAKE_NAMES.length]}</span>
                  : p.name || "LinkedIn member"}
              </span>
              {locked
                ? <span className="nw-muted nw-ellipsis"><span className="nw-hidden" aria-hidden="true">{FAKE_TITLES[i % FAKE_TITLES.length]}</span></span>
                : <span className="nw-muted nw-ellipsis">{p.headline}</span>}
              <span className="nw-muted nw-ellipsis">{p.group}</span>
              <span style={{ textAlign: "right" }}>{!locked && p.url ? <a href={p.url} target="_blank" rel="noreferrer" className="nw-btn">Profile</a> : null}</span>
            </div>
          ))}
        </div>
        {shown.length > 300 ? <p className="nw-foot">Showing 300 of {shown.length.toLocaleString()}. Search to narrow it down.</p> : null}
      </section>
    </div>
  );
}

export default function Page() {
  return <Suspense fallback={null}><NetworkPage /></Suspense>;
}