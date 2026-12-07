import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAIMAPS_URL = "https://maps-staging-api.maiaddy.com/sdk/v1/search";
const IBADAN = { latitude: 7.3775, longitude: 3.947 };
const RADIUS_KM = 45;

// Fixed Ibadan benchmark queries only. These are test inputs, not production aliases.
const TEST_QUERIES = [
  "Bodija Market",
  "Dugbe",
  "Cocoa House",
  "Mapo Hall",
  "Agodi Gardens",
  "University of Ibadan Second Gate",
  "University College Hospital Ibadan",
  "Ring Road Ibadan",
  "Challenge Ibadan",
  "Apata Ibadan",
  "Ologuneru Ibadan",
  "Akobo Ibadan",
  "Moniya Ibadan",
  "Iwo Road Ibadan",
  "Ojoo Ibadan",
  "Sango Ibadan",
  "Mokola Ibadan",
  "Adamasingba Stadium",
  "Palms Mall Ibadan",
  "Foodco Bodija",
  "Shoprite Ring Road Ibadan",
  "Jericho Mall Ibadan",
  "Lead City University",
  "The Polytechnic Ibadan",
  "Oyo State Secretariat Ibadan",
  "Adeoyo State Hospital",
  "Lekan Salami Stadium",
  "Bower's Tower Ibadan",
  "Aleshinloye Market",
  "Gbagi Market Ibadan",
  "Oja Oba Ibadan",
  "Oluyole Estate Ibadan",
  "Akala Express Ibadan",
  "General Gas Ibadan",
  "UI Zoological Garden",
  "IITA Ibadan",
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

function distanceKm(latitude: number, longitude: number): number {
  const radians = (value: number) => (value * Math.PI) / 180;
  const dLat = radians(latitude - IBADAN.latitude);
  const dLon = radians(longitude - IBADAN.longitude);
  const lat1 = radians(IBADAN.latitude);
  const lat2 = radians(latitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function GET(request: Request) {
  const apiKey = process.env.MAIMAPS_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "MAIMAPS_API_KEY is not configured in this deployment." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const url = new URL(request.url);
  const batch = Math.max(0, Math.min(2, Number(url.searchParams.get("batch") ?? "0") || 0));
  const batchQueries = TEST_QUERIES.slice(batch * 12, batch * 12 + 12);
  const results = [];
  // Keep concurrency low to respect the staging API rate limit.
  for (let index = 0; index < batchQueries.length; index += 2) {
    const pair = batchQueries.slice(index, index + 2);
    const pairResults = await Promise.all(pair.map(async (query) => {
      const params = new URLSearchParams({
        q: query,
        latitude: String(IBADAN.latitude),
        longitude: String(IBADAN.longitude),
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
            query,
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
              distanceKm(place.latitude, place.longitude) <= RADIUS_KM,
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
              distanceKm(place.latitude!, place.longitude!).toFixed(2),
            ),
            providerDistanceKm: place.distance_km ?? null,
            loccode: place.loccode ?? null,
            maiaddyId: place.maiaddy_id ?? null,
            osmId: place.osm_id ?? null,
            osmType: place.osm_type ?? null,
            rating: place.rating ?? null,
          }));

        return {
          query,
          httpStatus: response.status,
          apiStatus: body.status,
          providerTotal: body.data?.total ?? null,
          count: places.length,
          results: places,
        };
      } catch {
        return {
          query,
          httpStatus: 0,
          error: "Maimaps request timed out or could not be reached",
          results: [],
        };
      }
    }));
    results.push(...pairResults);
  }

  return NextResponse.json(
    {
      provider: "Maimaps Search API (staging)",
      mode: "isolated_ibadan_benchmark",
      batch,
      totalBatches: 3,
      center: IBADAN,
      radiusKm: RADIUS_KM,
      resultLimitPerQuery: 10,
      totalQueries: results.length,
      results,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
