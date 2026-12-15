import "server-only";
import type { Circle, PlaceResult } from "./tiles";

const FOURSQUARE_SEARCH_URL = "https://places-api.foursquare.com/places/search";
const API_VERSION = "2025-06-17";
const TIMEOUT_MS = 7000;
const IBADAN_CENTER = { latitude: 7.3775, longitude: 3.947 };
const IBADAN_RADIUS_KM = 45;

type FoursquarePlace = {
  name?: string;
  latitude?: number;
  longitude?: number;
  geocodes?: { main?: { latitude?: number; longitude?: number } };
  location?: {
    formatted_address?: string;
    address?: string;
    locality?: string;
    region?: string;
    country?: string;
  };
};

type FoursquareResponse = { results?: FoursquarePlace[] };

function distanceKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = radians(b.latitude - a.latitude);
  const dLng = radians(b.longitude - a.longitude);
  const lat1 = radians(a.latitude);
  const lat2 = radians(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/** Direct Foursquare Places API search for isolated provider benchmarking. */
export async function searchFoursquarePlaces(
  query: string,
  near: Circle = { ...IBADAN_CENTER, radiusKm: IBADAN_RADIUS_KM },
): Promise<PlaceResult[]> {
  const q = query.trim().slice(0, 120);
  const key = process.env.FOURSQUARE_API_KEY;
  if (q.length < 3 || !key) return [];

  const radiusMeters = Math.min(Math.max(Math.round(near.radiusKm * 1000), 5000), 100000);
  const params = new URLSearchParams({
    query: q,
    ll: `${near.latitude},${near.longitude}`,
    radius: String(radiusMeters),
    limit: "50",
    sort: "RELEVANCE",
    fields: "fsq_place_id,name,latitude,longitude,geocodes,location,distance",
  });
  const response = await fetch(`${FOURSQUARE_SEARCH_URL}?${params.toString()}`, {
    headers: {
      accept: "application/json",
      authorization: `Bearer ${key}`,
      "X-Places-Api-Version": API_VERSION,
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Foursquare Places responded ${response.status}`);

  const body = (await response.json()) as FoursquareResponse;
  return (body.results ?? []).flatMap((item) => {
    const latitude = item.latitude ?? item.geocodes?.main?.latitude;
    const longitude = item.longitude ?? item.geocodes?.main?.longitude;
    if (typeof latitude !== "number" || typeof longitude !== "number") return [];
    const location = item.location;
    const detail = location?.formatted_address
      || [location?.address, location?.locality, location?.region, location?.country].filter(Boolean).join(", ");
    const result: PlaceResult = {
      label: item.name?.trim() || q,
      detail: detail || "",
      latitude,
      longitude,
    };
    return distanceKm(result, IBADAN_CENTER) <= IBADAN_RADIUS_KM ? [result] : [];
  }).slice(0, 10);
}
