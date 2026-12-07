import "server-only";
import type { Circle, PlaceResult } from "./tiles";

const HERE_DISCOVER_URL = "https://discover.search.hereapi.com/v1/discover";
const TIMEOUT_MS = 7000;
const IBADAN_CENTER = { latitude: 7.3775, longitude: 3.947 };
const IBADAN_RADIUS_KM = 45;

type HereItem = {
  title?: string;
  address?: { label?: string };
  position?: { lat?: number; lng?: number };
};

type HereResponse = { items?: HereItem[] };

function distanceKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = radians(b.latitude - a.latitude);
  const dLng = radians(b.longitude - a.longitude);
  const lat1 = radians(a.latitude);
  const lat2 = radians(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/** Direct HERE Discover query for provider benchmarking; deliberately does not call other providers. */
export async function searchHerePlaces(query: string, near: Circle = { ...IBADAN_CENTER, radiusKm: 30 }): Promise<PlaceResult[]> {
  const q = query.trim().slice(0, 120);
  const key = process.env.HERE_API_KEY;
  if (q.length < 3 || !key) return [];

  const params = new URLSearchParams({
    q,
    at: `${near.latitude},${near.longitude}`,
    in: "countryCode:NGA",
    limit: "20",
    lang: "en",
    apiKey: key,
  });
  const response = await fetch(`${HERE_DISCOVER_URL}?${params.toString()}`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`HERE Discover responded ${response.status}`);

  const body = (await response.json()) as HereResponse;
  return (body.items ?? [])
    .flatMap((item) => {
      const latitude = item.position?.lat;
      const longitude = item.position?.lng;
      if (typeof latitude !== "number" || typeof longitude !== "number") return [];
      const result: PlaceResult = {
        label: item.title?.trim() || item.address?.label?.trim() || q,
        detail: item.address?.label?.trim() || "",
        latitude,
        longitude,
      };
      return distanceKm(result, IBADAN_CENTER) <= IBADAN_RADIUS_KM ? [result] : [];
    })
    .slice(0, 10);
}
