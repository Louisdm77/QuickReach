import { NextResponse } from "next/server";
import { searchPlaces } from "@/platform/maps/server";

export const dynamic = "force-dynamic";

const QUERIES = ["Sunrise Supermarket", "Shokem Supermarket", "Big Dollar", "Oluyole Estate"] as const;
const IBADAN = { latitude: 7.3775, longitude: 3.947, radiusKm: 45 };

export async function GET() {
  const results = await Promise.all(QUERIES.map(async (query) => ({
    query,
    matches: (await searchPlaces(query, IBADAN)).map(({ label, detail, latitude, longitude }) => ({
      label, detail, latitude, longitude,
    })),
  })));
  return NextResponse.json({ results });
}
