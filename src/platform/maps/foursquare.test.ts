import { afterEach, describe, expect, it, vi } from "vitest";
import { searchFoursquarePlaces } from "./foursquare";

const IBADAN = { latitude: 7.3775, longitude: 3.947, radiusKm: 45 };

describe("searchFoursquarePlaces", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("calls only the current Foursquare Places API and maps matching results", async () => {
    vi.stubEnv("FOURSQUARE_API_KEY", "fsq-test-key");
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      expect(url.hostname).toBe("places-api.foursquare.com");
      expect(url.pathname).toBe("/places/search");
      expect(url.searchParams.get("query")).toBe("IITA Gate");
      expect(url.searchParams.get("ll")).toBe("7.3775,3.947");
      expect(url.searchParams.get("radius")).toBe("45000");
      expect(url.searchParams.get("limit")).toBe("50");
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer fsq-test-key");
      expect(new Headers(init?.headers).get("X-Places-Api-Version")).toBe("2025-06-17");
      return new Response(JSON.stringify({ results: [
        { name: "IITA Main Gate", latitude: 7.45, longitude: 3.89, location: { formatted_address: "Ajibode, Ibadan, Nigeria" } },
        { name: "Unrelated Lagos Gate", latitude: 6.5244, longitude: 3.3792, location: { locality: "Lagos" } },
      ] }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const results = await searchFoursquarePlaces("IITA Gate", IBADAN);
    expect(results).toEqual([{
      label: "IITA Main Gate",
      detail: "Ajibode, Ibadan, Nigeria",
      latitude: 7.45,
      longitude: 3.89,
    }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("supports the main geocode coordinate shape", async () => {
    vi.stubEnv("FOURSQUARE_API_KEY", "fsq-test-key");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ results: [
      { name: "Bodija Market", geocodes: { main: { latitude: 7.4353, longitude: 3.9153 } } },
    ] }))));
    const results = await searchFoursquarePlaces("Bodija Market", IBADAN);
    expect(results[0]?.label).toBe("Bodija Market");
  });

  it("returns no results without a key and does not call the network", async () => {
    vi.stubEnv("FOURSQUARE_API_KEY", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await searchFoursquarePlaces("Bodija Market", IBADAN)).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ignores queries shorter than three characters", async () => {
    vi.stubEnv("FOURSQUARE_API_KEY", "fsq-test-key");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await searchFoursquarePlaces("ab", IBADAN)).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
