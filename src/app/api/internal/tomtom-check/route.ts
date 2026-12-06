import { NextResponse } from "next/server";

export const runtime = "nodejs";

const queries = ["Sunrise Supermarket", "Shokem Supermarket", "Big Dollar", "Oluyole Estate"];

export async function GET() {
  const apiKey = process.env.TOMTOM_API_KEY;
  if (!apiKey) return NextResponse.json({ configured: false, results: [] });

  const results = await Promise.all(queries.map(async (query) => {
    try {
      const response = await fetch("https://api.tomtom.com/maps/orbis/places/discover", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "TomTom-Api-Key": apiKey,
          "TomTom-Api-Version": "3",
          "Attributes": "results(title,position,address)",
        },
        body: JSON.stringify({
          query,
          maxResults: 20,
          origin: { type: "Point", coordinates: [3.947, 7.3775] },
          filters: { countryCodesIso2: ["NG"] },
          geometry: { type: "Circle", center: [3.947, 7.3775], radius: 45000 },
          preferences: { geometry: { type: "Point", coordinates: [3.947, 7.3775] } },
        }),
        cache: "no-store",
      });
      const body = await response.json().catch(() => ({}));
      const items = Array.isArray(body.results) ? body.results : [];
      return {
        query,
        status: response.status,
        error: typeof body.error === "string" ? body.error : undefined,
        results: items.slice(0, 12).map((item: any) => ({
          name: item.title,
          address: item.address?.freeformAddress ?? item.address?.municipality ?? "",
          coordinates: item.position?.coordinates,
        })),
      };
    } catch {
      return { query, status: 0, error: "Request failed", results: [] };
    }
  }));

  return NextResponse.json({ configured: true, results });
}
