"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import { createRoot, type Root } from "react-dom/client";

mapboxgl.accessToken = process.env.NEXT_PUBLIC_MAPBOX_TOKEN as string;

type GlobeProps = {
  className?: string;
  autoRotate?: boolean;
  rotateSpeed?: number;
};

type DemoPerson = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  source: string;
};

type DemoCluster = {
  id: string;
  count: number;
  lat: number;
  lng: number;
};

const BRAND_COLOR = "#FC00DF";
const BRANDFETCH_KEY = "1idHhyM4UatCQKFblcg";

const MARKER_SIZE = 30;
const MARKER_OUTER_SIZE = MARKER_SIZE + 5;
const BADGE_SIZE = 15;

const PEOPLE: DemoPerson[] = [
  { id: "1", name: "Emma", lat: 51.5072, lng: -0.1276, source: "Reddit" },
  { id: "2", name: "Lucas", lat: 48.8566, lng: 2.3522, source: "Google" },
  { id: "3", name: "Sarah", lat: 52.52, lng: 13.405, source: "LinkedIn" },
  { id: "4", name: "Adam", lat: 41.0082, lng: 28.9784, source: "X" },
  { id: "5", name: "Ava", lat: 30.0444, lng: 31.2357, source: "ChatGPT" },
  { id: "6", name: "Liam", lat: 6.5244, lng: 3.3792, source: "Reddit" },
  { id: "7", name: "Sophia", lat: -1.2921, lng: 36.8219, source: "Google" },
  { id: "8", name: "Daniel", lat: 25.2048, lng: 55.2708, source: "LinkedIn" },
  { id: "9", name: "Mia", lat: 19.076, lng: 72.8777, source: "Instagram" },
  { id: "10", name: "Noah", lat: 28.6139, lng: 77.209, source: "Reddit" },
  { id: "11", name: "Olivia", lat: 13.7563, lng: 100.5018, source: "Google" },
  { id: "12", name: "Ethan", lat: 1.3521, lng: 103.8198, source: "X" },
  { id: "13", name: "Chloe", lat: 35.6762, lng: 139.6503, source: "YouTube" },
  { id: "14", name: "Jack", lat: 37.5665, lng: 126.978, source: "LinkedIn" },
  { id: "15", name: "Amelia", lat: -33.8688, lng: 151.2093, source: "Google" },
  { id: "16", name: "Mason", lat: -23.5505, lng: -46.6333, source: "Reddit" },
  { id: "17", name: "Harper", lat: 40.7128, lng: -74.006, source: "Perplexity" },
  { id: "18", name: "Logan", lat: 34.0522, lng: -118.2437, source: "Google" },
  { id: "19", name: "Ella", lat: 43.6532, lng: -79.3832, source: "LinkedIn" },
  { id: "20", name: "James", lat: 19.4326, lng: -99.1332, source: "X" },

  { id: "21", name: "Nora", lat: 59.9139, lng: 10.7522, source: "Claude" },
  { id: "22", name: "Leo", lat: 55.6761, lng: 12.5683, source: "Google" },
  { id: "23", name: "Isla", lat: 52.3676, lng: 4.9041, source: "Reddit" },
  { id: "24", name: "Mila", lat: 50.8503, lng: 4.3517, source: "LinkedIn" },
  { id: "25", name: "Theo", lat: 47.3769, lng: 8.5417, source: "Direct" },
  { id: "26", name: "Aria", lat: 45.4642, lng: 9.19, source: "Google" },
  { id: "27", name: "Finn", lat: 40.4168, lng: -3.7038, source: "Reddit" },
  { id: "28", name: "Ruby", lat: 38.7223, lng: -9.1393, source: "X" },
  { id: "29", name: "Kai", lat: 53.3498, lng: -6.2603, source: "LinkedIn" },
  { id: "30", name: "Lena", lat: 50.0755, lng: 14.4378, source: "Google" },
  { id: "31", name: "Henry", lat: 48.2082, lng: 16.3738, source: "ChatGPT" },
  { id: "32", name: "Zoe", lat: 52.2297, lng: 21.0122, source: "Reddit" },
  { id: "33", name: "Max", lat: 47.4979, lng: 19.0402, source: "Google" },
  { id: "34", name: "Ivy", lat: 44.4268, lng: 26.1025, source: "LinkedIn" },
  { id: "35", name: "Eli", lat: 37.9838, lng: 23.7275, source: "YouTube" },

  { id: "36", name: "Amina", lat: 33.5731, lng: -7.5898, source: "Reddit" },
  { id: "37", name: "Yara", lat: 36.8065, lng: 10.1815, source: "Google" },
  { id: "38", name: "Omar", lat: 31.2001, lng: 29.9187, source: "LinkedIn" },
  { id: "39", name: "Layla", lat: 24.7136, lng: 46.6753, source: "Instagram" },
  { id: "40", name: "Sam", lat: 32.0853, lng: 34.7818, source: "X" },
  { id: "41", name: "Nina", lat: 35.6892, lng: 51.389, source: "Google" },
  { id: "42", name: "Ravi", lat: 23.8103, lng: 90.4125, source: "Reddit" },
  { id: "43", name: "Mei", lat: 31.2304, lng: 121.4737, source: "LinkedIn" },
  { id: "44", name: "Hana", lat: 35.1796, lng: 129.0756, source: "Perplexity" },
  { id: "45", name: "Sora", lat: 34.6937, lng: 135.5023, source: "Google" },

  { id: "46", name: "Grace", lat: -26.2041, lng: 28.0473, source: "Reddit" },
  { id: "47", name: "Ben", lat: -34.9285, lng: 138.6007, source: "Google" },
  { id: "48", name: "Luca", lat: -37.8136, lng: 144.9631, source: "LinkedIn" },
  { id: "49", name: "Sofia", lat: -36.8485, lng: 174.7633, source: "Claude" },
  { id: "50", name: "Mateo", lat: -12.0464, lng: -77.0428, source: "X" },
  { id: "51", name: "Val", lat: -34.6037, lng: -58.3816, source: "Google" },
  { id: "52", name: "Luna", lat: -33.4489, lng: -70.6693, source: "Reddit" },

  { id: "53", name: "Tara", lat: 60.1699, lng: 24.9384, source: "Google" },
  { id: "54", name: "Rosa", lat: 59.3293, lng: 18.0686, source: "LinkedIn" },
  { id: "55", name: "Mira", lat: 56.9496, lng: 24.1052, source: "Reddit" },
  { id: "56", name: "Ivan", lat: 45.815, lng: 15.9819, source: "GitHub" },
  { id: "57", name: "Alex", lat: 44.7866, lng: 20.4489, source: "X" },
  { id: "58", name: "Sara", lat: 42.6977, lng: 23.3219, source: "Google" },
  { id: "59", name: "Dina", lat: 41.9028, lng: 12.4964, source: "Reddit" },
  { id: "60", name: "Pia", lat: 39.4699, lng: -0.3763, source: "LinkedIn" },
  { id: "61", name: "Timo", lat: 35.9375, lng: 14.3754, source: "YouTube" },
  { id: "62", name: "Nia", lat: 14.5995, lng: 120.9842, source: "Google" },
  { id: "63", name: "Ken", lat: 22.3193, lng: 114.1694, source: "Reddit" },
  { id: "64", name: "Anya", lat: 25.033, lng: 121.5654, source: "LinkedIn" },
  { id: "65", name: "Rio", lat: -6.2088, lng: 106.8456, source: "X" },
  { id: "66", name: "Tess", lat: 3.139, lng: 101.6869, source: "ChatGPT" },
];

const CLUSTERS: DemoCluster[] = [
  { id: "c1", count: 5, lat: 40.7, lng: -74 },
  { id: "c2", count: 3, lat: 34.05, lng: -118.24 },
  { id: "c3", count: 8, lat: 51.5, lng: -0.1 },
  { id: "c4", count: 6, lat: 48.85, lng: 2.35 },
  { id: "c5", count: 4, lat: 52.52, lng: 13.4 },
  { id: "c6", count: 9, lat: 28.61, lng: 77.2 },
  { id: "c7", count: 7, lat: 35.67, lng: 139.65 },
  { id: "c8", count: 5, lat: -33.86, lng: 151.2 },
  { id: "c9", count: 3, lat: -23.55, lng: -46.63 },
  { id: "c10", count: 6, lat: 30.04, lng: 31.23 },
];

const AVATAR_COLORS = [
  "#A78BFA",
  "#60A5FA",
  "#38BDF8",
  "#34D399",
  "#86EFAC",
  "#FBBF24",
  "#FDBA74",
  "#FB7185",
  "#F472B6",
  "#C084FC",
];

const VISITORS_STYLE = {
  version: 8,
  name: "Bantico",
  imports: [
    {
      id: "basemap",
      url: "mapbox://styles/mapbox/standard",
    },
  ],
  sources: {},
  projection: {
    name: "globe",
  },
  fog: {
    range: [0.5, 10],
    color: "rgba(255,255,255,0)",
    "high-color": "rgba(255,255,255,0)",
    "space-color": "rgba(0,0,0,0)",
    "horizon-blend": 0,
    "star-intensity": 0,
  },
  layers: [],
} as any;

function BoringAvatar({
  name,
  size = MARKER_SIZE,
  colors = AVATAR_COLORS,
}: {
  name: string;
  size?: number;
  colors?: string[];
}) {
  const hash = [...name].reduce((a, c) => a + c.charCodeAt(0), 0);
  const bg = colors[hash % colors.length];
  const c1 = colors[(hash * 3) % colors.length];
  const c2 = colors[(hash * 7) % colors.length];
  const r1 = (hash * 13) % 360;
  const r2 = (hash * 17) % 360;
  const safeName = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  const id = `av-${safeName}-${hash}`;

  return (
    <svg
      viewBox="0 0 80 80"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      role="img"
      aria-hidden="true"
      style={{ display: "block" }}
    >
      <defs>
        <filter
          id={`filter-${id}`}
          filterUnits="userSpaceOnUse"
          colorInterpolationFilters="sRGB"
        >
          <feFlood floodOpacity={0} result="BackgroundImageFix" />
          <feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape" />
          <feGaussianBlur stdDeviation={7} result="effect1_foregroundBlur" />
        </filter>
      </defs>

      <mask
        id={id}
        maskUnits="userSpaceOnUse"
        x={0}
        y={0}
        width={80}
        height={80}
      >
        <rect width={80} height={80} rx={160} fill="#FFFFFF" />
      </mask>

      <g mask={`url(#${id})`}>
        <rect width={80} height={80} fill={bg} />
        <path
          filter={`url(#filter-${id})`}
          d="M32.414 59.35L50.376 70.5H72.5v-71H33.728L26.5 13.381l19.057 27.08L32.414 59.35z"
          fill={c1}
          transform={`translate(-4 4) rotate(${r1} 40 40) scale(1.4)`}
        />
        <path
          filter={`url(#filter-${id})`}
          d="M22.216 24L0 46.75l14.108 38.129L78 86l-3.081-59.276-22.378 4.005 12.972 20.186-23.35 27.395L22.215 24z"
          fill={c2}
          transform={`translate(-2 2) rotate(${r2} 40 40) scale(1.4)`}
          style={{ mixBlendMode: "overlay" }}
        />
      </g>
    </svg>
  );
}

function wrapLng(lng: number) {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

function sourceBrandDomain(source: string) {
  const s = source.toLowerCase().trim();

  if (s.includes("reddit")) return "reddit.com";
  if (s.includes("google")) return "google.com";
  if (s.includes("linkedin")) return "linkedin.com";
  if (s.includes("instagram")) return "instagram.com";
  if (s.includes("youtube")) return "youtube.com";
  if (s.includes("perplexity")) return "perplexity.ai";
  if (s.includes("claude") || s.includes("anthropic")) return "anthropic.com";
  if (s.includes("chatgpt") || s.includes("openai")) return "openai.com";
  if (s.includes("github")) return "github.com";
  if (s.includes("twitter") || s === "x" || s.includes("x /")) return "x.com";
  if (s.includes("tiktok")) return "tiktok.com";
  if (s.includes("facebook")) return "facebook.com";
  if (s.includes("substack") || s.includes("newsletter")) return "substack.com";

  return null;
}

function sourceFallbackLabel(source: string) {
  const s = source.toLowerCase().trim();

  if (s.includes("reddit")) return "r";
  if (s.includes("google")) return "G";
  if (s.includes("linkedin")) return "in";
  if (s.includes("instagram")) return "IG";
  if (s.includes("youtube")) return "▶";
  if (s.includes("perplexity")) return "P";
  if (s.includes("claude")) return "C";
  if (s.includes("chatgpt") || s.includes("openai")) return "AI";
  if (s.includes("github")) return "GH";
  if (s.includes("twitter") || s === "x") return "X";
  if (s.includes("direct")) return "↗";

  return "•";
}

function brandfetchIconUrl(domain: string) {
  return `https://cdn.brandfetch.io/domain/${domain}/w/64/h/64/icon?c=${BRANDFETCH_KEY}`;
}

function SourceBadge({ source }: { source: string }) {
  const [failed, setFailed] = useState(false);
  const domain = sourceBrandDomain(source);
  const showLogo = !!domain && !failed;

  return (
    <div
      style={{
        position: "absolute",
        right: -4,
        bottom: -2,
        width: BADGE_SIZE,
        height: BADGE_SIZE,
        borderRadius: 9999,
        background: "#ffffff",
        border: "1px solid #ffffff",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
        pointerEvents: "none",
        zIndex: 3,
        boxShadow:
          "0 1px 4px rgba(0,0,0,0.16), 0 0 0 0.5px rgba(0,0,0,0.08)",
      }}
    >
      {showLogo ? (
        <img
          src={brandfetchIconUrl(domain)}
          alt={source}
          draggable={false}
          onError={() => setFailed(true)}
          style={{
            width: BADGE_SIZE - 2,
            height: BADGE_SIZE - 2,
            borderRadius: 9999,
            objectFit: "contain",
            display: "block",
            background: "#ffffff",
            userSelect: "none",
            pointerEvents: "none",
          }}
        />
      ) : (
        <span
          style={{
            color: "#111111",
            fontSize: sourceFallbackLabel(source).length > 1 ? 6.5 : 8,
            fontWeight: 800,
            lineHeight: 1,
            fontFamily: "Inter, system-ui, sans-serif",
          }}
        >
          {sourceFallbackLabel(source)}
        </span>
      )}
    </div>
  );
}

function makeMapBackgroundTransparent(map: mapboxgl.Map) {
  const apply = () => {
    try {
      const canvas = map.getCanvas();
      const container = map.getContainer();

      canvas.style.background = "transparent";
      container.style.background = "transparent";
      canvas.style.setProperty("background", "transparent", "important");
      container.style.setProperty("background", "transparent", "important");
      canvas.style.setProperty("background-color", "transparent", "important");
      container.style.setProperty("background-color", "transparent", "important");
    } catch {}

    try {
      map.setFog({
        range: [0.5, 10],
        color: "rgba(255,255,255,0)",
        "high-color": "rgba(255,255,255,0)",
        "space-color": "rgba(0,0,0,0)",
        "horizon-blend": 0,
        "star-intensity": 0,
      } as any);
    } catch {}

    const style = map.getStyle();
    const layers = style.layers ?? [];

    for (const layer of layers) {
      try {
        if (layer.type === "background") {
          map.setPaintProperty(
            layer.id,
            "background-color" as any,
            "rgba(255,255,255,0)" as any
          );
          map.setPaintProperty(layer.id, "background-opacity" as any, 0 as any);
        }

        if (layer.type === "sky") {
          map.setPaintProperty(layer.id, "sky-opacity" as any, 0 as any);
          map.setPaintProperty(
            layer.id,
            "sky-atmosphere-sun-intensity" as any,
            0 as any
          );
        }
      } catch {}
    }
  };

  apply();

  requestAnimationFrame(() => {
    apply();
  });

  window.setTimeout(() => {
    apply();
  }, 250);
}

function GlobeAvatarMarker({
  name,
  source,
}: {
  name: string;
  source: string;
}) {
  return (
    <div
      style={{
        width: 50,
        height: 50,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        pointerEvents: "none",
        overflow: "visible",
      }}
    >
      <div
        style={{
          position: "relative",
          width: MARKER_OUTER_SIZE,
          height: MARKER_OUTER_SIZE,
          borderRadius: 9999,
          background: "#ffffff",
          padding: 2.5,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxShadow:
            "0 1px 1px 1px rgba(0,0,0,0.08), 0 0 0 0.5px rgba(0,0,0,0.06)",
        }}
      >
        <div
          style={{
            width: MARKER_SIZE,
            height: MARKER_SIZE,
            borderRadius: 9999,
            overflow: "hidden",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <BoringAvatar name={name} size={MARKER_SIZE} />
        </div>

        <SourceBadge source={source} />
      </div>
    </div>
  );
}

function GlobeClusterMarker({ count }: { count: number }) {
  return (
    <div
      style={{
        width: 46,
        height: 46,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        pointerEvents: "none",
        overflow: "visible",
      }}
    >
      <div
        style={{
          width: MARKER_OUTER_SIZE,
          height: MARKER_OUTER_SIZE,
          borderRadius: 9999,
          background: "#ffffff",
          padding: 2.5,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxShadow:
            "0 1px 1px 1px rgba(0,0,0,0.08), 0 0 0 0.5px rgba(0,0,0,0.06)",
        }}
      >
        <div
          style={{
            width: MARKER_SIZE,
            height: MARKER_SIZE,
            borderRadius: 9999,
            background: BRAND_COLOR,
            color: "#ffffff",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 13,
            fontWeight: 700,
            lineHeight: 1,
            letterSpacing: "-0.04em",
            fontFamily: "Inter, system-ui, sans-serif",
          }}
        >
          {count}
        </div>
      </div>
    </div>
  );
}

export default function VisitorsD3Globe({
  className = "h-full w-full",
  autoRotate = false,
  rotateSpeed = 0.7,
}: GlobeProps) {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const rotateRafRef = useRef<number | null>(null);

  const markerMapRef = useRef<Map<string, mapboxgl.Marker>>(new Map());
  const rootMapRef = useRef<Map<string, Root>>(new Map());

  const styleReadyRef = useRef(false);

  const [isInView, setIsInView] = useState(false);
  const [mapReady, setMapReady] = useState(false);

  const createMarkers = useCallback(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    for (const person of PEOPLE) {
      const id = `person-${person.id}`;
      if (markerMapRef.current.has(id)) continue;

      const el = document.createElement("div");
      el.style.overflow = "visible";
      el.style.willChange = "transform";
      el.style.pointerEvents = "none";

      const root = createRoot(el);
      root.render(
        <GlobeAvatarMarker name={person.name} source={person.source} />
      );

      const marker = new mapboxgl.Marker({
        element: el,
        anchor: "center",
        occludedOpacity: 0.16,
      } as any)
        .setLngLat([person.lng, person.lat])
        .addTo(map);

      markerMapRef.current.set(id, marker);
      rootMapRef.current.set(id, root);
    }

    for (const cluster of CLUSTERS) {
      const id = `cluster-${cluster.id}`;
      if (markerMapRef.current.has(id)) continue;

      const el = document.createElement("div");
      el.style.overflow = "visible";
      el.style.willChange = "transform";
      el.style.pointerEvents = "none";

      const root = createRoot(el);
      root.render(<GlobeClusterMarker count={cluster.count} />);

      const marker = new mapboxgl.Marker({
        element: el,
        anchor: "center",
        occludedOpacity: 0.16,
      } as any)
        .setLngLat([cluster.lng, cluster.lat])
        .addTo(map);

      markerMapRef.current.set(id, marker);
      rootMapRef.current.set(id, root);
    }
  }, []);

  useEffect(() => {
    const node = shellRef.current;
    if (!node) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        setIsInView(entry.isIntersecting);
      },
      { rootMargin: "140px" }
    );

    observer.observe(node);

    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = new mapboxgl.Map({
      container: mapContainerRef.current,
      style: VISITORS_STYLE,
      center: [12, 18],
      zoom: 2.25,
      minZoom: 2.25,
      projection: "globe" as any,
      dragRotate: false,
      dragPan: false,
      pitchWithRotate: false,
      attributionControl: false,
      preserveDrawingBuffer: false,
      antialias: false,
      renderWorldCopies: false,
      interactive: false,
      cooperativeGestures: false,
      canvasContextAttributes: {
        alpha: true,
        premultipliedAlpha: true,
      },
    } as any);

    mapRef.current = map;

    map.scrollZoom.disable();
    map.boxZoom.disable();
    map.doubleClickZoom.disable();
    map.keyboard.disable();
    map.dragPan.disable();
    map.dragRotate.disable();

    try {
      map.touchZoomRotate.disable();
      (map.touchZoomRotate as any).disableRotation?.();
      (map as any).touchPitch?.disable?.();
    } catch {}

    const canvas = map.getCanvas();

    const removeCanvasFocus = () => {
      try {
        canvas.removeAttribute("tabindex");
        canvas.setAttribute("tabindex", "-1");
        canvas.removeAttribute("aria-label");
        canvas.removeAttribute("role");
        canvas.style.outline = "none";
        canvas.style.boxShadow = "none";
        canvas.style.pointerEvents = "none";
        canvas.style.setProperty("-webkit-tap-highlight-color", "transparent");
        canvas.style.setProperty("-webkit-focus-ring-color", "transparent");
        canvas.blur();
      } catch {}
    };

    const handleStyleLoad = () => {
      try {
        map.setProjection("globe" as any);
      } catch {}

      makeMapBackgroundTransparent(map);
      removeCanvasFocus();

      styleReadyRef.current = true;
      setMapReady(true);

      requestAnimationFrame(() => {
        makeMapBackgroundTransparent(map);
        removeCanvasFocus();
        createMarkers();
      });
    };

    const handleMapLoad = () => {
      makeMapBackgroundTransparent(map);
      removeCanvasFocus();

      requestAnimationFrame(() => {
        makeMapBackgroundTransparent(map);
        removeCanvasFocus();
      });
    };

    removeCanvasFocus();

    map.on("style.load", handleStyleLoad);
    map.on("load", handleMapLoad);
    map.once("idle", handleMapLoad);

    resizeObserverRef.current = new ResizeObserver(() => {
      map.resize();
      makeMapBackgroundTransparent(map);
      removeCanvasFocus();
    });

    if (shellRef.current) {
      resizeObserverRef.current.observe(shellRef.current);
    }

    return () => {
      resizeObserverRef.current?.disconnect();
      resizeObserverRef.current = null;

      if (rotateRafRef.current !== null) {
        window.cancelAnimationFrame(rotateRafRef.current);
        rotateRafRef.current = null;
      }

      map.off("style.load", handleStyleLoad);
      map.off("load", handleMapLoad);
      map.off("idle", handleMapLoad);

      for (const marker of markerMapRef.current.values()) {
        try {
          marker.remove();
        } catch {}
      }

      markerMapRef.current.clear();

      for (const root of rootMapRef.current.values()) {
        try {
          root.unmount();
        } catch {}
      }

      rootMapRef.current.clear();

      styleReadyRef.current = false;
      setMapReady(false);

      map.remove();
      mapRef.current = null;
    };
  }, [createMarkers]);

  useEffect(() => {
    if (!mapReady) return;
    createMarkers();
  }, [mapReady, createMarkers]);

  useEffect(() => {
    if (!autoRotate) return;

    let last = performance.now();

    const tick = (now: number) => {
      const map = mapRef.current;

      if (map && styleReadyRef.current && isInView) {
        const dt = Math.min((now - last) / 1000, 0.05);
        last = now;

        try {
          const center = map.getCenter();
          map.setCenter([wrapLng(center.lng + rotateSpeed * dt), center.lat]);
        } catch {}
      } else {
        last = now;
      }

      rotateRafRef.current = window.requestAnimationFrame(tick);
    };

    rotateRafRef.current = window.requestAnimationFrame(tick);

    return () => {
      if (rotateRafRef.current !== null) {
        window.cancelAnimationFrame(rotateRafRef.current);
        rotateRafRef.current = null;
      }
    };
  }, [autoRotate, rotateSpeed, isInView]);

  return (
    <div
      ref={shellRef}
      className={className}
      style={{
        position: "relative",
        overflow: "hidden",
        pointerEvents: "none",
        background: "transparent",
      }}
    >
      <div
        ref={mapContainerRef}
        style={{
          width: "100%",
          height: "100%",
          pointerEvents: "none",
          touchAction: "none",
          background: "transparent",
        }}
      />

      <style jsx global>{`
        .mapboxgl-map {
          font-family: Inter, system-ui, sans-serif;
          background: transparent !important;
          background-color: transparent !important;
          pointer-events: none !important;
          -webkit-tap-highlight-color: transparent !important;
        }

        .mapboxgl-canvas {
          outline: none !important;
          pointer-events: none !important;
          touch-action: none !important;
          background: transparent !important;
          background-color: transparent !important;
          box-shadow: none !important;
          -webkit-tap-highlight-color: transparent !important;
          -webkit-focus-ring-color: transparent !important;
        }

        .mapboxgl-canvas:focus,
        .mapboxgl-canvas:focus-visible,
        .mapboxgl-canvas:active {
          outline: none !important;
          box-shadow: none !important;
          -webkit-tap-highlight-color: transparent !important;
          -webkit-focus-ring-color: transparent !important;
        }

        .mapboxgl-canvas-container {
          cursor: default !important;
          pointer-events: none !important;
          touch-action: none !important;
          background: transparent !important;
          background-color: transparent !important;
          -webkit-tap-highlight-color: transparent !important;
        }

        .mapboxgl-canvas-container.mapboxgl-interactive:active {
          cursor: default !important;
        }

        .mapboxgl-marker {
          pointer-events: none !important;
          overflow: visible !important;
          will-change: transform;
        }

        .mapboxgl-marker > div {
          overflow: visible !important;
          pointer-events: none !important;
        }

        .mapboxgl-control-container {
          display: none !important;
        }
      `}</style>
    </div>
  );
}