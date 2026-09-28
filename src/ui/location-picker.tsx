"use client";

import { useState } from "react";
import { type Circle, distanceKm, type LatLng } from "@/platform/maps";
import { Button } from "./button";
import { type MapMarker, MapView } from "./map/map-view";

/** Used only when the page knows no city: a zoomed-out world view. */
const WORLD: LatLng = { latitude: 0, longitude: 0 };

type Point = { latitude: number; longitude: number; accuracyM: number | null };

/** Accepts "7.4103, 3.9051" or a Google Maps link containing "@7.4103,3.9051" or "?q=7.4103,3.9051". */
export function parseCoordinates(text: string): Point | null {
  const match = /(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/.exec(text);
  if (!match) return null;
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude, accuracyM: null };
}

/**
 * Captures a location for a branch or a customer's address: tap the map, use
 * the phone's GPS (only when standing at the place), or paste a location from
 * a maps app. The delivery area is drawn on the map and a pin outside it is
 * flagged at once; the server re-checks everything.
 */
export function LocationPicker({
  error,
  defaultValue,
  area,
  center,
  pickup,
  gpsHint = "Only if you are standing at the place right now.",
  intro = "Tap the map where the place is. Zoom in to be exact.",
}: {
  error?: string | undefined;
  defaultValue?: Point | null;
  /** The delivery area, drawn as a circle. */
  area?: Circle | null;
  /** Where the map starts when there is no pin yet. */
  center?: LatLng | null;
  /** The pickup branch, shown for reference when choosing a drop-off. */
  pickup?: (LatLng & { label: string }) | null;
  gpsHint?: string;
  intro?: string;
}) {
  const [point, setPoint] = useState<Point | null>(defaultValue ?? null);
  // Where the map looks. Tapping only moves the pin; GPS and pasting also move the view.
  const [view, setView] = useState<LatLng & { zoom: number }>(() => {
    const start = defaultValue ?? center ?? area ?? pickup;
    if (!start) return { ...WORLD, zoom: 2 };
    return { latitude: start.latitude, longitude: start.longitude, zoom: defaultValue ? 16 : area ? 11 : 13 };
  });
  const [status, setStatus] = useState<string | null>(null);
  const [pasted, setPasted] = useState("");

  function place(p: Point, moveView: boolean) {
    setPoint(p);
    if (moveView) setView({ latitude: p.latitude, longitude: p.longitude, zoom: 16 });
  }

  function locateWithGps() {
    if (!("geolocation" in navigator)) {
      setStatus("This device can't share its location. Tap the map instead.");
      return;
    }
    setStatus("Finding your location...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        place({ latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracyM: Math.round(pos.coords.accuracy) }, true);
        setStatus(null);
      },
      () => setStatus("We couldn't get your location. Allow location access, or tap the map instead."),
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    );
  }

  function handlePasted(value: string) {
    setPasted(value);
    const parsed = parseCoordinates(value);
    if (parsed) {
      place(parsed, true);
      setStatus(null);
    } else if (value.trim().length > 0) {
      setStatus("That doesn't look like a map location. Copy the coordinates, for example 7.4103, 3.9051.");
    }
  }

  const away = point && area ? distanceKm(area, point) : null;
  const outside = away !== null && area ? away > area.radiusKm : false;
  const markers: MapMarker[] = [
    ...(pickup ? [{ latitude: pickup.latitude, longitude: pickup.longitude, label: pickup.label, tone: "pickup" as const }] : []),
    ...(point ? [{ latitude: point.latitude, longitude: point.longitude, label: "Pin", tone: "pin" as const }] : []),
  ];
  const errorId = error ? "location-error" : undefined;
  return (
    <fieldset className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-border p-4" aria-describedby={errorId}>
      <legend className="px-1 text-sm font-medium">Exact location</legend>
      <p className="text-sm text-fg-muted">
        {intro}
        {area ? " The green circle is the area QuickReach delivers to." : ""}
      </p>
      <MapView
        center={view}
        zoom={view.zoom}
        circle={area ?? null}
        markers={markers}
        fitOnce={!defaultValue && Boolean(area || pickup)}
        onPick={(p) => {
          place({ ...p, accuracyM: null }, false);
          setStatus(null);
        }}
        label="Map. Tap to place the pin."
        className="h-72"
      />
      {point ? (
        <p className="text-sm" role="status">
          Pin set at {point.latitude.toFixed(5)}, {point.longitude.toFixed(5)}
          {point.accuracyM !== null ? ` (GPS, accurate to about ${point.accuracyM} m)` : ""}.
        </p>
      ) : (
        <p className="text-sm text-fg-muted">No pin yet.</p>
      )}
      {outside && away !== null && area && (
        <p className="text-sm text-danger" role="alert">
          This pin is outside the delivery area: it is {away < 100 ? away.toFixed(1) : Math.round(away)} km from the centre, and the area reaches {area.radiusKm} km. Move the pin to the right place.
        </p>
      )}
      <details className="text-sm">
        <summary className="cursor-pointer text-primary">Other ways to set the pin</summary>
        <div className="mt-3 flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Button type="button" variant="secondary" onClick={locateWithGps}>
              Use my current location
            </Button>
            <p className="text-fg-muted">{gpsHint}</p>
          </div>
          <label className="flex flex-col gap-1.5">
            <span>Paste a location from Google Maps or WhatsApp</span>
            <input
              value={pasted}
              onChange={(e) => handlePasted(e.target.value)}
              placeholder="7.4103, 3.9051"
              className="min-h-11 rounded-[var(--radius-md)] border border-border bg-bg px-3 py-2 text-base"
            />
          </label>
        </div>
      </details>
      {status && (
        <p className="text-sm text-fg-muted" role="status">
          {status}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-sm text-danger">
          {error}
        </p>
      )}
      <input type="hidden" name="latitude" value={point?.latitude ?? ""} />
      <input type="hidden" name="longitude" value={point?.longitude ?? ""} />
      <input type="hidden" name="accuracyM" value={point?.accuracyM ?? ""} />
    </fieldset>
  );
}
