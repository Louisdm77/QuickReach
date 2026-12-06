import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const queries = ["Sunrise Supermarket", "Shokem Supermarket", "Big Dollar", "Oluyole Estate"];

export async function GET() {
  const key = process.env.TOMTOM_API_KEY;
  if (!key) return NextResponse.json({ configured: false, results: [] });
  const results = await Promise.all(queries.map(async (query) => {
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
        filters: { countryCodesIso2: ["NG"] },
        preferences: { geometry: { type: "point", coordinates: [3.947, 7.3775] } },
      }),
    });
    const payload = await response.json().catch(() => null);
    const error = payload?.detailedError;
    return {
      query,
      status: response.status,
      error: error ? { code: error.code, message: error.message, target: error.target, details: error.details } : undefined,
      results: (payload?.results ?? []).slice(0, 12).map((item: any) => ({
        title: item.title,
        address: item.address?.freeformAddress ?? item.subtitles?.join(", "),
        coordinates: item.position?.coordinates,
      })),
    };
  }));
  return NextResponse.json({ configured: true, results });
}
