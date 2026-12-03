"use server";

import { getSession } from "@/modules/identity/server";
import type { PlaceResult } from "@/platform/maps";
import { consumeRateLimit } from "@/platform/rate-limit/limiter";
import { searchPlaces } from "@/platform/maps/server";

/**
 * Address search for the map pin picker. Signed-in people only (keeps the
 * search service from being used by anyone on the internet). The search area
 * is only a preference, so it is clamped rather than trusted.
 */
export async function searchPlacesAction(query: string, near: { latitude: number; longitude: number; radiusKm: number }): Promise<PlaceResult[]> {
  const session = await getSession();
  if (!session) return [];
  if (typeof query !== "string") return [];
  const lat = Number(near?.latitude);
  const lng = Number(near?.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return [];

  try {
    const rate = await consumeRateLimit("maps.place_search", session.userId, 30, 60);
    if (!rate.allowed) return [];
  } catch {
    // Fail closed for the external search provider if the limiter is unavailable.
    return [];
  }

  const radiusKm = Math.min(Math.max(Number(near?.radiusKm) || 25, 5), 80);
  return searchPlaces(query, { latitude: lat, longitude: lng, radiusKm });
}
