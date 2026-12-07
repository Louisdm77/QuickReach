import { searchFoursquarePlaces } from "@/platform/maps/foursquare";

export const dynamic = "force-dynamic";

const ALLOWED_QUERIES = new Set([
  "UI Gate",
  "IITA Gate",
  "Alegongo Estate",
  "Kolapo Ishola Estate",
  "Shokem",
  "Sunrise Supermarket",
  "Apete",
  "Aiyetoro",
]);

/** Temporary preview-only diagnostic endpoint. Never expose provider results in production. */
export async function GET(request: Request) {
  if (!process.env.VERCEL_ENV || process.env.VERCEL_ENV === "production") {
    return Response.json({ error: "Preview diagnostics only" }, { status: 404 });
  }

  const query = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  if (!ALLOWED_QUERIES.has(query)) {
    return Response.json({ error: "Query is not in the preview benchmark set", allowedQueries: [...ALLOWED_QUERIES] }, { status: 400 });
  }
  if (!process.env.FOURSQUARE_API_KEY) {
    return Response.json({ error: "FOURSQUARE_API_KEY is not configured for this preview" }, { status: 503 });
  }

  try {
    const results = await searchFoursquarePlaces(query);
    return Response.json({ provider: "Foursquare Places", query, count: results.length, results });
  } catch {
    return Response.json({ error: "Foursquare Places request failed" }, { status: 502 });
  }
}
