import "server-only";
import type { Circle, PlaceResult } from "./tiles";

const TOMTOM_SEARCH_URL = "https://api.tomtom.com/search/2/search";
const TIMEOUT_MS = 7000;

type TomTomItem = {
  type?: string;
  poi?: { name?: string };
  address?: {
    freeformAddress?: string;
    municipality?: string;
    countrySubdivision?: string;
  };
  position?: { lat?: number; lon?: number };
};

type TomTomResponse = { results?: TomTomItem[] };

function distanceKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = radians(b.latitude - a.latitude);
  const dLng = radians(b.longitude - a.longitude);
  const lat1 = radians(a.latitude);
  const lat2 = radians(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/** TomTom Fuzzy Search fallback for external POIs and landmarks in the selected delivery area. */
export async function searchTomTomPlaces(query: string, near: Circle): Promise<PlaceResult[]> {
  const q = query.trim().slice(0, 120);
  const key = process.env.TOMTOM_API_KEY;
  if (q.length < 3 || !key) return [];

  const params = new URLSearchParams({
    key,
    countrySet: "NG",
    lat: String(near.latitude),
    lon: String(near.longitude),
    radius: String(Math.round(near.radiusKm * 1000)),
    maxFuzzyLevel: "3",
    limit: "20",
    language: "en-GB",
  });
  const response = await fetch(`${TOMTOM_SEARCH_URL}/${encodeURIComponent(q)}.json?${params.toString()}`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`TomTom Search responded ${response.status}`);

  const body = (await response.json()) as TomTomResponse;
  return (body.results ?? [])
    .flatMap((item) => {
      const latitude = item.position?.lat;
      const longitude = item.position?.lon;
      if (typeof latitude !== "number" || typeof longitude !== "number") return [];
      const detail = item.address?.freeformAddress?.trim()
        || [item.address?.municipality, item.address?.countrySubdivision].filter(Boolean).join(", ");
      const label = item.poi?.name?.trim() || detail;
      if (!label) return [];
      const result = { label, detail, latitude, longitude };
      return distanceKm(result, near) <= near.radiusKm ? [result] : [];
    })
    .slice(0, 10);
}
