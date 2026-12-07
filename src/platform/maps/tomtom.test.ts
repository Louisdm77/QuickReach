import { afterEach, describe, expect, it, vi } from "vitest";
import { searchTomTomPlaces } from "./tomtom";

const IBADAN = { latitude: 7.3775, longitude: 3.947, radiusKm: 25 };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("searchTomTomPlaces", () => {
  it("returns no results without a configured API key", async () => {
    vi.stubEnv("TOMTOM_API_KEY", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    expect(await searchTomTomPlaces("Shokem", IBADAN)).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("requests Nigeria results around the selected delivery area and normalizes POIs", async () => {
    vi.stubEnv("TOMTOM_API_KEY", "tomtom-test-key");
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      expect(url.hostname).toBe("api.tomtom.com");
      expect(url.pathname).toBe("/search/2/search/Shokem.json");
      expect(url.searchParams.get("countrySet")).toBe("NG");
      expect(url.searchParams.get("lat")).toBe(String(IBADAN.latitude));
      expect(url.searchParams.get("lon")).toBe(String(IBADAN.longitude));
      expect(url.searchParams.get("radius")).toBe("25000");
      expect(url.searchParams.get("maxFuzzyLevel")).toBe("3");
      expect(url.searchParams.get("key")).toBe("tomtom-test-key");
      return new Response(JSON.stringify({ results: [
        { type: "POI", poi: { name: "Shokem" }, address: { freeformAddress: "Agbowo, Ibadan" }, position: { lat: 7.43, lon: 3.91 } },
        { type: "POI", poi: { name: "Far away" }, address: { freeformAddress: "Lagos" }, position: { lat: 6.5244, lon: 3.3792 } },
        { type: "Street", address: { freeformAddress: "Nearby Street, Ibadan" }, position: { lat: 7.38, lon: 3.95 } },
      ] }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const results = await searchTomTomPlaces("Shokem", IBADAN);

    expect(results).toEqual([
      { label: "Shokem", detail: "Agbowo, Ibadan", latitude: 7.43, longitude: 3.91 },
      { label: "Nearby Street, Ibadan", detail: "Nearby Street, Ibadan", latitude: 7.38, longitude: 3.95 },
    ]);
  });

  it("throws on provider errors so the caller can log and fall back gracefully", async () => {
    vi.stubEnv("TOMTOM_API_KEY", "tomtom-test-key");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("unauthorized", { status: 401 })));

    await expect(searchTomTomPlaces("Shokem", IBADAN)).rejects.toThrow("TomTom Search responded 401");
  });
});
