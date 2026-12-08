import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  advanceDispatch: vi.fn(),
  expireLateRiderArrivals: vi.fn(),
  sendQueuedPush: vi.fn(),
  sendQueuedSms: vi.fn(),
}));

vi.mock("@/modules/logistics/server", () => ({
  advanceDispatch: mocks.advanceDispatch,
  expireLateRiderArrivals: mocks.expireLateRiderArrivals,
}));

vi.mock("@/modules/notifications/server", () => ({
  sendQueuedPush: mocks.sendQueuedPush,
  sendQueuedSms: mocks.sendQueuedSms,
}));

import { POST } from "./route";

const request = (authorization?: string) =>
  new Request("http://localhost/api/internal/dispatch", {
    method: "POST",
    headers: authorization ? { authorization } : undefined,
  }) as NextRequest;

describe("scheduled dispatch endpoint", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("DISPATCH_CRON_SECRET", "test-cron-secret");
  });

  afterEach(() => vi.unstubAllEnvs());

  it("rejects callers without the cron bearer secret", async () => {
    const response = await POST(request());

    expect(response.status).toBe(401);
    expect(mocks.expireLateRiderArrivals).not.toHaveBeenCalled();
    expect(mocks.advanceDispatch).not.toHaveBeenCalled();
    expect(mocks.sendQueuedPush).not.toHaveBeenCalled();
    expect(mocks.sendQueuedSms).not.toHaveBeenCalled();
  });

  it("advances dispatch and drains one queued message from each channel", async () => {
    mocks.expireLateRiderArrivals.mockResolvedValue(0);
    mocks.advanceDispatch.mockResolvedValue(undefined);
    mocks.sendQueuedPush.mockResolvedValue({ sent: 1, failed: 0, suppressed: 0 });
    mocks.sendQueuedSms.mockResolvedValue({ sent: 1, failed: 0, suppressed: 0 });

    const response = await POST(request("Bearer test-cron-secret"));
    const body = (await response.json()) as { ok: boolean; requestId: string };

    expect(response.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.requestId).toBeTruthy();
    expect(mocks.expireLateRiderArrivals).toHaveBeenCalledWith(body.requestId, 25);
    expect(mocks.advanceDispatch).toHaveBeenCalledWith(body.requestId, undefined, 25);
    expect(mocks.sendQueuedPush).toHaveBeenCalledWith(1);
    expect(mocks.sendQueuedSms).toHaveBeenCalledWith(1);
  });

  it("returns an error when a scheduled task fails", async () => {
    mocks.expireLateRiderArrivals.mockRejectedValue(new Error("database unavailable"));

    const response = await POST(request("Bearer test-cron-secret"));

    expect(response.status).toBe(500);
    expect(mocks.sendQueuedPush).not.toHaveBeenCalled();
    expect(mocks.sendQueuedSms).not.toHaveBeenCalled();
  });
});
