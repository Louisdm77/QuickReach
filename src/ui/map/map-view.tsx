"use client";

import "leaflet/dist/leaflet.css";
import type * as Leaflet from "leaflet";
import { useEffect, useRef, useState } from "react";
import { type Circle, type LatLng, MAP_TILES } from "@/platform/maps";

export type MapMarker = LatLng & { label: string; tone: "pickup" | "dropoff" | "pin" | "rider" };

const TONE_VAR: Record<MapMarker["tone"], [string, string]> = {
  pickup: ["--qr-primary", "#0f6b4a"],
  dropoff: ["--qr-danger", "#c0362c"],
  pin: ["--qr-danger", "#c0362c"],
  rider: ["--qr-accent", "#f2a007"],
};

function cssColor(variable: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(variable).trim() || fallback;
}

/**
 * A small interactive map (OpenStreetMap tiles via Leaflet). Shows an optional
 * delivery-area circle and markers; with `onPick`, tapping the map reports the
 * point. Leaflet only loads in the browser; the server renders an empty box.
 */
export function MapView({
  center,
  zoom = 12,
  circle,
  markers = [],
  onPick,
  fit = false,
  fitOnce = false,
  label,
  className = "h-64",
  centerPin,
  bare = false,
}: {
  /** No rounded corners or border (for an edge-to-edge map). */
  bare?: boolean;
  center: LatLng;
  zoom?: number;
  circle?: Circle | null;
  markers?: MapMarker[];
  onPick?: (point: LatLng) => void;
  /** Zoom to show every marker (and the circle) instead of `center`/`zoom`. */
  fit?: boolean;
  /** Like `fit`, but only when the map first draws (later taps don't move the view). */
  fitOnce?: boolean;
  label: string;
  className?: string;
  /**
   * A pin fixed in the middle of the map: the person moves the map under it
   * (or taps a spot to bring it there), and the map's centre is reported.
   * Easier on phones than tapping exactly. `set` is whether a pin is chosen yet.
   */
  centerPin?: { set: boolean; onMove: (point: LatLng) => void };
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const lib = useRef<typeof Leaflet | null>(null);
  const layer = useRef<Leaflet.LayerGroup | null>(null);
  const pick = useRef(onPick);
  const centered = useRef(centerPin);
  const fitted = useRef(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    pick.current = onPick;
    centered.current = centerPin;
  }, [onPick, centerPin]);

  useEffect(() => {
    let cancelled = false;
    void import("leaflet").then((mod) => {
      const L = (mod as unknown as { default?: typeof Leaflet }).default ?? (mod as unknown as typeof Leaflet);
      if (cancelled || !box.current || map.current) return;
      lib.current = L;
      const m = L.map(box.current, { center: [center.latitude, center.longitude], zoom, scrollWheelZoom: false, attributionControl: true });
      L.tileLayer(MAP_TILES.url, { attribution: MAP_TILES.attribution, maxZoom: MAP_TILES.maxZoom }).addTo(m);
      layer.current = L.layerGroup().addTo(m);
      // Centre-pin mode: only moves the person makes count until a pin is chosen
      // (so the map fitting itself at the start doesn't choose a spot for them).
      let userMove = false;
      m.on("dragstart", () => {
        userMove = true;
      });
      m.on("moveend", () => {
        const cp = centered.current;
        if (!cp || !(userMove || cp.set)) return;
        userMove = false;
        const c = m.getCenter();
        cp.onMove({ latitude: c.lat, longitude: c.lng });
      });
      m.on("click", (e: Leaflet.LeafletMouseEvent) => {
        if (centered.current) {
          userMove = true;
          m.panTo(e.latlng);
          return;
        }
        pick.current?.({ latitude: e.latlng.lat, longitude: e.latlng.lng });
      });
      map.current = m;
      setReady(true);
    });
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
    };
    // The map is created once; later prop changes are applied by the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const markerKey = JSON.stringify(markers);
  const circleKey = JSON.stringify(circle ?? null);
  useEffect(() => {
    const L = lib.current;
    const m = map.current;
    const group = layer.current;
    if (!ready || !L || !m || !group) return;
    group.clearLayers();
    const bounds: [number, number][] = [];
    if (circle) {
      const color = cssColor("--qr-primary", "#0f6b4a");
      const c = L.circle([circle.latitude, circle.longitude], { radius: circle.radiusKm * 1000, color, weight: 2, fillOpacity: 0.06, interactive: false });
      c.addTo(group);
      const b = c.getBounds();
      bounds.push([b.getSouth(), b.getWest()], [b.getNorth(), b.getEast()]);
    }
    for (const mk of markers) {
      const [variable, fallback] = TONE_VAR[mk.tone];
      L.circleMarker([mk.latitude, mk.longitude], { radius: mk.tone === "pin" || mk.tone === "rider" ? 10 : 8, color: "#ffffff", weight: 3, fillColor: cssColor(variable, fallback), fillOpacity: 1 })
        .bindTooltip(mk.label, { permanent: markers.length > 1 || (Boolean(centerPin) && mk.tone === "pickup"), direction: "top", offset: [0, -8] })
        .addTo(group);
      bounds.push([mk.latitude, mk.longitude]);
    }
    if (fit && bounds.length > 0) {
      const markerBounds = markers.map((mk) => [mk.latitude, mk.longitude] as [number, number]);
      m.fitBounds(markerBounds.length > 1 ? markerBounds : bounds, { padding: [32, 32], maxZoom: 16 });
    } else if (fitOnce && !fitted.current && bounds.length > 0) {
      m.fitBounds(bounds, { padding: [16, 16], maxZoom: 16 });
    }
    fitted.current = true;
    // Keys stand in for the arrays so the layers only redraw when the data changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, markerKey, circleKey, fit, fitOnce]);

  /** Re-centre when the caller moves the view later (for example after "use my location"). */
  const viewKey = `${center.latitude},${center.longitude},${zoom}`;
  const lastView = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || fit || !map.current) return;
    if (lastView.current !== null && lastView.current !== viewKey) map.current.setView([center.latitude, center.longitude], zoom);
    lastView.current = viewKey;
    // viewKey stands for center and zoom.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, fit, viewKey]);

  const mapBox = (
    <div
      ref={box}
      role="region"
      aria-label={label}
      className={`relative z-0 w-full overflow-hidden bg-surface ${bare ? "" : "rounded-[var(--radius-md)] border border-border"} ${className}`}
    />
  );
  if (!centerPin) return mapBox;
  return (
    <div className="relative">
      {mapBox}
      {/* The pin's point sits exactly on the map's centre. */}
      <div className="pointer-events-none absolute left-1/2 top-1/2 z-[1000] -translate-x-1/2 -translate-y-full" aria-hidden>
        <svg viewBox="0 0 32 44" className={`h-11 w-8 drop-shadow-md ${centerPin.set ? "" : "opacity-60"}`}>
          <path d="M16 43C16 43 2 26.5 2 16a14 14 0 0 1 28 0c0 10.5-14 27-14 27Z" className="fill-danger stroke-bg" strokeWidth="2.5" />
          <circle cx="16" cy="16" r="5.5" className="fill-bg" />
        </svg>
      </div>
      {!centerPin.set && (
        <p className="pointer-events-none absolute inset-x-3 bottom-8 z-[1000] rounded-[var(--radius-md)] bg-fg/85 px-3 py-2 text-center text-sm font-medium text-bg">
          Move the map until the pin is on the place, or tap the place
        </p>
      )}
    </div>
  );
}
