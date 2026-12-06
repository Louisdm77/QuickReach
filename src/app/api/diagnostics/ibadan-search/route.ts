import { NextResponse } from "next/server";
import { searchPlaces } from "@/platform/maps/server";

export const dynamic = "force-dynamic";

const QUERIES = ["Sunrise Supermarket", "Shokem Supermarket", "Big Dollar", "Oluyole Estate"] as const;
const IBADAN = { latitude: 7.3775, longitude: 3.947, radiusKm: 45 };

async function testTomTom(query: string) {
  const key = process.env.TOMTOM_API_KEY;
  if (!key) return { configured: false, status: null, error: "TOMTOM_API_KEY is not configured for this preview", results: [] };
  try {
    const response = await fetch("https://api.tomtom.com/maps/orbis/places/discover", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "TomTom-Api-Key": key,
        "TomTom-Api-Version": "3",
        "Attributes": "results(title,position,address)",
      },
      body: JSON.stringify({
        query,
        maxResults: 20,
        origin: { type: "point", coordinates: [3.947, 7.3775] },
        filters: {
          countryCodesIso2: ["NG"],
          geometry: {
            type: "circle",
            center: { type: "point", coordinates: [3.947, 7.3775] },
            radiusInMeters: 45000,
          },
        },
        preferences: { geometry: { type: "point", coordinates: [3.947, 7.3775] } },
      }),
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    const body = await response.json() as {
      results?: Array<{ title?: string; position?: { coordinates?: number[] }; address?: { freeformAddress?: string } }>;
      error?: unknown;
      message?: string;
    };
    return {
      configured: true,
      status: response.status,
      error: response.ok ? null : body,
      results: (body.results ?? []).map((place) => ({
        name: place.title,
        address: place.address?.freeformAddress,
        coordinates: place.position?.coordinates,
      })),
    };
  } catch (error) {
    return { configured: true, status: null, error: error instanceof Error ? error.message : "TomTom request failed", results: [] };
  }
}

export async function GET() {
  const results = await Promise.all(QUERIES.map(async (query) => ({
    query,
    tomtom: await testTomTom(query),
    combined: (await searchPlaces(query, IBADAN)).map(({ label, detail, latitude, longitude }) => ({
      label, detail, latitude, longitude,
    })),
  })));
  return NextResponse.json({ results });
}
