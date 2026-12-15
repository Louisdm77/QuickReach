"use client";

import { useEffect, useRef, useState } from "react";
import { type Circle, distanceKm, type LatLng, type PlaceResult } from "@/platform/maps";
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
 * Captures a location for a branch or a customer's address: move the map under
 * the centre pin (or tap a spot), search, use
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
  intro = "Move the map until the red pin is exactly on the place, or tap the place. Zoom in to be exact.",
  search,
  onLocationChange,
  fieldPrefix = "",
  legend = "Exact location",
  gpsFirst = false,
  gpsActionLabel = "Use my current location",
}: {
  /** Show "Use my current location" as a big button above the map (for someone setting where they are now). */
  gpsFirst?: boolean;
  gpsActionLabel?: string;
  legend?: string;
  /** Names the hidden fields `${prefix}Latitude` etc., so one form can hold two pickers. */
  fieldPrefix?: string;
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
  /** Address search (a server action). Without it only tapping, GPS and pasting are offered. */
  search?: (query: string, near: Circle) => Promise<PlaceResult[]>;
  /** Keeps checkout quote validity synchronized with the actual map pin. */
  onLocationChange?: (point: Point) => void;
}) {
  const [point, setPoint] = useState<Point | null>(defaultValue ?? null);
  // Where the map looks. Tapping only moves the pin; GPS and pasting also move the view.
  const [view, setView] = useState<LatLng & { zoom: number }>(() => {
    const start = defaultValue ?? center ?? area ?? pickup;
    if (!start) return { ...WORLD, zoom: 2 };
    return { latitude: start.latitude, longitude: start.longitude, zoom: defaultValue ? 16 : area ? 11 : 13 };
  });
  const [status, setStatus] = useState<string | null>(null);
  const [gpsConfirmed, setGpsConfirmed] = useState(false);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [pasted, setPasted] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PlaceResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const latest = useRef(0);
  /** Set when a result is chosen, so filling the box with its name doesn't search again. */
  const justChose = useRef(false);

  // Search as the person types, after a short pause; only the newest answer is shown.
  useEffect(() => {
    if (!search) return;
    const q = query.trim();
    if (justChose.current) {
      justChose.current = false;
      return;
    }
    if (q.length < 3) return;
    const id = ++latest.current;
    const near: Circle = area ?? { ...(center ?? pickup ?? { latitude: view.latitude, longitude: view.longitude }), radiusKm: 30 };
    const timer = window.setTimeout(() => {
      setSearching(true);
      search(q, near)
        .then((r) => {
          if (id === latest.current) setResults(r);
        })
        .catch(() => {
          if (id === latest.current) setResults([]);
        })
        .finally(() => {
          if (id === latest.current) setSearching(false);
        });
    }, 400);
    return () => window.clearTimeout(timer);
    // Only the typed text starts a search; the area and view are read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, search]);

  function choose(r: PlaceResult) {
    place({ latitude: r.latitude, longitude: r.longitude, accuracyM: null }, true);
    latest.current++; // ignore any search still on its way
    justChose.current = true;
    setQuery(r.label);
    setResults(null);
    setStatus("Pin moved there. Check it's exactly right, and move the map to adjust.");
  }

  function place(p: Point, moveView: boolean, confirmGps = false) {
    setPoint(p);
    onLocationChange?.(p);
    setGpsConfirmed(confirmGps);
    if (moveView) setView({ latitude: p.latitude, longitude: p.longitude, zoom: 16 });
  }

  function locateWithGps() {
    if (!("geolocation" in navigator)) {
      setGpsLoading(false);
      setStatus("This device can't share its location. Move the map to the place instead.");
      return;
    }
    setGpsLoading(true);
    setStatus("Getting your current location. Please allow the location request if your browser asks.");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        place({ latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracyM: Math.round(pos.coords.accuracy) }, true, true);
        setGpsLoading(false);
        setStatus("Location confirmed. Your delivery pin is set to your current location. If you move the pin, confirm again.");
      },
      () => {
        setGpsLoading(false);
        setStatus("We couldn't get your location. Allow location access, or move the map to the place instead.");
      },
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
  ];
  const field = (name: string) => (fieldPrefix ? `${fieldPrefix}${name[0]!.toUpperCase()}${name.slice(1)}` : name);
  const errorId = error ? `${fieldPrefix || "location"}-error` : undefined;
  const searchId = `${fieldPrefix || "place"}-search`;
  const resultsId = `${fieldPrefix || "place"}-results`;
  return (
    <fieldset id={fieldPrefix ? `field-${fieldPrefix}location` : "field-location"} className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-border p-4" aria-describedby={errorId}>
      <legend className="px-1 text-sm font-medium">{legend}</legend>
      <p className="text-sm text-fg-muted">
        {intro}
        {area ? " The green circle is the area Deliverr delivers to." : ""}
      </p>
      {gpsFirst && (
        <Button type="button" variant="accent" onClick={locateWithGps} disabled={gpsLoading}>
          <svg viewBox="0 0 24 24" className="h-5 w-5 fill-none stroke-current" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <circle cx="12" cy="12" r="3" />
            <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
            <circle cx="12" cy="12" r="8" />
          </svg>
          {gpsConfirmed ? "✓ Location confirmed" : gpsLoading ? "Getting your location..." : gpsActionLabel}
        </Button>
      )}
      {status && (
        <p className="text-sm text-fg-muted" role="status">
          {status}
        </p>
      )}
      {search && (
        <div className="relative z-20 flex flex-col gap-1.5">
          <label htmlFor={searchId} className="text-sm font-medium">
            Search an address or landmark
          </label>
          <input
            id={searchId}
            type="search"
            value={query}
            onChange={(e) => {
              const nextQuery = e.target.value;
              // Invalidate any in-flight request immediately, before React's
              // effect/debounce runs, so old results can never appear under new text.
              latest.current++;
              setQuery(nextQuery);
              setResults(null);
              setSearching(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.preventDefault(); // don't submit the whole form
            }}
            placeholder="For example: Bodija Market, or 12 Ring Road"
            autoComplete="off"
            className="min-h-12 rounded-[var(--radius-md)] border border-border bg-bg px-3 py-2 text-base"
            aria-controls={resultsId}
          />
          {(searching || results) && (
            <div id={resultsId} className="rounded-[var(--radius-md)] border border-border bg-bg shadow-sm" role="listbox" aria-label="Search results">
              {searching && !results && <p className="p-3 text-sm text-fg-muted">Searching...</p>}
              {results?.length === 0 && (
                <p className="p-3 text-sm text-fg-muted">No matches. Try a nearby landmark or the area name, or move the map to the place.</p>
              )}
              {results?.map((r, i) => (
                <button
                  key={`${r.latitude},${r.longitude},${i}`}
                  type="button"
                  role="option"
                  aria-selected={false}
                  onClick={() => choose(r)}
                  className="flex w-full flex-col items-start border-b border-border px-3 py-2.5 text-left last:border-b-0 hover:bg-surface"
                >
                  <span className="font-medium">{r.label}</span>
                  {r.detail && <span className="text-sm text-fg-muted">{r.detail}</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <MapView
        center={view}
        zoom={view.zoom}
        circle={area ?? null}
        markers={markers}
        fitOnce={!defaultValue && Boolean(area || pickup)}
        centerPin={{
          set: point !== null,
          onMove: (p) => {
            // The map reports its centre after every move; ignore the echo of a move we made.
            if (point && Math.abs(point.latitude - p.latitude) < 1e-6 && Math.abs(point.longitude - p.longitude) < 1e-6) return;
            place({ ...p, accuracyM: null }, false);
            setStatus(null);
          },
        }}
        label="Map. Move the map or tap to place the pin."
        className="h-80"
      />
      {point ? (
        <p className="text-sm" role="status">
          <span className="font-semibold text-success">{gpsConfirmed ? "✓ Location confirmed" : "✓ Location set"}</span> ({point.latitude.toFixed(5)}, {point.longitude.toFixed(5)}
          {point.accuracyM !== null ? `, GPS, accurate to about ${point.accuracyM} m` : ""}). {gpsConfirmed ? "If you move the pin, you will need to confirm your location again." : "Move the map to adjust."}
        </p>
      ) : (
        <p className="text-sm font-medium text-danger">No location yet: move the map or tap the place.</p>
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
      {error && (
        <p id={errorId} className="text-sm text-danger">
          {error}
        </p>
      )}
      <input type="hidden" name={field("latitude")} value={point?.latitude ?? ""} />
      <input type="hidden" name={field("longitude")} value={point?.longitude ?? ""} />
      <input type="hidden" name={field("accuracyM")} value={point?.accuracyM ?? ""} />
    </fieldset>
  );
}
