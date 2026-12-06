import { NextResponse } from "next/server";
import { searchPlaces } from "@/platform/maps/server";

export const dynamic = "force-dynamic";

const TEST_QUERIES = ["Sunrise Supermarket", "Shokem Supermarket", "Big Dollar"];
const IBADAN_CENTER = { latitude: 7.3775, longitude: 3.947, radiusKm: 45 };

async function photon(query: string) {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=20&lang=en&lat=7.3775&lon=3.947`;
  const response = await fetch(url, {
    headers: { "user-agent": "Deliverr (delivery app; address search)" },
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  const body = await response.json() as { features?: Array<{ properties?: Record<string, unknown>; geometry?: { coordinates?: number[] } }> };
  return {
    status: response.status,
    results: (body.features ?? []).map((feature) => ({
      name: feature.properties?.name,
      street: feature.properties?.street,
      city: feature.properties?.city,
      district: feature.properties?.district,
      state: feature.properties?.state,
      coordinates: feature.geometry?.coordinates,
    })),
  };
}

async function google(query: string) {
  const key = process.env.GOOGLE_MAPS_SERVER_KEY;
  if (!key) return { configured: false, results: [] };
  const response = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": key,
      "x-goog-fieldmask": "places.displayName,places.formattedAddress,places.location",
    },
    body: JSON.stringify({
      textQuery: query,
      maxResultCount: 20,
      locationBias: { circle: { center: { latitude: 7.3775, longitude: 3.947 }, radius: 50000 } },
    }),
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  const body = await response.json() as { places?: Array<{ displayName?: { text?: string }; formattedAddress?: string; location?: { latitude?: number; longitude?: number } }> };
  return {
    configured: true,
    status: response.status,
    results: (body.places ?? []).map((place) => ({
      name: place.displayName?.text,
      address: place.formattedAddress,
      coordinates: place.location,
    })),
  };
}

export async function GET() {
  const results = await Promise.all(TEST_QUERIES.map(async (query) => {
    const variants = /\\bibadan\\b/i.test(query) ? [query] : [query, `${query}, Ibadan, Nigeria`];
    const [photonResults, googleResults, combined] = await Promise.all([
      Promise.all(variants.map(async (term) => ({ term, ...(await photon(term)) }))),
      Promise.all(variants.map(async (term) => ({ term, ...(await google(term)) }))),
      searchPlaces(query, IBADAN_CENTER),
    ]);
    return { query, photon: photonResults, google: googleResults, combined };
  }));
  return NextResponse.json({ results });
}
