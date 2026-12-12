import { describe, expect, it } from "vitest";
import { buildActor, mfaVerifiedAtFromClaims, newPasswordSchema, safeNextPath, signUpSchema, totpCodeSchema } from "./index";

describe("safe redirects after sign-in", () => {
  it.each([
    ["/ops", "/ops"],
    ["/mfa/setup?next=%2Fops", "/mfa/setup?next=%2Fops"],
    ["//evil.com", "/home"],
    ["/\\evil.com", "/home"],
    ["https://evil.com", "/home"],
    ["/redirect?to=https://evil.com", "/home"],
    ["javascript:alert(1)", "/home"],
    ["/ok\n/evil", "/home"],
    ["", "/home"],
    [undefined, "/home"],
    [["/ops"], "/home"],
  ])("%j -> %s", (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });
});

describe("account input rules", () => {
  it("requires strong enough passwords", () => {
    expect(newPasswordSchema.safeParse("short1").success).toBe(false);
    expect(newPasswordSchema.safeParse("onlyletterslong").success).toBe(false);
    expect(newPasswordSchema.safeParse("1234567890").success).toBe(false);
    expect(newPasswordSchema.safeParse("Ibadan2026ok").success).toBe(true);
    expect(newPasswordSchema.safeParse("a1".repeat(40)).success).toBe(false);
  });

  it("normalises email and checks matching passwords", () => {
    const ok = signUpSchema.safeParse({ displayName: "Ada Obi", email: "  Ada@Example.COM ", password: "Ibadan2026ok", confirmPassword: "Ibadan2026ok" });
    expect(ok.success && ok.data.email).toBe("ada@example.com");
    const mismatch = signUpSchema.safeParse({ displayName: "Ada", email: "a@b.co", password: "Ibadan2026ok", confirmPassword: "Ibadan2026no" });
    expect(mismatch.success).toBe(false);
    const html = signUpSchema.safeParse({ displayName: "<script>", email: "a@b.co", password: "Ibadan2026ok", confirmPassword: "Ibadan2026ok" });
    expect(html.success).toBe(false);
  });

  it("accepts 6-digit authenticator codes, with or without a space", () => {
    expect(totpCodeSchema.parse("123 456")).toBe("123456");
    expect(totpCodeSchema.safeParse("12345").success).toBe(false);
    expect(totpCodeSchema.safeParse("abcdef").success).toBe(false);
  });
});

describe("building the actor from database rows", () => {
  const rows = {
    userId: "u1",
    platformGrants: [
      { role_code: "ops_agent", city_id: "ibadan" },
      { role_code: "ops_agent", city_id: "oyo" },
      { role_code: "finance_admin", city_id: null },
      { role_code: "made_up_role", city_id: null },
    ],
    memberships: [
      { organization_id: "o1", role_code: "owner", all_branches: true, branch_ids: [] },
      { organization_id: "o2", role_code: "staff", all_branches: false, branch_ids: ["b1"] },
      { organization_id: "o3", role_code: "super_admin", all_branches: true, branch_ids: [] },
    ],
    driverId: null,
    customerId: "c1",
  };

  it("groups city grants, drops unknown or misplaced roles (fail closed)", () => {
    const actor = buildActor(rows, null);
    expect(actor.platformRoles).toEqual([
      { role: "ops_agent", cityIds: ["ibadan", "oyo"] },
      { role: "finance_admin", cityIds: null },
    ]);
    expect(actor.memberships).toEqual([
      { organizationId: "o1", role: "owner", branchIds: null, grantedPermissions: [] },
      { organizationId: "o2", role: "staff", branchIds: ["b1"], grantedPermissions: [] },
    ]);
    expect(actor.customerId).toBe("c1");
  });

  it("lets an unrestricted grant override city limits", () => {
    const actor = buildActor({ ...rows, platformGrants: [{ role_code: "ops_agent", city_id: "ibadan" }, { role_code: "ops_agent", city_id: null }] }, null);
    expect(actor.platformRoles).toEqual([{ role: "ops_agent", cityIds: null }]);
  });
});

describe("MFA time from session claims", () => {
  it("uses the latest authenticator-app verification", () => {
    const at = mfaVerifiedAtFromClaims({
      aal: "aal2",
      amr: [
        { method: "password", timestamp: 1_000 },
        { method: "totp", timestamp: 2_000 },
      ],
    });
    expect(at?.getTime()).toBe(2_000_000);
  });

  it("recognises Supabase one-time-password MFA claims in an AAL2 session", () => {
    const at = mfaVerifiedAtFromClaims({
      aal: "aal2",
      amr: [
        { method: "password", timestamp: 1_000 },
        { method: "otp", timestamp: 2_500 },
      ],
    });
    expect(at?.getTime()).toBe(2_500_000);
  });

  it("never counts a password-only session", () => {
    expect(mfaVerifiedAtFromClaims({ aal: "aal1", amr: [{ method: "password", timestamp: 1 }] })).toBeNull();
    expect(mfaVerifiedAtFromClaims({ aal: "aal2", amr: [{ method: "password", timestamp: 1 }] })).toBeNull();
    expect(mfaVerifiedAtFromClaims({ aal: "aal2", amr: ["totp"] })).toBeNull();
    expect(mfaVerifiedAtFromClaims({})).toBeNull();
  });
});
