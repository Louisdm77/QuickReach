import { afterEach, describe, expect, it, vi } from "vitest";
import { searchHerePlaces } from "./here";

describe("searchHerePlaces", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("calls HERE Discover directly and returns only results inside the default Ibadan area", async () => {
    vi.stubEnv("HERE_API_KEY", "here-test-key");
    const fetchMock = vi.fn(async (input: string) => {
      expect(input).toContain("discover.search.hereapi.com/v1/discover");
      expect(input).toContain("q=UI+Gate");
      expect(input).toContain("in=countryCode%3ANGA");
      expect(input).toContain("apiKey=here-test-key");
      return new Response(JSON.stringify({ items: [
        { title: "UI Gate", address: { label: "University of Ibadan, Ibadan" }, position: { lat: 7.445, lng: 3.895 } },
        { title: "Lagos result", address: { label: "Lagos, Nigeria" }, position: { lat: 6.5244, lng: 3.3792 } },
        { title: "Missing coordinates", address: { label: "Ibadan" } },
      ] }));
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(searchHerePlaces("UI Gate")).resolves.toEqual([
      { label: "UI Gate", detail: "University of Ibadan, Ibadan", latitude: 7.445, longitude: 3.895 },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("centres and filters results around the supplied delivery area", async () => {
    vi.stubEnv("HERE_API_KEY", "here-test-key");
    const near = { latitude: 6.5244, longitude: 3.3792, radiusKm: 8 };
    const fetchMock = vi.fn(async (input: string) => {
      expect(input).toContain("at=6.5244%2C3.3792");
      return new Response(JSON.stringify({ items: [
        { title: "Nearby Lagos place", position: { lat: 6.53, lng: 3.38 } },
        { title: "Ibadan place", position: { lat: 7.3775, lng: 3.947 } },
      ] }));
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(searchHerePlaces("Nearby Lagos place", near)).resolves.toEqual([
      { label: "Nearby Lagos place", detail: "", latitude: 6.53, longitude: 3.38 },
    ]);
  });

  it("does not make a provider request without a key or for a short query", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("HERE_API_KEY", "");
    await expect(searchHerePlaces("UI Gate")).resolves.toEqual([]);
    vi.stubEnv("HERE_API_KEY", "here-test-key");
    await expect(searchHerePlaces("ab")).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("limits returned results to ten", async () => {
    vi.stubEnv("HERE_API_KEY", "here-test-key");
    const items = Array.from({ length: 15 }, (_, index) => ({
      title: `Ibadan place ${index}`,
      position: { lat: 7.38 + index * 0.001, lng: 3.947 },
    }));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ items }))));
    await expect(searchHerePlaces("Ibadan place")).resolves.toHaveLength(10);
  });
});
