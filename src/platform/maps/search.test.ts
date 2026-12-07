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
        if (body.textQuery === "Sunrise Supermarket") {
          return new Response(JSON.stringify({ places: [
            { displayName: { text: "Sunrise Supermarket Akala" }, formattedAddress: "Akala, Ibadan", location: { latitude: 7.3515, longitude: 3.8404 } },
          ] }));
        }
        return new Response(JSON.stringify({ places: [] }));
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
    expect(fetchMock).toHaveBeenCalledTimes(14);
  });

  it("searches Sunrise branches by neighbourhood and ranks each branch over the generic match", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "test-key");
    vi.stubEnv("TOMTOM_API_KEY", "");
    const branches = [
      ["Sunrise Supermarket Akobo", "Sunrise Supermarket Akobo", "Akobo, Ibadan", 7.42, 3.91],
      ["Sunrise Supermarket Ring Road", "Sunrise Supermarket Ring Road", "Ring Road, Ibadan", 7.37, 3.88],
      ["Sunrise Supermarket Jericho", "Sunrise Supermarket Jericho", "Jericho, Ibadan", 7.40, 3.88],
      ["Sunrise Supermarket Bodija", "Sunrise Supermarket Bodija", "Bodija, Ibadan", 7.41, 3.91],
      ["Sunrise Mall Akala", "Sunrise Mall Akala", "Akala, Ibadan", 7.35, 3.84],
    ] as const;
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input.includes("places.googleapis.com")) {
        const body = JSON.parse(String(init?.body));
        const branch = branches.find(([term]) => term === body.textQuery);
        const place = branch ?? (body.textQuery === "Sunrise Supermarket" || body.textQuery === "Sunrise"
          ? branches[4]
          : undefined);
        return new Response(JSON.stringify({ places: place ? [{
          displayName: { text: place[1] },
          formattedAddress: place[2],
          location: { latitude: place[3], longitude: place[4] },
        }] : [] }));
      }
      return new Response(JSON.stringify({ features: [] }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const results = await searchPlaces("Sunrise Supermarket", IBADAN);
    expect(results.map((result) => result.label).sort()).toEqual([
      "Sunrise Mall Akala",
      "Sunrise Supermarket Akobo",
      "Sunrise Supermarket Bodija",
      "Sunrise Supermarket Jericho",
      "Sunrise Supermarket Ring Road",
    ].sort());
    const googleQueries = fetchMock.mock.calls
      .filter(([input]) => String(input).includes("places.googleapis.com"))
      .map(([, init]) => JSON.parse(String(init?.body)).textQuery);
    expect(googleQueries).toContain("Sunrise Supermarket Akobo");
    expect(googleQueries).toContain("Sunrise Supermarket Ring Road");
    expect(googleQueries).toContain("Sunrise Supermarket Jericho");
    expect(googleQueries).toContain("Sunrise Supermarket Bodija");
  });

  it("ranks Shokem in Agbowo above a different Shokem locality", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "test-key");
    vi.stubEnv("TOMTOM_API_KEY", "");
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input.includes("places.googleapis.com")) {
        const body = JSON.parse(String(init?.body));
        if (body.textQuery === "Shokem Supermarket Agbowo" || body.textQuery === "Shokem Supermart and Boutique Agbowo") {
          return new Response(JSON.stringify({ places: [{
            displayName: { text: "Shokem Supermarket and Boutique" },
            formattedAddress: "Agbowo Road, near UI First Gate, Ibadan",
            location: { latitude: 7.45, longitude: 3.9 },
          }] }));
        }
        if (body.textQuery === "Shokem Supermarket") {
          return new Response(JSON.stringify({ places: [{
            displayName: { text: "Shokem Supermarket" },
            formattedAddress: "Aiyetoro, Ibadan North, Ibadan",
            location: { latitude: 7.43, longitude: 3.91 },
          }] }));
        }
        return new Response(JSON.stringify({ places: [] }));
      }
      return new Response(JSON.stringify({ features: [] }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const results = await searchPlaces("Shokem Supermarket", IBADAN);
    expect(results[0]?.detail).toContain("Agbowo");
    expect(results[0]?.label).toContain("Shokem");
  });

  it("searches local aliases for University of Ibadan gates and ranks the actual gate name", async () => {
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
    expect(googleQueries).toContain("UI Gate");
    expect(googleQueries).toContain("UI First Gate");
    expect(googleQueries).toContain("UI Second Gate");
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
