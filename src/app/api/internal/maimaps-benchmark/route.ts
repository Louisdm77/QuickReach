import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAIMAPS_URL = "https://maps-staging-api.maiaddy.com/sdk/v1/search";
const RADIUS_KM = 45;

// Fixed benchmark cases across major Nigerian cities. These are test inputs only;
// they are not production aliases or hardcoded search locations.
const TEST_CASES = [
  { query: "Ikeja City Mall", city: "Lagos", latitude: 6.6018, longitude: 3.3515 },
  { query: "Computer Village", city: "Lagos", latitude: 6.6018, longitude: 3.3515 },
  { query: "Lekki Phase 1", city: "Lagos", latitude: 6.4474, longitude: 3.4723 },
  { query: "Shoprite", city: "Lagos", latitude: 6.5244, longitude: 3.3792 },
  { query: "Garki Market", city: "Abuja", latitude: 9.0579, longitude: 7.4951 },
  { query: "University of Abuja Main Gate", city: "Abuja", latitude: 8.9924, longitude: 7.3865 },
  { query: "Jabi Lake Mall", city: "Abuja", latitude: 9.0765, longitude: 7.3986 },
  { query: "Wuse Market", city: "Abuja", latitude: 9.0765, longitude: 7.3986 },
  { query: "Mile 1 Market", city: "Port Harcourt", latitude: 4.8156, longitude: 7.0498 },
  { query: "University of Port Harcourt Main Gate", city: "Port Harcourt", latitude: 4.8943, longitude: 6.9236 },
  { query: "Aba Main Park", city: "Aba", latitude: 5.1066, longitude: 7.3667 },
  { query: "Ariaria International Market", city: "Aba", latitude: 5.1066, longitude: 7.3667 },
  { query: "Ogbete Main Market", city: "Enugu", latitude: 6.4413, longitude: 7.4988 },
  { query: "University of Nigeria Nsukka", city: "Nsukka", latitude: 6.8567, longitude: 7.3958 },
  { query: "Kano City Centre", city: "Kano", latitude: 12.0022, longitude: 8.5919 },
  { query: "Sabon Gari Market", city: "Kano", latitude: 12.0022, longitude: 8.5919 },
  { query: "Bodija Market", city: "Ibadan", latitude: 7.3775, longitude: 3.947 },
  { query: "Dugbe", city: "Ibadan", latitude: 7.3775, longitude: 3.947 },
] as const;

type MaimapsResult = {
  id?: string;
  name?: string;
  result_type?: string;
  score?: number;
  latitude?: number;
  longitude?: number;
  address?: string;
  loccode?: string;
  maiaddy_id?: string;
  entity_type?: string;
  category?: string;
  rating?: number;
  distance_km?: number;
  osm_id?: string;
  osm_type?: string;
};

function distanceKm(
  latitude: number,
  longitude: number,
  center: { latitude: number; longitude: number },
): number {
  const radians = (value: number) => (value * Math.PI) / 180;
  const dLat = radians(latitude - center.latitude);
  const dLon = radians(longitude - center.longitude);
  const lat1 = radians(center.latitude);
  const lat2 = radians(latitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function GET() {
  const apiKey = process.env.MAIMAPS_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "MAIMAPS_API_KEY is not configured in this deployment." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const results = await Promise.all(
    TEST_CASES.map(async (testCase) => {
      const center = {
        latitude: testCase.latitude,
        longitude: testCase.longitude,
      };
      const params = new URLSearchParams({
        q: testCase.query,
        latitude: String(center.latitude),
        longitude: String(center.longitude),
        limit: "10",
      });

      try {
        const response = await fetch(`${MAIMAPS_URL}?${params.toString()}`, {
          headers: {
            accept: "application/json",
            "X-Api-Key": apiKey,
          },
          signal: AbortSignal.timeout(12_000),
          cache: "no-store",
        });
        const body = (await response.json().catch(() => null)) as
          | {
              status?: boolean;
              message?: string;
              code?: string;
              data?: { total?: number; results?: MaimapsResult[] };
            }
          | null;

        if (!response.ok || body?.status !== true) {
          return {
            query: testCase.query,
            city: testCase.city,
            httpStatus: response.status,
            apiStatus: body?.status ?? false,
            error: body?.code ?? body?.message ?? "Maimaps request failed",
            results: [],
          };
        }

        const places = (body.data?.results ?? [])
          .filter(
            (place) =>
              typeof place.latitude === "number" &&
              typeof place.longitude === "number" &&
              distanceKm(place.latitude, place.longitude, center) <= RADIUS_KM,
          )
          .map((place) => ({
            id: place.id ?? null,
            name: place.name ?? "",
            address: place.address ?? "",
            resultType: place.result_type ?? "",
            entityType: place.entity_type ?? "",
            category: place.category ?? "",
            score: place.score ?? null,
            latitude: place.latitude,
            longitude: place.longitude,
            distanceKm: Number(
              distanceKm(place.latitude!, place.longitude!, center).toFixed(2),
            ),
            providerDistanceKm: place.distance_km ?? null,
            loccode: place.loccode ?? null,
            maiaddyId: place.maiaddy_id ?? null,
            osmId: place.osm_id ?? null,
            osmType: place.osm_type ?? null,
            rating: place.rating ?? null,
          }));

        return {
          query: testCase.query,
          city: testCase.city,
          httpStatus: response.status,
          apiStatus: body.status,
          providerTotal: body.data?.total ?? null,
          count: places.length,
          results: places,
        };
      } catch {
        return {
          query: testCase.query,
          city: testCase.city,
          httpStatus: 0,
          error: "Maimaps request timed out or could not be reached",
          results: [],
        };
      }
    }),
  );

  return NextResponse.json(
    {
      provider: "Maimaps Search API (staging)",
      mode: "isolated_multi_city_benchmark",
      cities: [...new Set(TEST_CASES.map((testCase) => testCase.city))],
      radiusKm: RADIUS_KM,
      resultLimitPerQuery: 10,
      totalQueries: results.length,
      results,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
