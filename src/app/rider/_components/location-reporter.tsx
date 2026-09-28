"use client";

import { useEffect, useRef, useState } from "react";
import { reportLocationAction } from "../job-actions";

const SEND_EVERY_MS = 15_000;
const SEND_IF_MOVED_M = 40;

function metresBetween(a: GeolocationCoordinates, b: GeolocationCoordinates): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

type State = "starting" | "sharing" | "denied" | "unavailable";

/**
 * Shares the rider's location while they are online, so the business and the
 * customer can follow the delivery. Only while this page is open.
 */
export function LocationReporter() {
  const [state, setState] = useState<State>("starting");
  const last = useRef<{ at: number; coords: GeolocationCoordinates } | null>(null);

  useEffect(() => {
    if (!("geolocation" in navigator)) {
      const t = window.setTimeout(() => setState("unavailable"), 0);
      return () => window.clearTimeout(t);
    }
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        setState("sharing");
        const prev = last.current;
        const due = !prev || pos.timestamp - prev.at >= SEND_EVERY_MS || metresBetween(prev.coords, pos.coords) >= SEND_IF_MOVED_M;
        if (!due) return;
        last.current = { at: pos.timestamp, coords: pos.coords };
        void reportLocationAction({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracyM: pos.coords.accuracy,
          headingDeg: pos.coords.heading,
          speedKmh: pos.coords.speed === null ? null : pos.coords.speed * 3.6,
          recordedAt: pos.timestamp,
        });
      },
      (err) => setState(err.code === err.PERMISSION_DENIED ? "denied" : "unavailable"),
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, []);

  const text: Record<State, string> = {
    starting: "Finding your location...",
    sharing: "Sharing your location while you're online.",
    denied: "Location is blocked. Allow location for this site in your phone's browser settings, so customers can follow their delivery.",
    unavailable: "We can't get your location right now. Check that location (GPS) is on.",
  };
  const ok = state === "sharing";
  return (
    <p className={`flex items-start gap-2 text-sm ${ok ? "text-fg-muted" : "text-warning"}`} role="status">
      <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${ok ? "bg-success" : "bg-warning"}`} aria-hidden />
      {text[state]}
    </p>
  );
}
