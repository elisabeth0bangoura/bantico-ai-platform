"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { MapPin, LocateFixed } from "lucide-react";
import "mapbox-gl/dist/mapbox-gl.css";

export type MarketMapLead = {
  id: string;
  channel: "linkedin" | "reddit";
  place: string;
  latitude: number | null;
  longitude: number | null;
  accepted: boolean;
  replied: boolean;
  interested: boolean;
};

type Status = "contacted" | "accepted" | "replied" | "interested";
type LocationGroup = {
  key: string;
  label: string;
  query: string;
  latitude: number | null;
  longitude: number | null;
  countryCode: string;
  region: string;
  isCity: boolean;
  contacted: number;
  accepted: number;
  replied: number;
  interested: number;
};

const STATUS_OPTIONS: { id: Status; label: string; color: string }[] = [
  { id: "contacted", label: "Contacted", color: "#8881FE" },
  { id: "accepted", label: "Accepted", color: "#286CFB" },
  { id: "replied", label: "Replied", color: "#00C5DF" },
  { id: "interested", label: "Interested", color: "#FFA62B" },
];

// Attio-inspired map colors. Keep the bold Stanley colors for stage indicators;
// geographic fills remain quiet so the map reads clearly underneath them.
const MAP_AREA_COLORS: Record<Status, string> = {
  contacted: "#B5C9F4",
  accepted: "#91B2F0",
  replied: "#8FCED9",
  interested: "#F1C79B",
};

// Style the Mapbox Light basemap like Attio: pale land, soft gray water,
// quiet borders. Branding and required attribution are intentionally retained.
function styleQuietBasemap(map: import("mapbox-gl").Map) {
  const layers = map.getStyle().layers ?? [];
  for (const layer of layers) {
    const id = layer.id.toLowerCase();
    try {
      if (layer.type === "background") {
        map.setPaintProperty(layer.id, "background-color", "#F0F0F0");
      } else if (layer.type === "fill" && /water|ocean|lake/.test(id)) {
        map.setPaintProperty(layer.id, "fill-color", "#DBDBDB");
      } else if (layer.type === "fill" && /land|park|glacier/.test(id)) {
        map.setPaintProperty(layer.id, "fill-color", "#F0F0F0");
      } else if (layer.type === "line" && /admin|boundary|border/.test(id)) {
        map.setPaintProperty(layer.id, "line-color", "#CFCFCF");
      }
    } catch {
      // Some Mapbox style layers use expressions and cannot be overridden.
      // Preserve their built-in styling instead of interrupting map loading.
    }
  }
}

// The public (pk.) token is designed for browser use. Prefer the environment
// variable, with the public token supplied for this page as a fallback.
const MAPBOX_PUBLIC_TOKEN =
  process.env.NEXT_PUBLIC_MAPBOX_TOKEN ||
  "pk.eyJ1IjoiZWxpbWVlbGkiLCJhIjoiY21td2dwbHhwMnVlejJzcXhjeG5mcTNybSJ9.t3mzHqHuy4L8ZHZ3eWUhFw";

const MAX_PLACE_LOOKUPS = 60;
const numberLabel = (n: number) => new Intl.NumberFormat("en-US").format(n);

function groupLeads(leads: MarketMapLead[]): LocationGroup[] {
  const groups = new Map<string, LocationGroup>();
  for (const lead of leads) {
    const hasCoordinates = lead.latitude !== null && lead.longitude !== null &&
      Number.isFinite(lead.latitude) && Number.isFinite(lead.longitude);
    const place = lead.place.trim();
    if (!hasCoordinates && !place) continue;
    // Coordinate groups are rounded solely to combine nearby saved positions,
    // not to imply a particular prospect's precise street-level location.
    const id = hasCoordinates
      ? `coord:${lead.latitude!.toFixed(3)},${lead.longitude!.toFixed(3)}`
      : `place:${place.toLocaleLowerCase()}`;
    let group = groups.get(id);
    if (!group) {
      group = {
        key: id,
        label: place || "Saved location",
        query: place,
        latitude: hasCoordinates ? lead.latitude : null,
        longitude: hasCoordinates ? lead.longitude : null,
        countryCode: "",
        region: "",
        isCity: false,
        contacted: 0,
        accepted: 0,
        replied: 0,
        interested: 0,
      };
      groups.set(id, group);
    }
    group.contacted += 1;
    if (lead.accepted) group.accepted += 1;
    if (lead.replied) group.replied += 1;
    if (lead.interested) group.interested += 1;
  }
  return [...groups.values()].sort((a, b) => b.contacted - a.contacted);
}

function makePopupContent(group: LocationGroup): HTMLElement {
  // Build text nodes, not HTML strings, because lead locations are user data.
  const wrap = document.createElement("div");
  wrap.className = "mtd-map-popup-content";
  const title = document.createElement("strong");
  title.textContent = group.label;
  wrap.appendChild(title);
  for (const stage of STATUS_OPTIONS) {
    const line = document.createElement("div");
    const label = document.createElement("span");
    label.textContent = stage.label;
    const amount = document.createElement("b");
    amount.textContent = numberLabel(group[stage.id]);
    line.append(label, amount);
    wrap.appendChild(line);
  }
  return wrap;
}

export default function MarketLocationMap({ leads, loading }: {
  leads: MarketMapLead[];
  loading: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<import("mapbox-gl").Map | null>(null);
  const mapboxRef = useRef<typeof import("mapbox-gl")["default"] | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState("");
  const [locating, setLocating] = useState(false);
  const [locations, setLocations] = useState<LocationGroup[]>([]);
  const autoFocused = useRef(false);
  const popupRef = useRef<import("mapbox-gl").Popup | null>(null);
  const [status, setStatus] = useState<Status>("contacted");
  const [channel, setChannel] = useState<"all" | "linkedin" | "reddit">("all");

  const inChannel = useMemo(() => channel === "all"
    ? leads : leads.filter(lead => lead.channel === channel), [leads, channel]);
  const groups = useMemo(() => groupLeads(inChannel), [inChannel]);
  const unlocated = inChannel.length - groups.reduce((sum, group) => sum + group.contacted, 0);
  const withKnownGeo = groups.filter(group => group.latitude !== null && group.longitude !== null);
  const toGeocode = groups.filter(group => group.latitude === null || group.longitude === null);
  const hasLinkedIn = leads.some(lead => lead.channel === "linkedin");
  const hasReddit = leads.some(lead => lead.channel === "reddit");
  // Reddit doesn't have a connection-acceptance step.
  const effectiveStatus = status === "accepted" && channel === "reddit" ? "contacted" : status;
  const availableStages = STATUS_OPTIONS.filter(option =>
    option.id !== "accepted" || (hasLinkedIn && channel !== "reddit"));

  useEffect(() => {
    let cancelled = false;
    let localMap: import("mapbox-gl").Map | null = null;
    let removeModifierWheel: (() => void) | undefined;
    async function setup() {
      if (!MAPBOX_PUBLIC_TOKEN || !container.current) {
        setMapError("The Mapbox public access token is missing.");
        return;
      }
      try {
        const mapboxgl = (await import("mapbox-gl")).default;
        if (cancelled || !container.current) return;
        mapboxgl.accessToken = MAPBOX_PUBLIC_TOKEN;
        mapboxRef.current = mapboxgl;
        localMap = new mapboxgl.Map({
          container: container.current,
          style: "mapbox://styles/mapbox/light-v11",
          projection: "mercator",
          // Start at a regional scale; the actual market region is framed below.
          center: [-97, 38],
          zoom: 3.0,
          minZoom: 0.7,
          maxZoom: 14,
          dragRotate: false,
          pitchWithRotate: false,
          // Disable Mapbox's cooperative-gestures overlay. Normal wheel events
          // scroll the page; intentional Ctrl/Command + wheel zoom is handled
          // below without the dark instructional screen.
          scrollZoom: false,
          cooperativeGestures: false,
          renderWorldCopies: false,
        });
        mapRef.current = localMap;
        localMap.touchZoomRotate.disableRotation();
        // Mapbox cooperativeGestures displays a full dark overlay when users
        // scroll over the map. Preserve intentional modifier-key wheel zoom
        // without enabling that overlay or stealing regular page scrolling.
        const mapElement = container.current;
        const zoomOnModifierWheel = (event: WheelEvent) => {
          if (!event.ctrlKey && !event.metaKey) return;
          if (!localMap) return;
          event.preventDefault();
          const rect = localMap.getCanvasContainer().getBoundingClientRect();
          const around = localMap.unproject([
            event.clientX - rect.left,
            event.clientY - rect.top,
          ]);
          const pixelDelta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1);
          const change = Math.max(-0.5, Math.min(0.5, -pixelDelta / 450));
          localMap.easeTo({ zoom: localMap.getZoom() + change, around, duration: 0 });
        };
        mapElement?.addEventListener("wheel", zoomOnModifierWheel, { passive: false });
        removeModifierWheel = () => mapElement?.removeEventListener("wheel", zoomOnModifierWheel);
        localMap.addControl(new mapboxgl.NavigationControl({ showCompass: false }), "top-right");
        localMap.once("load", () => {
          if (cancelled || !localMap) return;
          try {
            styleQuietBasemap(localMap);
            // Free Mapbox country polygons, styled only for countries with real
            // geocoded outreach. Keep labels visible above the fills.
            localMap.addSource("mtd-country-boundaries", {
              type: "vector",
              url: "mapbox://mapbox.country-boundaries-v1",
            });
            const beforeLabels = localMap.getStyle().layers?.find(layer => layer.type === "symbol")?.id;
            localMap.addLayer({
              id: "mtd-country-shade",
              type: "fill",
              source: "mtd-country-boundaries",
              "source-layer": "country_boundaries",
              filter: ["==", ["get", "iso_3166_1"], "__none__"],
              paint: { "fill-color": MAP_AREA_COLORS.contacted, "fill-opacity": 0.47 },
            }, beforeLabels);
            // A simple, local highlight for cities/places. These circles are
            // approximate areas, NOT municipal polygon boundaries.
            localMap.addSource("mtd-city-areas", {
              type: "geojson", data: { type: "FeatureCollection", features: [] },
            });
            localMap.addLayer({
              id: "mtd-city-shade", type: "circle", source: "mtd-city-areas",
              paint: {
                "circle-color": MAP_AREA_COLORS.contacted,
                "circle-radius": ["interpolate", ["linear"], ["zoom"], 2, 7, 4, 13, 6, 24, 9, 36],
                "circle-opacity": 0.27,
                "circle-blur": 0.35,
                "circle-stroke-color": MAP_AREA_COLORS.contacted,
                "circle-stroke-width": 0.8,
                "circle-stroke-opacity": 0.25,
              },
            }, beforeLabels);
          } catch (error) {
            console.warn("[MarketLocationMap] region layers not available:", error);
          }
          setMapReady(true);
        });
        localMap.on("error", (event) => {
          if (!cancelled && !localMap?.isStyleLoaded()) {
            setMapError("The map couldn't load. Check your Mapbox token and allowed domains.");
          }
          // Mapbox handles individual tile errors internally.
          console.warn("[MarketLocationMap] Mapbox:", event.error);
        });
      } catch (error) {
        if (!cancelled) {
          console.error("[MarketLocationMap] failed to initialize Mapbox:", error);
          setMapError("Could not initialize Mapbox. Check that mapbox-gl is installed.");
        }
      }
    }
    void setup();
    return () => {
      cancelled = true;
      removeModifierWheel?.();
      popupRef.current?.remove();
      popupRef.current = null;
      localMap?.remove();
      if (mapRef.current === localMap) mapRef.current = null;
    };
  }, []);

  // Temporary Mapbox Geocoding v6 results are held only in component memory;
  // they are not saved to Firestore, localStorage, or any persistent cache.
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const base = [...withKnownGeo.filter(group => !group.query)];
    // Even when a lead has saved coordinates, forward-geocoding its saved
    // place name provides the authoritative country and state hierarchy.
    const requests = groups.filter(group => Boolean(group.query)).slice(0, MAX_PLACE_LOOKUPS);
    setLocations([...base, ...withKnownGeo.filter(group => Boolean(group.query))]);
    setLocating(requests.length > 0);

    async function locatePlaces() {
      const resolved: LocationGroup[] = [];
      let next = 0;
      await Promise.all(Array.from({ length: Math.min(4, requests.length) }, async () => {
        while (next < requests.length && !cancelled) {
          const item = requests[next++];
          const params = new URLSearchParams({
            q: item.query,
            access_token: MAPBOX_PUBLIC_TOKEN,
            autocomplete: "false",
            types: "country,region,place,locality",
            limit: "1",
          });
          try {
            const response = await fetch(`https://api.mapbox.com/search/geocode/v6/forward?${params}`, {
              signal: controller.signal,
              cache: "no-store",
            });
            if (!response.ok) continue;
            const json = await response.json() as {
              features?: Array<{
                geometry?: { coordinates?: number[] };
                properties?: {
                  feature_type?: string;
                  country_code?: string;
                  context?: {
                    country?: { country_code?: string; name?: string };
                    region?: { name?: string; region_code?: string };
                    place?: { name?: string };
                  };
                };
              }>;
            };
            const match = json.features?.[0];
            const coords = match?.geometry?.coordinates;
            if (!Array.isArray(coords) || coords.length < 2) continue;
            const [longitude, latitude] = coords;
            if (!Number.isFinite(longitude) || !Number.isFinite(latitude) ||
                Math.abs(longitude) > 180 || Math.abs(latitude) > 90) continue;
            const context = match?.properties?.context;
            resolved.push({
              ...item,
              longitude: item.longitude ?? longitude,
              latitude: item.latitude ?? latitude,
              countryCode: (context?.country?.country_code || match?.properties?.country_code || "").toUpperCase(),
              region: context?.region?.name || (match?.properties?.feature_type === "region" ? item.query : ""),
              isCity: Boolean(context?.place?.name || ["place", "locality"].includes(match?.properties?.feature_type || "")),
            });
          } catch (error) {
            if (!cancelled) console.warn("[MarketLocationMap] couldn't locate:", item.query, error);
          }
        }
      }));
      if (!cancelled) {
        const succeeded = new Set(resolved.map(group => group.key));
        // Keep geocoded-but-unresolved saved coordinates as pins.
        setLocations([...base, ...resolved, ...withKnownGeo.filter(group => Boolean(group.query) && !succeeded.has(group.key))]);
        setLocating(false);
      }
    }
    if (requests.length) void locatePlaces();
    return () => { cancelled = true; controller.abort(); };
  }, [groups]);

  const visible = useMemo(() => locations.filter(group => group[effectiveStatus] > 0), [locations, effectiveStatus]);
  const mapped = locations.reduce((sum, group) => sum + group.contacted, 0);

  // Choropleth layers: tint only countries/states that contain contacted
  // people in the selected stage, never prospect locations inferred from ICP.
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return;
    const color = MAP_AREA_COLORS[effectiveStatus];
    const countries = [...new Set(visible.map(item => item.countryCode).filter(code => /^[A-Z]{2}$/.test(code)))];
    if (map.getLayer("mtd-country-shade")) {
      map.setFilter("mtd-country-shade", [
        "all", ["==", ["get", "disputed"], "false"],
        ["any", ["==", ["get", "worldview"], "all"], ["in", "US", ["get", "worldview"]]],
        ["in", ["get", "iso_3166_1"], ["literal", countries]],
      ]);
      map.setPaintProperty("mtd-country-shade", "fill-color", color);
    }
    if (map.getSource("mtd-city-areas")) {
      const source = map.getSource("mtd-city-areas") as import("mapbox-gl").GeoJSONSource;
      source.setData({
        type: "FeatureCollection",
        features: visible.filter(group => group.isCity).map(group => ({
          type: "Feature" as const,
          properties: { label: group.label, count: group[effectiveStatus] },
          geometry: { type: "Point" as const, coordinates: [group.longitude!, group.latitude!] },
        })),
      });
      map.setPaintProperty("mtd-city-shade", "circle-color", color);
      map.setPaintProperty("mtd-city-shade", "circle-stroke-color", color);
    }
    const states = [...new Set(visible.filter(group => group.countryCode === "US").map(group => group.region).filter(Boolean))];
    // Public US state polygons; other countries still receive the country fill
    // and localized city highlights. Never substitute fake bounding rectangles.
    if (states.length && !map.getSource("mtd-us-states")) {
      try {
        map.addSource("mtd-us-states", {
          type: "geojson",
          data: "https://raw.githubusercontent.com/PublicaMundi/MappingAPI/master/data/geojson/us-states.json",
        });
        const beforeLabels = map.getStyle().layers?.find(layer => layer.type === "symbol")?.id;
        map.addLayer({
          id: "mtd-state-shade", type: "fill", source: "mtd-us-states",
          filter: ["in", ["get", "name"], ["literal", states]],
          paint: { "fill-color": color, "fill-opacity": 0.62 },
        }, beforeLabels);
        map.addLayer({
          id: "mtd-state-border", type: "line", source: "mtd-us-states",
          filter: ["in", ["get", "name"], ["literal", states]],
          paint: { "line-color": "#AEBAD1", "line-opacity": 0.44, "line-width": 0.85 },
        }, beforeLabels);
      } catch (error) {
        console.warn("[MarketLocationMap] state outlines unavailable:", error);
      }
    }
    if (map.getLayer("mtd-state-shade")) {
      map.setFilter("mtd-state-shade", ["in", ["get", "name"], ["literal", states]]);
      map.setPaintProperty("mtd-state-shade", "fill-color", color);
    }
    if (map.getLayer("mtd-state-border")) {
      map.setFilter("mtd-state-border", ["in", ["get", "name"], ["literal", states]]);
      map.setPaintProperty("mtd-state-border", "line-color", "#AEBAD1");
    }
    // City halos should render above state fills while staying behind labels.
    if (map.getLayer("mtd-city-shade")) {
      const beforeLabels = map.getStyle().layers?.find(layer => layer.type === "symbol")?.id;
      map.moveLayer("mtd-city-shade", beforeLabels);
    }
  }, [mapReady, visible, effectiveStatus]);

  // First load: frame the *region* rather than zooming into a single pin.
  // For mainland U.S. tests, keep the contiguous U.S. in view (as on the
  // reports reference screenshot). Elsewhere, fit every saved location with
  // enough surrounding geography to make the result understandable.
  useEffect(() => {
    if (!mapReady || locating || autoFocused.current) return;
    const map = mapRef.current;
    const mapboxgl = mapboxRef.current;
    if (!map || !mapboxgl) return;
    const mappedLocations = locations.filter(group =>
      group.longitude !== null && group.latitude !== null &&
      Number.isFinite(group.longitude) && Number.isFinite(group.latitude)
    );
    if (!mappedLocations.length) return;
    autoFocused.current = true;

    const mainlandUS = mappedLocations.every(group =>
      group.countryCode === "US" &&
      group.longitude! >= -125 && group.longitude! <= -66 &&
      group.latitude! >= 24 && group.latitude! <= 50
    );

    if (mainlandUS) {
      // Show the U.S. *region*, with Mexico/Canada context and all pins visible.
      map.fitBounds([[-125.5, 24], [-66, 50.5]], {
        padding: { top: 26, bottom: 26, left: 35, right: 35 },
        maxZoom: 3.7,
        duration: 800,
        essential: true,
      });
      return;
    }

    const bounds = new mapboxgl.LngLatBounds();
    mappedLocations.forEach(group => bounds.extend([group.longitude!, group.latitude!]));
    const southWest = bounds.getSouthWest();
    const northEast = bounds.getNorthEast();
    // Never zoom tightly into one individual city on initial load.
    const centerLng = (southWest.lng + northEast.lng) / 2;
    const centerLat = (southWest.lat + northEast.lat) / 2;
    const halfLng = Math.max(5, (northEast.lng - southWest.lng) / 2);
    const halfLat = Math.max(3.5, (northEast.lat - southWest.lat) / 2);
    map.fitBounds([
      [Math.max(-180, centerLng - halfLng), Math.max(-80, centerLat - halfLat)],
      [Math.min(180, centerLng + halfLng), Math.min(80, centerLat + halfLat)],
    ], {
      padding: { top: 35, bottom: 35, left: 45, right: 45 },
      maxZoom: 4.5,
      duration: 800,
      essential: true,
    });
  }, [mapReady, locating, locations]);

  useEffect(() => {
    if (!mapReady || !mapboxRef.current || !mapRef.current) return;
    const mapboxgl = mapboxRef.current;
    const map = mapRef.current;
    const markers: import("mapbox-gl").Marker[] = [];
    const popups: import("mapbox-gl").Popup[] = [];
    const dismissPopup = () => { popupRef.current?.remove(); popupRef.current = null; };
    map.on("click", dismissPopup);
    map.on("dragstart", dismissPopup);
    map.on("zoomstart", dismissPopup);
    const shade = STATUS_OPTIONS.find(option => option.id === effectiveStatus)?.color || "#8881FE";
    visible.forEach(group => {
      const count = group[effectiveStatus];
      const el = document.createElement("button");
      el.type = "button";
      el.className = "mtd-map-pin";
      el.style.setProperty("--pin-color", shade);
      el.style.width = `${Math.min(44, 24 + Math.round(Math.sqrt(count) * 2))}px`;
      el.style.height = el.style.width;
      el.textContent = numberLabel(count);
      el.setAttribute("aria-label", `${group.label}: ${count} ${effectiveStatus}`);
      const popup = new mapboxgl.Popup({
        closeButton: true, closeOnClick: true, closeOnMove: true,
        offset: 22, focusAfterOpen: false, className: "mtd-map-tooltip",
      }).setLngLat([group.longitude!, group.latitude!]).setDOMContent(makePopupContent(group));
      el.addEventListener("click", event => {
        event.stopPropagation();
        const open = popup.isOpen();
        dismissPopup();
        if (!open) { popup.addTo(map); popupRef.current = popup; }
      });
      el.title = `${group.label} · ${count} ${effectiveStatus}`;
      const marker = new mapboxgl.Marker({ element: el, anchor: "center" })
        .setLngLat([group.longitude!, group.latitude!]).addTo(map);
      markers.push(marker);
      popups.push(popup);
    });
    return () => {
      dismissPopup();
      map.off("click", dismissPopup);
      map.off("dragstart", dismissPopup);
      map.off("zoomstart", dismissPopup);
      markers.forEach(marker => marker.remove());
      popups.forEach(popup => popup.remove());
    };
  }, [mapReady, visible, effectiveStatus]);

  const focusLocations = () => {
    const map = mapRef.current;
    const mapboxgl = mapboxRef.current;
    if (!map || !mapboxgl || !visible.length) return;
    if (visible.length === 1) {
      map.flyTo({ center: [visible[0].longitude!, visible[0].latitude!], zoom: 6.1, duration: 800 });
      return;
    }
    const bounds = new mapboxgl.LngLatBounds();
    visible.forEach(group => bounds.extend([group.longitude!, group.latitude!]));
    map.fitBounds(bounds, { padding: 75, maxZoom: 6.1, duration: 800 });
  };

  return (
    <section className="mtd-card mtd-map-card" aria-label="Outreach locations">
      <div className="mtd-map-header">
        <div>
          <p className="mtd-eyebrow">Geography</p>
          <h2>Where you're reaching people</h2>
          <p>See where people contacted during this market test are located.</p>
        </div>
        <div className="mtd-map-total"><MapPin size={15} strokeWidth={1.8} />{numberLabel(mapped)} of {numberLabel(inChannel.length)} located</div>
      </div>
      <div className="mtd-map-toolbar">
        <div className="mtd-map-status-tabs" role="group" aria-label="Show people by outreach stage">
          {availableStages.map(option => (
            <button type="button" key={option.id} aria-pressed={effectiveStatus === option.id}
              className={effectiveStatus === option.id ? "is-on" : ""} onClick={() => setStatus(option.id)}>
              <i style={{ background: option.color }} /> {option.label}
            </button>
          ))}
        </div>
        {hasLinkedIn && hasReddit ? (
          <div className="mtd-map-channel-tabs" role="group" aria-label="Map channel">
            {(["all", "linkedin", "reddit"] as const).map(option => (
              <button type="button" key={option} aria-pressed={channel === option}
                className={channel === option ? "is-on" : ""} onClick={() => setChannel(option)}>
                {option === "all" ? "All channels" : option === "linkedin" ? "LinkedIn" : "Reddit"}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <div className="mtd-map-frame">
        <div className="mtd-map-canvas" ref={container} />
        {!mapReady && !mapError ? <div className="mtd-map-overlay">Loading world map…</div> : null}
        {mapError ? <div className="mtd-map-overlay" role="alert">{mapError}</div> : null}
        {mapReady && !loading && !locating && !visible.length ? (
          <div className="mtd-map-empty">{inChannel.length
            ? "No locations are available for this selection yet."
            : "No confirmed outreach for this market yet."}</div>
        ) : null}
        {mapReady && locating ? <div className="mtd-map-locating">Locating saved cities and countries…</div> : null}
        {mapReady && visible.length > 0 ? (
          <button type="button" className="mtd-map-focus" onClick={focusLocations}>
            <LocateFixed size={15} /> Show all locations
          </button>
        ) : null}
      </div>
      <p className="mtd-map-note">
        Countries and available U.S. state boundaries are colored where people have been contacted. City circles show approximate areas, not exact city limits or individual addresses.
        {unlocated > 0 ? ` ${numberLabel(unlocated)} ${unlocated === 1 ? "person has" : "people have"} no saved location.` : ""}
        {toGeocode.length > MAX_PLACE_LOOKUPS ? ` Showing at most ${MAX_PLACE_LOOKUPS} distinct looked-up locations at once.` : ""}
        {loading ? " Updating data…" : ""}
        Scroll normally to move down the page. Hold Ctrl or Command while scrolling to zoom the map, or use the + / − buttons. Drag to explore; click a pin for details.
      </p>
      <style>{`
        .mtd-map-card{display:flex;flex-direction:column;gap:16px}
        .mtd-map-header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap}
        .mtd-map-header h2{font-size:21px;line-height:1.25;letter-spacing:-.4px;font-weight:600;margin:0 0 6px}
        .mtd-map-header p:not(.mtd-eyebrow){margin:0;color:#777;font-size:14px}
        .mtd-map-total{display:inline-flex;align-items:center;gap:8px;background:#f2f2f2;padding:9px 13px;border-radius:999px;color:#555;font-size:13px;white-space:nowrap}
        .mtd-map-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
        .mtd-map-status-tabs,.mtd-map-channel-tabs{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
        .mtd-map-status-tabs button,.mtd-map-channel-tabs button{background:#f2f2f2;border:0;color:#666;border-radius:999px;padding:9px 13px;font:inherit;font-size:12px;font-weight:500;cursor:pointer;display:inline-flex;align-items:center;gap:7px}
        .mtd-map-status-tabs button i{display:inline-block;width:8px;height:8px;border-radius:50%;flex:none}
        .mtd-map-status-tabs button.is-on,.mtd-map-channel-tabs button.is-on{background:#e1d8fd;color:#483e98}
        .mtd-map-frame{position:relative;width:100%;height:525px;overflow:hidden;background:#dbdbdb;border-radius:18px}
        .mtd-map-canvas{width:100%;height:100%}
        /* Match Attio's low-noise map controls. Keep credit clearly readable. */
        .mtd-map-frame .mapboxgl-ctrl-attrib{background:rgba(240,240,240,.85);color:#575757}
        .mtd-map-frame .mapboxgl-ctrl-attrib a{color:#575757}
        .mtd-map-frame .mapboxgl-ctrl-top-right{top:14px;right:14px}
        .mtd-map-frame .mapboxgl-ctrl-group{border-radius:12px;overflow:hidden;box-shadow:none!important;border:0;background:#fff}
        /* Mapbox repositions marker DOM elements with its own inline transform.
           Never animate or override that transform: it makes pins drift / lag. */
        .mtd-map-frame .mapboxgl-marker{transition:none!important}
        .mtd-map-pin{border:2px solid white;border-radius:50%;background:var(--pin-color);color:#fff;font:600 11px/1 Geist,Arial,sans-serif;display:grid;place-items:center;cursor:pointer;box-shadow:none;min-width:25px;min-height:25px;white-space:nowrap}
        .mtd-map-pin:hover{filter:brightness(1.08);outline:3px solid rgba(136,129,254,.15)}
        .mtd-map-popup-content{font:13px/1.5 Geist,Arial,sans-serif;min-width:180px;padding:2px 4px}
        .mtd-map-popup-content strong{font-size:14px;display:block;margin:0 0 8px}
        .mtd-map-popup-content div{display:flex;justify-content:space-between;gap:20px;padding:3px 0;color:#666}
        .mtd-map-popup-content b{font-weight:600;color:#171717}
        /* Compact, animated, click-to-dismiss details — no oversized white card. */
                .mtd-map-frame .mtd-map-tooltip .mapboxgl-popup-content{background:#22212a;color:#fff;border-radius:14px;box-shadow:none;padding:12px 15px;animation:mtd-popup-in .18s cubic-bezier(.2,.8,.2,1) both}
        .mtd-map-frame .mtd-map-tooltip .mapboxgl-popup-close-button{color:#f2f2f2;font-size:19px;right:5px;top:4px;padding:2px 6px;border-radius:8px}
        .mtd-map-frame .mtd-map-tooltip .mapboxgl-popup-close-button:hover{background:rgba(255,255,255,.12)}
        .mtd-map-frame .mtd-map-tooltip.mapboxgl-popup-anchor-bottom .mapboxgl-popup-tip{border-top-color:#22212a}
        .mtd-map-frame .mtd-map-tooltip.mapboxgl-popup-anchor-top .mapboxgl-popup-tip{border-bottom-color:#22212a}
        .mtd-map-frame .mtd-map-tooltip.mapboxgl-popup-anchor-left .mapboxgl-popup-tip{border-right-color:#22212a}
        .mtd-map-frame .mtd-map-tooltip.mapboxgl-popup-anchor-right .mapboxgl-popup-tip{border-left-color:#22212a}
        .mtd-map-frame .mtd-map-tooltip .mtd-map-popup-content div{color:#c9c8d1}
        .mtd-map-frame .mtd-map-tooltip .mtd-map-popup-content b{color:#fff}
        .mtd-map-frame .mtd-map-tooltip .mtd-map-popup-content strong{color:#fff;padding-right:15px}
        @keyframes mtd-popup-in{from{opacity:0;transform:translateY(6px) scale(.97)}to{opacity:1;transform:translateY(0) scale(1)}}
        @media(prefers-reduced-motion:reduce){.mtd-map-frame .mtd-map-tooltip .mapboxgl-popup-content{animation:none}}
        .mtd-map-overlay,.mtd-map-empty{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;pointer-events:none;background:rgba(250,250,250,.78);color:#888;font-size:14px;padding:25px}
        .mtd-map-locating{position:absolute;left:14px;bottom:28px;border-radius:999px;background:#fff;padding:9px 12px;color:#666;font-size:12px;pointer-events:none}
        .mtd-map-focus{position:absolute;left:14px;top:14px;display:flex;align-items:center;gap:7px;border:0;background:#fff;border-radius:999px;padding:9px 12px;font:500 12px Geist,Arial,sans-serif;color:#444;cursor:pointer}
        .mtd-map-note{font-size:12px;line-height:1.65;color:#999;margin:0}
        @media(max-width:640px){.mtd-map-frame{height:400px}.mtd-map-status-tabs button,.mtd-map-channel-tabs button{padding:8px 10px}}
      `}</style>
    </section>
  );
}
