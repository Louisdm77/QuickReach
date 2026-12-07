import "server-only";

const TOMTOM_ROUTING_URL = "https://api.tomtom.com/routing/1/calculateRoute";
const TIMEOUT_MS = 6_000;

type TomTomRouteResponse = {
  routes?: Array<{
    summary?: {
      lengthInMeters?: number;
    };
  }>;
};

export type RoutePoint = {
  latitude: number;
  longitude: number;
};

/**
 * Returns TomTom's road-route distance for a motorcycle, in metres.
 * Returns null when routing is not configured; provider failures are thrown
 * so the caller can log the failure and apply the explicit estimate fallback.
 */
export async function getTomTomRoadDistanceM(
  origin: RoutePoint,
  destination: RoutePoint,
): Promise<number | null> {
  const key = process.env.TOMTOM_API_KEY;
  if (!key) return null;

  for (const point of [origin, destination]) {
    if (
      !Number.isFinite(point.latitude)
      || !Number.isFinite(point.longitude)
      || point.latitude < -90
      || point.latitude > 90
      || point.longitude < -180
      || point.longitude > 180
    ) {
      throw new Error("TomTom routing received invalid coordinates");
    }
  }

  const locations = `${origin.latitude},${origin.longitude}:${destination.latitude},${destination.longitude}`;
  const url = new URL(`${TOMTOM_ROUTING_URL}/${locations}/json`);
  url.searchParams.set("key", key);
  url.searchParams.set("routeType", "fastest");
  url.searchParams.set("traffic", "true");
  url.searchParams.set("travelMode", "motorcycle");

  const response = await fetch(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`TomTom Routing responded ${response.status}`);

  const body = (await response.json()) as TomTomRouteResponse;
  const distanceM = body.routes?.[0]?.summary?.lengthInMeters;
  if (typeof distanceM !== "number" || !Number.isFinite(distanceM) || distanceM <= 0) {
    throw new Error("TomTom Routing returned no valid route distance");
  }
  return Math.round(distanceM);
}
