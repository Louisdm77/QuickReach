import { afterEach, describe, expect, it, vi } from "vitest";
import { getTomTomRoadDistanceM } from "./tomtom-routing";

const pickup = { latitude: 7.3775, longitude: 3.947 };
const dropoff = { latitude: 7.43, longitude: 3.91 };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("getTomTomRoadDistanceM", () => {
  it("returns null without a configured API key", async () => {
    vi.stubEnv("TOMTOM_API_KEY", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(getTomTomRoadDistanceM(pickup, dropoff)).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("requests a fastest motorcycle route and returns its road distance", async () => {
    vi.stubEnv("TOMTOM_API_KEY", "tomtom-test-key");
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      expect(url.hostname).toBe("api.tomtom.com");
      expect(url.pathname).toBe("/routing/1/calculateRoute/7.3775,3.947:7.43,3.91/json");
      expect(url.searchParams.get("routeType")).toBe("fastest");
      expect(url.searchParams.get("travelMode")).toBe("motorcycle");
      expect(url.searchParams.get("traffic")).toBe("true");
      expect(url.searchParams.get("key")).toBe("tomtom-test-key");
      return new Response(JSON.stringify({
        routes: [{ summary: { lengthInMeters: 8_742 } }],
      }));
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(getTomTomRoadDistanceM(pickup, dropoff)).resolves.toBe(8_742);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects provider errors and malformed route responses", async () => {
    vi.stubEnv("TOMTOM_API_KEY", "tomtom-test-key");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("unauthorized", { status: 401 })));
    await expect(getTomTomRoadDistanceM(pickup, dropoff)).rejects.toThrow("TomTom Routing responded 401");

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ routes: [] }))));
    await expect(getTomTomRoadDistanceM(pickup, dropoff)).rejects.toThrow("no valid route distance");
  });

  it("rejects invalid coordinates before calling the provider", async () => {
    vi.stubEnv("TOMTOM_API_KEY", "tomtom-test-key");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(getTomTomRoadDistanceM({ latitude: 100, longitude: 3 }, dropoff)).rejects.toThrow("invalid coordinates");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
