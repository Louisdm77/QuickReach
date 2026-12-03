import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  db: vi.fn(),
}));

vi.mock("@/platform/db", () => ({ db: mocks.db }));

import { consumeRateLimit } from "./limiter";

describe("consumeRateLimit", () => {
  const sql = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.db.mockReturnValue(sql);
  });

  it("allows requests while the shared bucket is below its limit", async () => {
    sql.mockResolvedValue([{ request_count: 3, window_started_at: new Date(Date.now() - 10_000) }]);

    await expect(consumeRateLimit("maps.place_search", "00000000-0000-4000-8000-000000000001", 30, 60))
      .resolves.toMatchObject({ allowed: true, remaining: 27 });
    expect(sql).toHaveBeenCalledOnce();
  });

  it("blocks requests after the limit is reached", async () => {
    sql.mockResolvedValue([{ request_count: 31, window_started_at: new Date(Date.now() - 10_000) }]);

    await expect(consumeRateLimit("maps.place_search", "00000000-0000-4000-8000-000000000001", 30, 60))
      .resolves.toMatchObject({ allowed: false, remaining: 0 });
  });

  it("rejects invalid limit configuration", async () => {
    await expect(consumeRateLimit("maps.place_search", "user-1", 0, 60)).rejects.toThrow("Invalid rate limit configuration.");
    expect(sql).not.toHaveBeenCalled();
  });
});
