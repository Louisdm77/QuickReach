import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const queries = ["Sunrise Supermarket", "Shokem Supermarket", "Big Dollar", "Oluyole Estate"];
const center = { latitude: 7.3775, longitude: 3.947 };

export async function GET() {
  const key = process.env.TOMTOM_API_KEY;
  if (!key) {
    return NextResponse.json({ configured: false, results: [] }, { status: 503 });
  }

  const results = await Promise.all(queries.map(async (query) => {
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
          origin: { type: "point", coordinates: [center.longitude, center.latitude] },
          filters: {
            countryCodesIso2: ["NG"],
            geometry: {
              type: "circle",
              center: { type: "point", coordinates: [center.longitude, center.latitude] },
              radiusInMeters: 45000,
            },
          },
          preferences: { geometry: { type: "point", coordinates: [center.longitude, center.latitude] } },
        }),
        signal: AbortSignal.timeout(8000),
        cache: "no-store",
      });
      const body = await response.json().catch(() => ({})) as {
        results?: Array<{ title?: string; position?: { coordinates?: number[] }; address?: { freeformAddress?: string } }>;
      };
      return {
        query,
        status: response.status,
        results: (body.results ?? []).map((item) => ({
          title: item.title ?? "",
          address: item.address?.freeformAddress ?? "",
          coordinates: item.position?.coordinates ?? null,
        })),
      };
    } catch (error) {
      return { query, status: 0, error: error instanceof Error ? error.message : "Request failed", results: [] };
    }
  }));

  return NextResponse.json({ configured: true, results }, { headers: { "cache-control": "no-store" } });
}
