import { afterEach, describe, expect, it, vi } from "vitest";
import { searchPlaces } from "./search";

const IBADAN = { latitude: 7.3775, longitude: 3.947, radiusKm: 25 };

describe("searchPlaces in HERE-only mode", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("uses HERE exclusively and returns matching results", async () => {
    vi.stubEnv("HERE_API_KEY", "here-test-key");
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "google-must-not-be-used");
    vi.stubEnv("TOMTOM_API_KEY", "tomtom-must-not-be-used");
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      expect(url.hostname).toBe("discover.search.hereapi.com");
      expect(url.searchParams.get("apiKey")).toBe("here-test-key");
      return new Response(JSON.stringify({ items: [
        { title: "Bodija Market", address: { label: "Bodija, Ibadan, Nigeria" }, position: { lat: 7.4353, lng: 3.9153 } },
        { title: "Unrelated Lagos Market", address: { label: "Lagos, Nigeria" }, position: { lat: 6.5244, lng: 3.3792 } },
      ] }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const results = await searchPlaces("Bodija Market", IBADAN);
    expect(results.map((result) => result.label)).toEqual(["Bodija Market"]);
    expect(fetchMock).toHaveBeenCalled();
    expect(fetchMock.mock.calls.every(([input]) => new URL(String(input)).hostname === "discover.search.hereapi.com")).toBe(true);
  });

  it("uses HERE for query expansion and does not call other providers", async () => {
    vi.stubEnv("HERE_API_KEY", "here-test-key");
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "google-must-not-be-used");
    vi.stubEnv("TOMTOM_API_KEY", "tomtom-must-not-be-used");
    const fetchMock = vi.fn(async (_input: string | URL) => new Response(JSON.stringify({ items: [
      { title: "IITA Gate", address: { label: "Ajibode, Ibadan" }, position: { lat: 7.45, lng: 3.89 } },
    ] })));
    vi.stubGlobal("fetch", fetchMock);

    const results = await searchPlaces("International Institute of Tropical Agriculture", IBADAN);
    expect(results[0]?.label).toBe("IITA Gate");
    const urls = fetchMock.mock.calls.map(([input]) => new URL(String(input)));
    expect(urls.every((url) => url.hostname === "discover.search.hereapi.com")).toBe(true);
    expect(urls.map((url) => url.searchParams.get("q"))).toContain("IITA Gate");
  });

  it("returns no results when HERE key is absent and does not call fallback providers", async () => {
    vi.stubEnv("HERE_API_KEY", "");
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "google-must-not-be-used");
    vi.stubEnv("TOMTOM_API_KEY", "tomtom-must-not-be-used");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    expect(await searchPlaces("Bodija Market", IBADAN)).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ignores very short searches", async () => {
    vi.stubEnv("HERE_API_KEY", "here-test-key");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await searchPlaces("ab", IBADAN)).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
