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
    ]);
    const url = String(fetchMock.mock.calls.find(([input]) => String(input).includes("photon.komoot.io"))?.[0]);
    expect(url).toContain("photon.komoot.io");
    expect(url).toContain("lat=7.3775");
    expect(url).not.toContain("bbox=");
  });

  it("combines Google and OpenStreetMap results, keeping Google first and removing nearby duplicates", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "test-key");
    const fetchMock = vi.fn(async (input: string) => {
      if (input.includes("places.googleapis.com")) {
        return new Response(JSON.stringify({ places: [
          { displayName: { text: "Big Dollar" }, formattedAddress: "Sagbe Road, Ibadan", location: { latitude: 7.53, longitude: 3.91 } },
        ] }));
      }
      return new Response(JSON.stringify({ features: [
        { geometry: { coordinates: [3.9101, 7.5301] }, properties: { name: "Big Dollar", city: "Ibadan" } },
        { geometry: { coordinates: [3.92, 7.54] }, properties: { name: "Sagbe Community", city: "Ibadan" } },
      ] }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const results = await searchPlaces("Big Dollar Sagbe", IBADAN);
    expect(results).toHaveLength(2);
    expect(results[0]?.label).toBe("Big Dollar");
    expect(results[1]?.label).toBe("Sagbe Community");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("returns matching business branches and excludes unrelated nearby places", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "test-key");
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input.includes("places.googleapis.com")) {
        const body = JSON.parse(String(init?.body));
        if (body.textQuery === "Sunrise") {
          return new Response(JSON.stringify({ places: [
            { displayName: { text: "Sunrise Supermarket Akala" }, formattedAddress: "Akala, Ibadan", location: { latitude: 7.3515, longitude: 3.8404 } },
            { displayName: { text: "Sunrise Mall Bodija" }, formattedAddress: "Bodija, Ibadan", location: { latitude: 7.405, longitude: 3.91 } },
            { displayName: { text: "Akobo Shopping Centre" }, formattedAddress: "Akobo, Ibadan", location: { latitude: 7.42, longitude: 3.91 } },
            { displayName: { text: "Lagos-Ibadan Expressway" }, formattedAddress: "Apete, Ibadan", location: { latitude: 7.39, longitude: 3.9 } },
          ] }));
        }
        return new Response(JSON.stringify({ places: [
          { displayName: { text: "Sunrise Supermarket Akala" }, formattedAddress: "Akala, Ibadan", location: { latitude: 7.3515, longitude: 3.8404 } },
        ] }));
      }
      return new Response(JSON.stringify({ features: [] }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const results = await searchPlaces("Sunrise Supermarket", IBADAN);
    expect(results.map((result) => result.label)).toEqual([
      "Sunrise Mall Bodija",
      "Sunrise Supermarket Akala",
    ]);
    expect(results.some((result) => result.label === "Akobo Shopping Centre")).toBe(false);
    expect(results.some((result) => result.label === "Lagos-Ibadan Expressway")).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("returns multiple branches when a provider indexes them under the shorter brand name", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "test-key");
    vi.stubEnv("TOMTOM_API_KEY", "");
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input.includes("places.googleapis.com")) {
        const body = JSON.parse(String(init?.body));
        if (body.textQuery === "Northstar") {
          return new Response(JSON.stringify({ places: [
            { displayName: { text: "Northstar Market Downtown" }, formattedAddress: "Downtown, Ibadan", location: { latitude: 7.38, longitude: 3.94 } },
            { displayName: { text: "Northstar Market East" }, formattedAddress: "Akobo, Ibadan", location: { latitude: 7.43, longitude: 3.96 } },
            { displayName: { text: "Northstar Market West" }, formattedAddress: "Apete, Ibadan", location: { latitude: 7.39, longitude: 3.88 } },
          ] }));
        }
        return new Response(JSON.stringify({ places: [] }));
      }
      return new Response(JSON.stringify({ features: [] }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const results = await searchPlaces("Northstar Supermarket", IBADAN);
    expect(results.map((result) => result.label)).toEqual([
      "Northstar Market Downtown",
      "Northstar Market East",
      "Northstar Market West",
    ]);
  });

  it("derives institution acronyms and searches for their gate listings", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "test-key");
    vi.stubEnv("TOMTOM_API_KEY", "");
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input.includes("places.googleapis.com")) {
        const body = JSON.parse(String(init?.body));
        if (body.textQuery === "UI Gate") {
          return new Response(JSON.stringify({ places: [
            { displayName: { text: "UI Gate" }, formattedAddress: "University of Ibadan, Ibadan", location: { latitude: 7.445, longitude: 3.895 } },
          ] }));
        }
        return new Response(JSON.stringify({ places: [] }));
      }
      return new Response(JSON.stringify({ features: [] }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const results = await searchPlaces("University of Ibadan", IBADAN);
    expect(results[0]?.label).toBe("UI Gate");
    const googleQueries = fetchMock.mock.calls
      .filter(([input]) => String(input).includes("places.googleapis.com"))
      .map(([, init]) => JSON.parse(String(init?.body)).textQuery);
    expect(googleQueries).toContain("UI");
    expect(googleQueries).toContain("UI Gate");
    expect(googleQueries).not.toContain("UI First Gate");
    expect(googleQueries).not.toContain("UI Second Gate");
  });

  it("derives acronyms from institution names and accepts a direct acronym search", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "test-key");
    vi.stubEnv("TOMTOM_API_KEY", "");
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input.includes("places.googleapis.com")) {
        const body = JSON.parse(String(init?.body));
        if (body.textQuery === "IITA") {
          return new Response(JSON.stringify({ places: [
            { displayName: { text: "IITA Gate" }, formattedAddress: "Ajibode, Ibadan", location: { latitude: 7.45, longitude: 3.89 } },
          ] }));
        }
        return new Response(JSON.stringify({ places: [] }));
      }
      return new Response(JSON.stringify({ features: [] }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const results = await searchPlaces("International Institute of Tropical Agriculture", IBADAN);
    expect(results[0]?.label).toBe("IITA Gate");
    const googleQueries = fetchMock.mock.calls
      .filter(([input]) => String(input).includes("places.googleapis.com"))
      .map(([, init]) => JSON.parse(String(init?.body)).textQuery);
    expect(googleQueries).toContain("IITA");
    expect(googleQueries).toContain("IITA Gate");

    fetchMock.mockClear();
    await searchPlaces("IITA", IBADAN);
    const directQueries = fetchMock.mock.calls
      .filter(([input]) => String(input).includes("places.googleapis.com"))
      .map(([, init]) => JSON.parse(String(init?.body)).textQuery);
    expect(directQueries).toContain("IITA Gate");
  });

  it("strips generic estate terms to discover differently indexed estate names", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "test-key");
    vi.stubEnv("TOMTOM_API_KEY", "");
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input.includes("places.googleapis.com")) {
        const body = JSON.parse(String(init?.body));
        if (body.textQuery === "Kolapo Ishola Akobo") {
          return new Response(JSON.stringify({ places: [
            { displayName: { text: "Kolapo Ishola Estate" }, formattedAddress: "Akobo, Ibadan", location: { latitude: 7.45, longitude: 3.93 } },
          ] }));
        }
        return new Response(JSON.stringify({ places: [] }));
      }
      return new Response(JSON.stringify({ features: [] }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const results = await searchPlaces("Kolapo Ishola Estate Akobo", IBADAN);
    expect(results[0]?.label).toBe("Kolapo Ishola Estate");
    const googleQueries = fetchMock.mock.calls
      .filter(([input]) => String(input).includes("places.googleapis.com"))
      .map(([, init]) => JSON.parse(String(init?.body)).textQuery);
    expect(googleQueries).toContain("Kolapo Ishola Akobo");
  });

  it("filters unrelated cities and ranks Ibadan results first", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "test-key");
    const fetchMock = vi.fn(async (input: string) => {
      if (input.includes("places.googleapis.com")) {
        return new Response(JSON.stringify({ places: [
          { displayName: { text: "Wrong Lagos result" }, formattedAddress: "Lagos, Nigeria", location: { latitude: 6.5244, longitude: 3.3792 } },
          { displayName: { text: "Big Dollar" }, formattedAddress: "Sagbe, Ibadan", location: { latitude: 7.53, longitude: 3.91 } },
        ] }));
      }
      return new Response(JSON.stringify({ features: [
        { geometry: { coordinates: [3.92, 7.39] }, properties: { name: "Ibadan local result", city: "Ibadan" } },
      ] }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const results = await searchPlaces("supermarket", IBADAN);
    expect(results.map((result) => result.label)).toEqual(["Ibadan local result", "Big Dollar"]);
    expect(results.every((result) => result.detail !== "Lagos, Nigeria")).toBe(true);
  });

  it("falls back to OpenStreetMap when Google returns no results", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "test-key");
    const fetchMock = vi.fn(async (input: string) => {
      if (input.includes("places.googleapis.com")) return new Response(JSON.stringify({ places: [] }));
      return new Response(JSON.stringify({ features: [
        { geometry: { coordinates: [3.91, 7.53] }, properties: { name: "Big Dollar", city: "Ibadan" } },
      ] }));
    });
    vi.stubGlobal("fetch", fetchMock);

    expect(await searchPlaces("Big Dollar near IITA", IBADAN)).toEqual([
      { label: "Big Dollar", detail: "Ibadan", latitude: 7.53, longitude: 3.91 },
    ]);
  });

  it("falls back to OpenStreetMap when Google fails", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "test-key");
    const fetchMock = vi.fn(async (input: string) => {
      if (input.includes("places.googleapis.com")) throw new Error("Google unavailable");
      return new Response(JSON.stringify({ features: [
        { geometry: { coordinates: [3.91, 7.53] }, properties: { name: "Big Dollar", city: "Ibadan" } },
      ] }));
    });
    vi.stubGlobal("fetch", fetchMock);

    expect(await searchPlaces("Big Dollar Sagbe", IBADAN)).toEqual([
      { label: "Big Dollar", detail: "Ibadan", latitude: 7.53, longitude: 3.91 },
    ]);
  });

  it("ignores very short searches and survives both services being down", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "test-key");
    const fetchMock = vi.fn(async () => {
      throw new Error("offline");
    });
    vi.stubGlobal("fetch", fetchMock);
    expect(await searchPlaces("ab", IBADAN)).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await searchPlaces("bodija", IBADAN)).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("uses TomTom Places when configured and keeps only Ibadan results", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "");
    vi.stubEnv("TOMTOM_API_KEY", "tomtom-test-key");
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input.includes("api.tomtom.com")) {
        const body = JSON.parse(String(init?.body));
        expect(body.filters.countryCodesIso2).toEqual(["NG"]);
        expect(body.filters.geometry).toBeUndefined();
        expect(body.preferences.geometry).toEqual({ type: "point", coordinates: [3.947, 7.3775] });
        expect(body.origin.coordinates).toEqual([3.947, 7.3775]);
        return new Response(JSON.stringify({ results: [
          { title: "Big Dollar", position: { coordinates: [3.91, 7.53] }, address: { freeformAddress: "Sagbe Road, Ibadan, Nigeria" } },
          { title: "Wrong city result", position: { coordinates: [3.3792, 6.5244] }, address: { freeformAddress: "Lagos, Nigeria" } },
        ] }));
      }
      return new Response(JSON.stringify({ features: [] }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const results = await searchPlaces("Big Dollar", IBADAN);
    expect(results).toEqual([
      { label: "Big Dollar", detail: "Sagbe Road, Ibadan, Nigeria", latitude: 7.53, longitude: 3.91 },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

});
