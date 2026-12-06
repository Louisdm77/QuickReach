import { NextResponse } from "next/server";
import { searchPlaces } from "@/platform/maps/server";

// Temporary preview-only diagnostic for the Ibadan landmark search investigation.
// Keep the query list fixed; this endpoint must be removed before merging.
export const dynamic = "force-dynamic";

const TEST_QUERIES = ["Sunrise Supermarket", "Shokem Supermarket", "Big Dollar"];
const IBADAN_CENTER = { latitude: 7.3775, longitude: 3.947, radiusKm: 45 };

export async function GET() {
  const results = await Promise.all(
    TEST_QUERIES.map(async (query) => ({
      query,
      results: await searchPlaces(query, IBADAN_CENTER),
    })),
  );

  return NextResponse.json({ providerMode: "Photon only when GOOGLE_MAPS_SERVER_KEY is empty", results });
}
