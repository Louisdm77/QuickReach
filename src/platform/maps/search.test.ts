import { afterEach, describe, expect, it, vi } from "vitest";
import { searchPlaces } from "./search";

const IBADAN = { latitude: 7.3775, longitude: 3.947, radiusKm: 25 };

describe("searchPlaces", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("uses free OpenStreetMap search near the delivery area when there is no Google key", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "");
    const fetchMock = vi.fn(async (_url: string) =>
      new Response(
        JSON.stringify({
          features: [
            { geometry: { coordinates: [3.9153, 7.4353] }, properties: { name: "Bodija Market", district: "Bodija", city: "Ibadan", state: "Oyo" } },
            { geometry: { coordinates: [3.9, 7.39] }, properties: { street: "Ring Road", housenumber: "12", city: "Ibadan" } },
          ],
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const results = await searchPlaces("bodija market", IBADAN);
    expect(results).toEqual([
      { label: "Bodija Market", detail: "Bodija, Ibadan, Oyo", latitude: 7.4353, longitude: 3.9153 },
      { label: "12 Ring Road", detail: "Ibadan", latitude: 7.39, longitude: 3.9 },
    ]);
    const url = String(fetchMock.mock.calls[0]?.[0]);
    expect(url).toContain("photon.komoot.io");
    expect(url).toContain("lat=7.3775");
    expect(url).toContain("bbox=");
  });

  it("uses Google Places when a key is set", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "test-key");
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ places: [{ displayName: { text: "UCH" }, formattedAddress: "Queen Elizabeth Rd, Ibadan", location: { latitude: 7.40, longitude: 3.90 } }] })),
    );
    vi.stubGlobal("fetch", fetchMock);
    expect(await searchPlaces("uch ibadan", IBADAN)).toEqual([{ label: "UCH", detail: "Queen Elizabeth Rd, Ibadan", latitude: 7.4, longitude: 3.9 }]);
  });

  it("ignores very short searches and survives the service being down", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "");
    const fetchMock = vi.fn(async () => {
      throw new Error("offline");
    });
    vi.stubGlobal("fetch", fetchMock);
    expect(await searchPlaces("ab", IBADAN)).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await searchPlaces("bodija", IBADAN)).toEqual([]);
  });
});
