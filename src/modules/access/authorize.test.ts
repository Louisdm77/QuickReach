import { describe, expect, it } from "vitest";
import { AppError } from "@/platform/errors";
import { type Actor, authorize, decide, platformCityScope } from "./index";

const ORG_A = "org-a";
const ORG_B = "org-b";
const BRANCH_1 = "branch-1";
const BRANCH_2 = "branch-2";
const IBADAN = "city-ibadan";
const LAGOS = "city-lagos";
const NOW = new Date("2026-09-26T12:00:00Z");

const base: Actor = {
  userId: "u1",
  platformRoles: [],
  memberships: [],
  driverId: null,
  customerId: null,
  mfaVerifiedAt: null,
};

describe("organization access", () => {
  const owner: Actor = { ...base, memberships: [{ organizationId: ORG_A, role: "owner", branchIds: null }] };

  it("lets an owner see their own orders", () => {
    expect(decide(owner, "orders.view", { organizationId: ORG_A, branchId: BRANCH_1 }).allowed).toBe(true);
  });

  it("blocks access to another vendor's data (IDOR/BOLA)", () => {
    expect(decide(owner, "orders.view", { organizationId: ORG_B }).allowed).toBe(false);
  });

  it("denies when the resource has no organization at all", () => {
    expect(decide(owner, "orders.view", {}).allowed).toBe(false);
  });

  it("limits branch staff to their branches", () => {
    const staff: Actor = { ...base, memberships: [{ organizationId: ORG_A, role: "staff", branchIds: [BRANCH_1] }] };
    expect(decide(staff, "orders.update_status", { organizationId: ORG_A, branchId: BRANCH_1 }).allowed).toBe(true);
    expect(decide(staff, "orders.update_status", { organizationId: ORG_A, branchId: BRANCH_2 }).allowed).toBe(false);
    expect(decide(staff, "orders.update_status", { organizationId: ORG_A }).allowed).toBe(false);
  });

  it("lets branch managers view the shared catalogue only through an assigned branch, without catalogue management", () => {
    const branchManager: Actor = { ...base, memberships: [{ organizationId: ORG_A, role: "branch_manager", branchIds: [BRANCH_1] }] };
    expect(decide(branchManager, "catalog.view", { organizationId: ORG_A, branchId: BRANCH_1 }).allowed).toBe(true);
    expect(decide(branchManager, "catalog.view", { organizationId: ORG_A, branchId: BRANCH_2 }).allowed).toBe(false);
    expect(decide(branchManager, "catalog.view", { organizationId: ORG_A }).allowed).toBe(false);
    expect(decide(branchManager, "catalog.manage", { organizationId: ORG_A, branchId: BRANCH_1 }).allowed).toBe(false);
  });

  it("does not let staff do owner-only things", () => {
    const staff: Actor = { ...base, memberships: [{ organizationId: ORG_A, role: "staff", branchIds: null }] };
    expect(decide(staff, "members.manage", { organizationId: ORG_A }).allowed).toBe(false);
    expect(decide(staff, "orders.cancel", { organizationId: ORG_A }).allowed).toBe(false);
  });

  it("requires fresh MFA for sensitive actions", () => {
    expect(decide(owner, "refunds.create", { organizationId: ORG_A }, NOW)).toEqual({ allowed: false, reason: "step_up_required" });
    const fresh = { ...owner, mfaVerifiedAt: new Date(NOW.getTime() - 60_000) };
    expect(decide(fresh, "refunds.create", { organizationId: ORG_A }, NOW).allowed).toBe(true);
    const stale = { ...owner, mfaVerifiedAt: new Date(NOW.getTime() - 60 * 60_000) };
    expect(decide(stale, "refunds.create", { organizationId: ORG_A }, NOW).allowed).toBe(false);
  });

  it("throws a generic forbidden error", () => {
    expect(() => authorize(owner, "orders.view", { organizationId: ORG_B })).toThrow(AppError);
  });
});

describe("platform staff", () => {
  it("scopes city-limited ops agents to their cities", () => {
    const agent: Actor = { ...base, platformRoles: [{ role: "ops_agent", cityIds: [IBADAN] }] };
    expect(decide(agent, "deliveries.assign", { cityId: IBADAN }).allowed).toBe(true);
    expect(decide(agent, "deliveries.assign", { cityId: LAGOS }).allowed).toBe(false);
    expect(decide(agent, "deliveries.assign", {}).allowed).toBe(false);
  });

  it("does not give support agents refund powers", () => {
    const support: Actor = { ...base, platformRoles: [{ role: "support_agent", cityIds: null }], mfaVerifiedAt: NOW };
    expect(decide(support, "refunds.create", {}, NOW).allowed).toBe(false);
  });

  it("gives super admins platform powers, behind MFA", () => {
    const admin: Actor = { ...base, platformRoles: [{ role: "super_admin", cityIds: null }] };
    expect(decide(admin, "platform.drivers.verify", {}).allowed).toBe(true);
    expect(decide(admin, "platform.roles.manage", {}, NOW).allowed).toBe(false);
    expect(decide(admin, "platform.users.manage", {}, NOW).allowed).toBe(false);
    expect(decide({ ...admin, mfaVerifiedAt: NOW }, "platform.users.manage", {}, NOW).allowed).toBe(true);
    const opsManager: Actor = { ...base, platformRoles: [{ role: "ops_manager", cityIds: null }], mfaVerifiedAt: NOW };
    expect(decide(opsManager, "platform.users.manage", {}, NOW).allowed).toBe(false);
    expect(decide({ ...admin, mfaVerifiedAt: NOW }, "platform.roles.manage", {}, NOW).allowed).toBe(true);
  });
});

describe("drivers and customers", () => {
  const driver: Actor = { ...base, driverId: "d1" };
  const customer: Actor = { ...base, customerId: "c1" };

  it("lets a rider update only deliveries assigned to them", () => {
    expect(decide(driver, "deliveries.update_status", { assignedDriverId: "d1" }).allowed).toBe(true);
    expect(decide(driver, "deliveries.update_status", { assignedDriverId: "d2" }).allowed).toBe(false);
    expect(decide(driver, "deliveries.update_status", { assignedDriverId: null }).allowed).toBe(false);
    expect(decide(driver, "deliveries.update_status", {}).allowed).toBe(false);
    expect(decide(driver, "driver.jobs.view", {}).allowed).toBe(true);
  });

  it("lets a customer track only their own deliveries", () => {
    expect(decide(customer, "customer.deliveries.track", { customerId: "c1" }).allowed).toBe(true);
    expect(decide(customer, "customer.deliveries.track", { customerId: "c2" }).allowed).toBe(false);
  });

  it("gives customers no vendor or ops powers", () => {
    expect(decide(customer, "orders.view", { organizationId: ORG_A }).allowed).toBe(false);
    expect(decide(customer, "deliveries.assign", {}).allowed).toBe(false);
  });
});

describe("platform city scope for reports", () => {
  it("is all cities for unrestricted staff, listed cities for city staff, none otherwise", () => {
    expect(platformCityScope({ ...base, platformRoles: [{ role: "super_admin", cityIds: null }] }, "analytics.view")).toBe("all");
    expect(platformCityScope({ ...base, platformRoles: [{ role: "ops_agent", cityIds: [IBADAN] }] }, "analytics.view")).toEqual([IBADAN]);
    expect(platformCityScope({ ...base, platformRoles: [{ role: "support_agent", cityIds: null }] }, "analytics.view")).toBe("none");
    expect(platformCityScope(base, "analytics.view")).toBe("none");
  });

  it("an unrestricted grant wins over a city-limited one", () => {
    const actor: Actor = {
      ...base,
      platformRoles: [
        { role: "ops_agent", cityIds: [LAGOS] },
        { role: "ops_manager", cityIds: null },
      ],
    };
    expect(platformCityScope(actor, "analytics.view")).toBe("all");
  });
});
