import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const GEOAPIFY_URL = "https://api.geoapify.com/v1/geocode/search";
const IBADAN = { latitude: 7.3775, longitude: 3.947 };
const RADIUS_METERS = 45_000;
const TEST_QUERIES = [
  "Shokem Supermarket",
  "Sunrise Supermarket",
  "UI Gate",
  "University of Ibadan Gate",
  "IITA Gate",
  "Alegongo Estate",
  "Kolapo Ishola Estate",
  "Apete",
  "Aiyetoro",
  "Big Dollar",
] as const;

type GeoapifyResult = {
  name?: string;
  formatted?: string;
  address_line1?: string;
  address_line2?: string;
  result_type?: string;
  category?: string;
  lat?: number;
  lon?: number;
  rank?: { confidence?: number; match_type?: string };
};

function distanceKm(lat: number, lon: number): number {
  const radians = (value: number) => (value * Math.PI) / 180;
  const dLat = radians(lat - IBADAN.latitude);
  const dLon = radians(lon - IBADAN.longitude);
  const lat1 = radians(IBADAN.latitude);
  const lat2 = radians(lat);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function GET() {
  const apiKey = process.env.GEOAPIFY_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "GEOAPIFY_API_KEY is not configured in this deployment." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const results = await Promise.all(
    TEST_QUERIES.map(async (query) => {
      const params = new URLSearchParams({
        text: query,
        format: "json",
        filter: `circle:${IBADAN.longitude},${IBADAN.latitude},${RADIUS_METERS}`,
        bias: `proximity:${IBADAN.longitude},${IBADAN.latitude}`,
        limit: "10",
        lang: "en",
        apiKey,
      });

      try {
        const response = await fetch(`${GEOAPIFY_URL}?${params.toString()}`, {
          headers: { accept: "application/json" },
          signal: AbortSignal.timeout(10_000),
          cache: "no-store",
        });
        if (!response.ok) {
          return { query, status: response.status, error: "Geoapify request failed", results: [] };
        }

        const body = (await response.json()) as { results?: GeoapifyResult[] };
        const places = (body.results ?? [])
          .filter(
            (place) =>
              typeof place.lat === "number" &&
              typeof place.lon === "number" &&
              distanceKm(place.lat, place.lon) <= RADIUS_METERS / 1000,
          )
          .map((place) => ({
            name: place.name ?? place.address_line1 ?? "",
            address: place.formatted ?? place.address_line2 ?? "",
            resultType: place.result_type ?? "",
            category: place.category ?? "",
            latitude: place.lat,
            longitude: place.lon,
            distanceKm: Number(distanceKm(place.lat!, place.lon!).toFixed(2)),
            confidence: place.rank?.confidence ?? null,
            matchType: place.rank?.match_type ?? null,
          }));

        return { query, status: response.status, count: places.length, results: places };
      } catch {
        return { query, status: 0, error: "Geoapify request timed out or could not be reached", results: [] };
      }
    }),
  );

  return NextResponse.json(
    {
      provider: "Geoapify Geocoding API",
      mode: "isolated_benchmark",
      center: IBADAN,
      radiusKm: RADIUS_METERS / 1000,
      resultLimitPerQuery: 10,
      totalQueries: results.length,
      results,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
