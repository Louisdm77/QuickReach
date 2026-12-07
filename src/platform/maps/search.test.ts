import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockSql } = vi.hoisted(() => ({
  mockSql: Object.assign(vi.fn(), { array: vi.fn((value: unknown[]) => value) }),
}));

vi.mock("@/platform/db", () => ({ db: () => mockSql }));

import { searchPlaces } from "./search";

const IBADAN = { latitude: 7.3775, longitude: 3.947, radiusKm: 25 };

describe("searchPlaces with registered branches, HERE discovery, and TomTom fallback", () => {
  beforeEach(() => {
    mockSql.mockReset();
    mockSql.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("returns a registered branch match even when HERE is not configured", async () => {
    mockSql.mockResolvedValue([{
      organizationName: "Sunrise Supermarket",
      branchName: "Akala",
      line1: "Akala Express",
      area: "Akala",
      city: "Ibadan",
      latitude: 7.37,
      longitude: 3.91,
    }]);
    vi.stubEnv("HERE_API_KEY", "");

    const results = await searchPlaces("Sunrise Akala", IBADAN);

    expect(results).toEqual([{
      label: "Sunrise Supermarket — Akala",
      detail: "Akala Express, Akala, Ibadan",
      latitude: 7.37,
      longitude: 3.91,
    }]);
    expect(mockSql.array).toHaveBeenCalledWith(["sunrise", "akala"]);
  });

  it("uses HERE for external discovery and returns matching results", async () => {
    vi.stubEnv("HERE_API_KEY", "here-test-key");
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "google-must-not-be-used");
    vi.stubEnv("TOMTOM_API_KEY", "");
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

  it("expands familiar Ibadan abbreviations so a verbal landmark name can match its formal POI name", async () => {
    vi.stubEnv("HERE_API_KEY", "here-test-key");
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      return new Response(JSON.stringify({ items: url.searchParams.get("q") === "University of Ibadan Main Gate"
        ? [{ title: "University of Ibadan Main Gate", address: { label: "University of Ibadan, Ibadan" }, position: { lat: 7.445, lng: 3.895 } }]
        : [] }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const results = await searchPlaces("UI Gate", IBADAN);

    expect(results[0]?.label).toBe("University of Ibadan Main Gate");
    expect(fetchMock.mock.calls.map(([input]) => new URL(String(input)).searchParams.get("q"))).toContain("University of Ibadan Main Gate");
  });

  it("uses the selected delivery area as HERE's search centre and boundary", async () => {
    vi.stubEnv("HERE_API_KEY", "here-test-key");
    const near = { latitude: 7.42, longitude: 3.91, radiusKm: 12 };
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      expect(url.searchParams.get("at")).toBe("7.42,3.91");
      return new Response(JSON.stringify({ items: [
        { title: "Nearby place", position: { lat: 7.421, lng: 3.911 } },
        { title: "Far place", position: { lat: 7.6, lng: 3.9 } },
      ] }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const results = await searchPlaces("Nearby place", near);

    expect(results.map((result) => result.label)).toContain("Nearby place");
    expect(results.map((result) => result.label)).not.toContain("Far place");
  });

  it("searches TomTom as well as HERE even when HERE has a strong match", async () => {
    vi.stubEnv("HERE_API_KEY", "here-test-key");
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "google-must-not-be-used");
    vi.stubEnv("TOMTOM_API_KEY", "tomtom-must-not-be-used");
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.hostname === "discover.search.hereapi.com") {
        return new Response(JSON.stringify({ items: [
          { title: "IITA Gate", address: { label: "Ajibode, Ibadan" }, position: { lat: 7.45, lng: 3.89 } },
        ] }));
      }
      expect(url.hostname).toBe("api.tomtom.com");
      return new Response(JSON.stringify({ results: [] }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const results = await searchPlaces("International Institute of Tropical Agriculture", IBADAN);
    expect(results[0]?.label).toBe("IITA Gate");
    const urls = fetchMock.mock.calls.map(([input]) => new URL(String(input)));
    expect(urls.some((url) => url.hostname === "discover.search.hereapi.com")).toBe(true);
    expect(urls.some((url) => url.hostname === "api.tomtom.com")).toBe(true);
    expect(urls.map((url) => url.searchParams.get("q"))).toContain("IITA Gate");
  });


  it("uses TomTom when HERE returns no sufficiently relevant place", async () => {
    vi.stubEnv("HERE_API_KEY", "here-test-key");
    vi.stubEnv("TOMTOM_API_KEY", "tomtom-test-key");
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.hostname === "discover.search.hereapi.com") return new Response(JSON.stringify({ items: [] }));
      expect(url.hostname).toBe("api.tomtom.com");
      expect(url.searchParams.get("key")).toBe("tomtom-test-key");
      expect(url.searchParams.get("countrySet")).toBe("NG");
      expect(url.searchParams.get("lat")).toBe(String(IBADAN.latitude));
      expect(url.searchParams.get("lon")).toBe(String(IBADAN.longitude));
      expect(url.searchParams.get("radius")).toBe("25000");
      return new Response(JSON.stringify({ results: [
        { type: "POI", poi: { name: "Shokem" }, address: { freeformAddress: "Agbowo, Ibadan, Oyo" }, position: { lat: 7.43, lon: 3.91 } },
      ] }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const results = await searchPlaces("Shokem", IBADAN);

    expect(results[0]?.label).toBe("Shokem");
    expect(fetchMock.mock.calls.some(([input]) => new URL(String(input)).hostname === "api.tomtom.com")).toBe(true);
  });

  it("uses TomTom when HERE is not configured", async () => {
    vi.stubEnv("HERE_API_KEY", "");
    vi.stubEnv("TOMTOM_API_KEY", "tomtom-test-key");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ results: [
      { type: "POI", poi: { name: "Big Dollar" }, address: { freeformAddress: "Moniya, Ibadan" }, position: { lat: 7.52, lon: 3.91 } },
    ] })));
    vi.stubGlobal("fetch", fetchMock);

    const results = await searchPlaces("Big Dollar", IBADAN);

    expect(results[0]?.label).toBe("Big Dollar");
    expect(fetchMock).toHaveBeenCalled();
  });

  it("returns no results when neither external provider is configured and no registered branch matches", async () => {
    vi.stubEnv("HERE_API_KEY", "");
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "google-must-not-be-used");
    vi.stubEnv("TOMTOM_API_KEY", "");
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
