"use server";

import { getSession } from "@/modules/identity/server";
import type { PlaceResult } from "@/platform/maps";
import { searchPlaces } from "@/platform/maps/server";

/**
 * Address search for the map pin picker. Signed-in people only (keeps the
 * search service from being used by anyone on the internet). The search area
 * is only a preference, so it is clamped rather than trusted.
 */
export async function searchPlacesAction(query: string, near: { latitude: number; longitude: number; radiusKm: number }): Promise<PlaceResult[]> {
  if (!(await getSession())) return [];
  if (typeof query !== "string") return [];
  const lat = Number(near?.latitude);
  const lng = Number(near?.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return [];
  const radiusKm = Math.min(Math.max(Number(near?.radiusKm) || 25, 5), 80);
  return searchPlaces(query, { latitude: lat, longitude: lng, radiusKm });
}
