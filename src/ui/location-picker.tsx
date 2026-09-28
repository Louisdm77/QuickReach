"use client";

import { useState } from "react";
import { Button } from "./button";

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
 * Captures a location for a branch or address: from the phone's GPS (best when
 * standing at the place) or by pasting a location from a maps app. The server
 * re-checks that the point is inside the chosen city.
 */
export function LocationPicker({ error, defaultValue }: { error?: string | undefined; defaultValue?: Point | null }) {
  const [point, setPoint] = useState<Point | null>(defaultValue ?? null);
  const [status, setStatus] = useState<string | null>(null);
  const [pasted, setPasted] = useState("");

  function locateWithGps() {
    if (!("geolocation" in navigator)) {
      setStatus("This device can't share its location. Paste the location from a maps app instead.");
      return;
    }
    setStatus("Finding your location...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPoint({ latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracyM: Math.round(pos.coords.accuracy) });
        setStatus(null);
      },
      () => setStatus("We couldn't get your location. Allow location access, or paste the location from a maps app."),
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    );
  }

  function handlePasted(value: string) {
    setPasted(value);
    const parsed = parseCoordinates(value);
    if (parsed) {
      setPoint(parsed);
      setStatus(null);
    } else if (value.trim().length > 0) {
      setStatus("That doesn't look like a map location. Copy the coordinates, for example 7.4103, 3.9051.");
    }
  }

  const errorId = error ? "location-error" : undefined;
  return (
    <fieldset className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-border p-4" aria-describedby={errorId}>
      <legend className="px-1 text-sm font-medium">Exact location</legend>
      <p className="text-sm text-fg-muted">Riders use this pin to find you. Best done while standing at the place.</p>
      <Button type="button" variant="secondary" onClick={locateWithGps}>
        Use my current location
      </Button>
      <label className="flex flex-col gap-1.5 text-sm">
        <span>Or paste a location from Google Maps</span>
        <input
          value={pasted}
          onChange={(e) => handlePasted(e.target.value)}
          placeholder="7.4103, 3.9051"
          className="min-h-11 rounded-[var(--radius-md)] border border-border bg-bg px-3 py-2 text-base"
        />
      </label>
      {point && (
        <p className="text-sm" role="status">
          Location set: {point.latitude.toFixed(5)}, {point.longitude.toFixed(5)}
          {point.accuracyM !== null ? ` (accurate to about ${point.accuracyM} m)` : ""}.{" "}
          <a
            className="text-primary underline"
            href={`https://www.google.com/maps?q=${point.latitude},${point.longitude}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Check on map
          </a>
        </p>
      )}
      {status && <p className="text-sm text-fg-muted" role="status">{status}</p>}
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
