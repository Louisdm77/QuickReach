/**
 * Map tiles for the pilot: OpenStreetMap's public tile server (free, no key,
 * attribution required, light use only). Before public launch, switch `url`
 * and `origin` to a commercial tile provider; nothing else changes.
 */
export const MAP_TILES = {
  url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  origin: "https://tile.openstreetmap.org",
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
  maxZoom: 19,
} as const;

export type LatLng = { latitude: number; longitude: number };
export type Circle = LatLng & { radiusKm: number };

/** One address/landmark search suggestion. */
export type PlaceResult = { label: string; detail: string; latitude: number; longitude: number };

/** Great-circle distance in km (for instant feedback only; the server decides with PostGIS). */
export function distanceKm(a: LatLng, b: LatLng): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}
