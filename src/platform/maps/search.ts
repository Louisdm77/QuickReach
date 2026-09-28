import "server-only";
import { logger } from "../logging";
import type { Circle, PlaceResult } from "./tiles";

/**
 * Address and landmark search for placing map pins. Runs on the server only.
 *
 * With GOOGLE_MAPS_SERVER_KEY set it uses Google Places (best coverage for
 * Nigerian addresses). Without it, it uses Photon, a free search over
 * OpenStreetMap data (good for landmarks, markets, main streets and areas).
 * Either way results are only suggestions: the person still confirms the pin.
 */

const TIMEOUT_MS = 4000;

async function searchGoogle(key: string, query: string, near: Circle): Promise<PlaceResult[]> {
  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": key,
      "x-goog-fieldmask": "places.displayName,places.formattedAddress,places.location",
    },
    body: JSON.stringify({
      textQuery: query,
      maxResultCount: 6,
      locationBias: { circle: { center: { latitude: near.latitude, longitude: near.longitude }, radius: Math.min(50_000, near.radiusKm * 1000) } },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    next: { revalidate: 86_400 },
  });
  if (!res.ok) throw new Error(`google places responded ${res.status}`);
  const body = (await res.json()) as { places?: { displayName?: { text?: string }; formattedAddress?: string; location?: { latitude: number; longitude: number } }[] };
  return (body.places ?? [])
    .filter((p) => p.location)
    .map((p) => ({ label: p.displayName?.text ?? p.formattedAddress ?? query, detail: p.formattedAddress ?? "", latitude: p.location!.latitude, longitude: p.location!.longitude }));
}

type PhotonFeature = {
  geometry: { coordinates: [number, number] };
  properties: { name?: string; street?: string; housenumber?: string; district?: string; locality?: string; city?: string; county?: string; state?: string };
};

async function searchPhoton(query: string, near: Circle): Promise<PlaceResult[]> {
  // Roughly a box around the delivery area (1 degree ~ 111 km).
  const d = (near.radiusKm * 1.5) / 111;
  const bbox = [near.longitude - d, near.latitude - d, near.longitude + d, near.latitude + d].map((n) => n.toFixed(4)).join(",");
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=6&lang=en&lat=${near.latitude}&lon=${near.longitude}&bbox=${bbox}`;
  const res = await fetch(url, { headers: { "user-agent": "QuickReach (delivery app; address search)" }, signal: AbortSignal.timeout(TIMEOUT_MS), next: { revalidate: 86_400 } });
  if (!res.ok) throw new Error(`photon responded ${res.status}`);
  const body = (await res.json()) as { features?: PhotonFeature[] };
  return (body.features ?? []).map((f) => {
    const p = f.properties;
    const street = [p.housenumber, p.street].filter(Boolean).join(" ");
    const label = p.name ?? (street || p.district || p.locality || query);
    const detail = [p.name ? street : null, p.district ?? p.locality, p.city ?? p.county, p.state].filter((x): x is string => Boolean(x) && x !== label).join(", ");
    return { label, detail, latitude: f.geometry.coordinates[1], longitude: f.geometry.coordinates[0] };
  });
}

export async function searchPlaces(query: string, near: Circle): Promise<PlaceResult[]> {
  const q = query.trim().slice(0, 120);
  if (q.length < 3) return [];
  const key = process.env.GOOGLE_MAPS_SERVER_KEY;
  try {
    return key ? await searchGoogle(key, q, near) : await searchPhoton(q, near);
  } catch (error) {
    logger.warn({ module: "maps", operation: "place_search", provider: key ? "google" : "photon", err: error }, "place search failed");
    return [];
  }
}
