import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getAccountRole: vi.fn(),
  becomeCustomer: vi.fn(),
  db: vi.fn(),
  currentRequestId: vi.fn(),
}));

vi.mock("@/modules/identity/server", () => ({
  getAccountRole: mocks.getAccountRole,
  getSession: mocks.getSession,
}));
vi.mock("@/modules/orders/server", () => ({
  becomeCustomer: mocks.becomeCustomer,
}));
vi.mock("@/platform/db", () => ({
  db: mocks.db,
}));
vi.mock("@/platform/request", () => ({
  currentRequestId: mocks.currentRequestId,
}));

import { GET, POST } from "./route";

describe("customer role entry route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSession.mockResolvedValue({ userId: "user-1" });
    mocks.getAccountRole.mockResolvedValue(null);
    mocks.becomeCustomer.mockResolvedValue(undefined);
    mocks.db.mockReturnValue({});
    mocks.currentRequestId.mockResolvedValue("request-1");
  });

  it("does not assign a role when visited with GET", async () => {
    const response = await GET(new NextRequest("https://app.test/start/customer"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://app.test/start");
    expect(mocks.becomeCustomer).not.toHaveBeenCalled();
  });

  it("rejects a cross-origin POST before reading the session", async () => {
    const request = new NextRequest("https://app.test/start/customer", {
      method: "POST",
      headers: { origin: "https://attacker.test" },
    });

    const response = await POST(request);

    expect(response.status).toBe(403);
    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.becomeCustomer).not.toHaveBeenCalled();
  });

  it("assigns customer role only after a same-origin POST", async () => {
    const request = new NextRequest("https://app.test/start/customer", {
      method: "POST",
      headers: { origin: "https://app.test" },
    });

    const response = await POST(request);

    expect(mocks.becomeCustomer).toHaveBeenCalledWith("user-1", "request-1");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://app.test/shop");
  });

  it("does not replace an existing non-customer role", async () => {
    mocks.getAccountRole.mockResolvedValue("business");
    const request = new NextRequest("https://app.test/start/customer", {
      method: "POST",
      headers: { origin: "https://app.test" },
    });

    const response = await POST(request);

    expect(mocks.becomeCustomer).not.toHaveBeenCalled();
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://app.test/home");
  });
});
