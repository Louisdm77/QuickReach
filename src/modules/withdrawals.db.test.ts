import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/access";

/**
 * Riders and businesses withdrawing to their bank, against a real database,
 * with a stand-in Paystack (banks, account check, recipients, transfers) and
 * correctly signed transfer webhooks. Skipped without TEST_DATABASE_URL.
 */
const url = process.env.TEST_DATABASE_URL;
const SECRET = "sk_test_quickreach_withdrawals";
const paystack = { transfers: [] as { reference: string; amount: string }[], transferFails: false, transferHangs: false };
const fakeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const u = String(input);
  const json = (data: unknown) => new Response(JSON.stringify({ status: true, message: "ok", data }), { status: 200 });
  if (u.includes("/bank/resolve")) {
    const n = new URL(u).searchParams.get("account_number");
    if (n === "0000000000") return new Response(JSON.stringify({ status: false, message: "Could not resolve account name" }), { status: 422 });
    if (n === "0000000429") return new Response(JSON.stringify({ status: false, message: "Rate limit exceeded!" }), { status: 429 });
    if (n === "0000000500") return new Response(JSON.stringify({ status: false, message: "An error occurred" }), { status: 500 });
    if (n === "0000000999") throw new Error("The operation was aborted due to timeout");
    return json({ account_name: "ADE RIDER OKONKWO", account_number: n });
  }
  if (u.includes("/bank?")) return json([{ name: "Test Bank", code: "058", active: true }, { name: "Closed Bank", code: "999", active: false }]);
  if (u.endsWith("/transferrecipient")) {
    const body = JSON.parse(String(init?.body)) as { account_number: string };
    // Like Paystack: the same bank account always gets the same recipient code.
    return json({ recipient_code: `RCP_${body.account_number}`, details: { bank_name: "Test Bank" } });
  }
  if (u.endsWith("/transfer")) {
    if (paystack.transferHangs) {
      paystack.transfers.push(JSON.parse(String(init?.body)) as { reference: string; amount: string });
      throw new Error("The operation was aborted due to timeout");
    }
    if (paystack.transferFails) return new Response(JSON.stringify({ status: false, message: "Your balance is not enough" }), { status: 400 });
    const body = JSON.parse(String(init?.body)) as { reference: string; amount: string };
    paystack.transfers.push(body);
    return json({ transfer_code: `TRF_${body.reference.slice(-8)}`, status: "pending" });
  }
  return new Response("not found", { status: 404 });
});
const sign = (body: string) => createHmac("sha512", SECRET).update(body).digest("hex");

describe.skipIf(!url)("withdrawals (database)", () => {
  let payments: typeof import("@/modules/payments/server");
  let logistics: typeof import("@/modules/logistics/server");
  let sql: import("@/platform/db").Sql;
  let rider: Actor;
  const admin: Actor = { userId: "00000000-0000-4000-8000-0000000000e1", platformRoles: [{ role: "super_admin", cityIds: null }], memberships: [], driverId: null, customerId: null, mfaVerifiedAt: new Date() };
  const me = () => ({ kind: "driver" as const, driverId: rider.driverId! });
  const balance = async () => BigInt((await payments.payoutSummary(rider, me())).available.amount_minor);
  const transferEvent = async (event: string, reference: string) => {
    const body = JSON.stringify({ event, data: { id: Math.floor(Math.random() * 1e9), reference, reason: event === "transfer.failed" ? "Account dormant" : undefined } });
    expect((await logistics.handlePaystackWebhook(body, sign(body), "req")).status).toBe(200);
  };

  beforeAll(async () => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
    vi.stubEnv("PAYSTACK_SECRET_KEY", SECRET);
    vi.stubEnv("PAYSTACK_PUBLIC_KEY", "pk_test_quickreach_withdrawals");
    vi.stubGlobal("fetch", fakeFetch);
    payments = await import("@/modules/payments/server");
    logistics = await import("@/modules/logistics/server");
    sql = (await import("@/platform/db")).db();
    const seeded = await sql`select 1 from org.organizations where slug = 'amala-spot'`;
    if (seeded.length === 0) await sql`select tests.seed()`;
    const [city] = await sql<{ id: string }[]>`select id from geo.cities where slug = 'ibadan'`;
    const userId = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at) values (${userId}, ${`wd-${userId.slice(0, 8)}@example.com`}, now())`;
    const fleet = await import("@/modules/fleet/server");
    await fleet.applyAsRider(userId, { phone: `+23483${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`, cityId: city!.id, vehicleType: "motorcycle", plateNumber: `WD${userId.slice(0, 6).toUpperCase()}`, make: null, model: null, color: "Black" }, "req");
    const [driver] = await sql<{ id: string }[]>`select id from fleet.drivers where user_id = ${userId}`;
    await sql`update fleet.drivers set profile_photo_path = ${driver!.id + "/profile-fixture.jpg"} where id = ${driver!.id}`;
    await fleet.reviewRider(admin, driver!.id, { decision: "approve", note: null, checkedInPerson: true }, "req");
    rider = { userId, platformRoles: [], memberships: [], driverId: driver!.id, customerId: null, mfaVerifiedAt: null };
    await payments.saveWithdrawalPin(rider, "258369", null, "req_rider_pin");
    // ₦5,000 earned on two jobs that have already completed settlement.
    const settledDeliveryIds = [crypto.randomUUID(), crypto.randomUUID()];
    const { withTransaction } = await import("@/platform/db");
    const { money } = await import("@/platform/money");
    await withTransaction({ actorId: null, actorType: "system", requestId: "req" }, async (tx) => {
      const settledAt = new Date(Date.now() - 25 * 60 * 60 * 1000);
      await payments.recordRiderEarning(tx, { deliveryId: settledDeliveryIds[0]!, driverId: driver!.id, pay: money(300_000n, "NGN"), occurredAt: settledAt });
      await payments.recordRiderEarning(tx, { deliveryId: settledDeliveryIds[1]!, driverId: driver!.id, pay: money(200_000n, "NGN"), occurredAt: settledAt });
    });
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("moves withdrawal PINs to their own secret without anyone resetting them", async () => {
    const userId = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at) values (${userId}, ${`pin-${userId.slice(0, 8)}@example.com`}, now())`;
    const person: Actor = { userId, platformRoles: [], memberships: [], driverId: null, customerId: null, mfaVerifiedAt: null };
    const hashOf = async () => (await sql<{ pin_hash: Buffer }[]>`select pin_hash from finance.withdrawal_pins where user_id = ${userId}`)[0]!.pin_hash.toString("hex");
    const pepper = "a-long-random-secret-for-withdrawal-pins-0123456789";
    const pins = await import("@/modules/payments/withdrawal-pin");
    vi.stubEnv("WITHDRAWAL_PIN_PEPPER", "");
    try {
      await payments.saveWithdrawalPin(person, "741852", null, "req_pin_legacy"); // made the old way
      const legacy = await hashOf();

      vi.stubEnv("WITHDRAWAL_PIN_PEPPER", pepper); // the owner adds the PIN secret
      await expect(pins.verifyWithdrawalPinForAction(person, "111222", "req")).rejects.toThrow(/incorrect/); // wrong PIN still wrong
      await expect(pins.verifyWithdrawalPinForAction(person, "741852", "req")).resolves.toBeInstanceOf(Date); // the old PIN still works
      expect(await hashOf()).not.toBe(legacy); // and was re-saved with the new secret

      // Later the database password is reset: the PIN keeps working.
      const realUrl = process.env.DATABASE_URL;
      vi.stubEnv("DATABASE_URL", "postgresql://postgres:a-new-password@localhost:54322/quickreach_test");
      try {
        await expect(pins.verifyWithdrawalPinForAction(person, "741852", "req")).resolves.toBeInstanceOf(Date);
      } finally {
        vi.stubEnv("DATABASE_URL", realUrl ?? "");
      }

      vi.stubEnv("WITHDRAWAL_PIN_PEPPER", "too-short");
      await expect(pins.verifyWithdrawalPinForAction(person, "741852", "req")).rejects.toThrow(/at least 32/); // a bad secret is loud, not silent
    } finally {
      vi.stubEnv("WITHDRAWAL_PIN_PEPPER", "");
    }
  });

  it("checks the account name with the bank and keeps only the last 4 digits", async () => {
    await expect(payments.withdraw(rider, me(), 150_000n, "258369", "req")).rejects.toThrow(/bank account first/);
    await expect(payments.savePayoutAccount(rider, me(), { bankCode: "999", accountNumber: "0123456789" }, "req")).rejects.toThrow(/Choose your bank/);
    await expect(payments.savePayoutAccount(rider, me(), { bankCode: "058", accountNumber: "12345" }, "req")).rejects.toThrow(/10-digit/);
    await expect(payments.savePayoutAccount(rider, me(), { bankCode: "058", accountNumber: "0000000000" }, "req")).rejects.toThrow(/couldn't find that account/);
    // Paystack busy, broken or unreachable: not the customer's mistake, so don't say the account doesn't exist.
    for (const n of ["0000000429", "0000000500", "0000000999"]) {
      await expect(payments.savePayoutAccount(rider, me(), { bankCode: "058", accountNumber: n }, "req")).rejects.toThrow(/couldn't check this account with the bank just now/);
    }
    // Paystack's own error (which is logged) never carries the full account number.
    const { resolveAccount } = await import("@/platform/paystack");
    await expect(resolveAccount("0000000429", "058")).rejects.toThrow(/account_number=\*{6}0429/);
    const saved = await payments.savePayoutAccount(rider, me(), { bankCode: "058", accountNumber: "0123456789" }, "req");
    expect(saved).toEqual({ bankName: "Test Bank", last4: "6789", accountName: "ADE RIDER OKONKWO" });
    const stored = await sql`select 1 from finance.payout_accounts where account_last4 = '6789' and provider_recipient_code like 'RCP_%'`;
    expect(stored.length).toBeGreaterThan(0);
    const other: Actor = { ...rider, driverId: crypto.randomUUID() };
    await expect(payments.getPayoutAccount(other, me())).rejects.toThrow();
  });

  it("withdraws once at a time, within the balance, and marks it sent when Paystack confirms", async () => {
    expect(await balance()).toBe(500_000n);
    await expect(payments.withdraw(rider, me(), 50_000n, "258369", "req")).rejects.toThrow(/smallest withdrawal/);
    await expect(payments.withdraw(rider, me(), 600_000n, "258369", "req")).rejects.toThrow(/withdrawable balance/);
    expect(await payments.withdraw(rider, me(), 300_000n, "258369", "req")).toBe("processing");
    expect(await balance()).toBe(200_000n);
    expect(paystack.transfers.at(-1)?.amount).toBe("300000");
    await expect(payments.withdraw(rider, me(), 150_000n, "258369", "req")).rejects.toThrow(/still on its way/);

    const reference = paystack.transfers.at(-1)!.reference;
    await transferEvent("transfer.success", reference);
    await transferEvent("transfer.success", reference); // replay is harmless
    const [first] = await payments.listWithdrawals(rider, me());
    expect(first?.status).toBe("paid");
    const [payoutSource] = await sql<{ purpose: string; amount: bigint }[]>`
      select a.purpose, e.amount_minor as amount
      from finance.ledger_journals j
      join finance.ledger_entries e on e.journal_id = j.id
      join finance.ledger_accounts a on a.id = e.account_id
      where j.reference_id = ${first!.id} and j.idempotency_key = ${`withdrawal:${first!.id}`} and e.amount_minor < 0
    `;
    expect(payoutSource).toEqual({ purpose: "paystack_clearing", amount: -300_000n });
    expect(first?.to).toBe("Test Bank ••••6789");
    expect(await balance()).toBe(200_000n);
  });

  it("puts the money back when the transfer fails or Paystack refuses it", async () => {
    await payments.withdraw(rider, me(), 150_000n, "258369", "req");
    expect(await balance()).toBe(50_000n);
    await transferEvent("transfer.failed", paystack.transfers.at(-1)!.reference);
    expect(await balance()).toBe(200_000n);
    const [failed] = await payments.listWithdrawals(rider, me());
    expect(failed?.status).toBe("failed");
    const [reversalSource] = await sql<{ purpose: string; amount: bigint }[]>`
      select a.purpose, e.amount_minor as amount
      from finance.ledger_journals j
      join finance.ledger_entries e on e.journal_id = j.id
      join finance.ledger_accounts a on a.id = e.account_id
      where j.reference_id = ${failed!.id} and j.idempotency_key = ${`payout_reversal:${failed!.id}`} and e.amount_minor > 0
    `;
    expect(reversalSource).toEqual({ purpose: "paystack_clearing", amount: 150_000n });
    expect((await payments.listRecentWithdrawals(admin)).some((w) => w.id === failed?.id)).toBe(true);

    paystack.transferFails = true;
    await expect(payments.withdraw(rider, me(), 200_000n, "258369", "req")).rejects.toThrow(/balance is unchanged/);
    const [refused] = await payments.listRecentWithdrawals(admin);
    expect(refused?.failure).toContain("Your balance is not enough");
    paystack.transferFails = false;
    expect(await balance()).toBe(200_000n);

    // No answer from Paystack: it may have gone through, so it stays "on its way" until their webhook says.
    paystack.transferHangs = true;
    expect(await payments.withdraw(rider, me(), 100_000n, "258369", "req")).toBe("processing");
    paystack.transferHangs = false;
    expect(await balance()).toBe(100_000n);
    await transferEvent("transfer.reversed", paystack.transfers.at(-1)!.reference);
    expect(await balance()).toBe(200_000n);

    // Every ledger journal still balances.
    const [bad] = await sql<{ n: number }[]>`select count(*)::int as n from (select journal_id from finance.ledger_entries group by journal_id having sum(amount_minor) <> 0) x`;
    expect(bad?.n).toBe(0);
  });

  it("keeps new rider earnings pending while older earnings are withdrawable", async () => {
    const deliveryId = crypto.randomUUID();
    const { withTransaction } = await import("@/platform/db");
    const { money } = await import("@/platform/money");
    await withTransaction({ actorId: null, actorType: "system", requestId: "req" }, async (tx) => {
      await payments.recordRiderEarning(tx, { deliveryId, driverId: rider.driverId!, pay: money(100_000n, "NGN") });
    });

    const unsettled = await payments.payoutSummary(rider, me());
    expect(unsettled.available.amount_minor).toBe("200000");
    expect(unsettled.pendingSettlement.amount_minor).toBe("100000");
    await expect(payments.withdraw(rider, me(), 250_000n, "258369", "req")).rejects.toThrow(/withdrawable balance/);
    await expect(payments.recordManualRiderPayout(admin, rider.driverId!, 250_000n, "Manual payout fixture", "req")).rejects.toThrow(/withdrawable balance/);

  });

  it("lets only a business's owner manage its payouts", async () => {
    const [org] = await sql<{ id: string; owner: string }[]>`
      select o.id, m.user_id as owner from org.organizations o join org.organization_members m on m.organization_id = o.id and m.role_code = 'owner'
      where o.slug = 'amala-spot'`;
    const owner: Actor = { userId: org!.owner, platformRoles: [], memberships: [{ organizationId: org!.id, role: "owner", branchIds: null }], driverId: null, customerId: null, mfaVerifiedAt: null };
    const staff: Actor = { ...owner, userId: crypto.randomUUID(), memberships: [{ organizationId: org!.id, role: "staff", branchIds: null }] };
    const biz = { kind: "organization" as const, organizationId: org!.id };
    expect((await payments.payoutSummary(owner, biz)).minimum.amount_minor).toBe("100000");
    await expect(payments.payoutSummary(staff, biz)).rejects.toThrow();
    await expect(payments.savePayoutAccount(staff, biz, { bankCode: "058", accountNumber: "0123456780" }, "req")).rejects.toThrow();
    await expect(payments.withdraw(rider, biz, 100_000n, "258369", "req")).rejects.toThrow();
  });

  describe("businesses with branches", () => {
    let orgId: string;
    let owner: Actor;
    let branchA: string;
    let branchB: string;
    let managerA: Actor;
    let managerB: Actor;
    const ORDERS_HELD = { ownerType: "platform" as const, ownerId: null, purpose: "customer_orders_held", kind: "liability" as const };

    /** A person with a real account, managing one branch. */
    const branchManager = async (branchId: string): Promise<Actor> => {
      const userId = crypto.randomUUID();
      await sql`insert into auth.users (id, email, email_confirmed_at) values (${userId}, ${`bm-${userId.slice(0, 8)}@example.com`}, now())`;
      return { userId, platformRoles: [], memberships: [{ organizationId: orgId, role: "branch_manager", branchIds: [branchId] }], driverId: null, customerId: null, mfaVerifiedAt: null };
    };
    /** Order sales credited to a branch, delivered `hoursAgo` hours ago. */
    const branchSale = async (branchId: string, amountMinor: bigint, hoursAgo: number) => {
      const { withTransaction } = await import("@/platform/db");
      const { money } = await import("@/platform/money");
      const { postJournal } = await import("@/modules/payments/ledger");
      const orderId = crypto.randomUUID();
      await withTransaction({ actorId: null, actorType: "system", requestId: "req" }, (tx) =>
        postJournal(tx, {
          kind: "order_fulfilled",
          referenceType: "order",
          referenceId: orderId,
          idempotencyKey: `order_fulfilled:${orderId}`,
          occurredAt: new Date(Date.now() - hoursAgo * 60 * 60 * 1000),
          entries: [
            { account: ORDERS_HELD, amount: money(amountMinor, "NGN") },
            { account: payments.branchSalesAccount(branchId), amount: money(-amountMinor, "NGN") },
          ],
        }));
    };

    beforeAll(async () => {
      // A fresh business with two branches, so runs never see each other's money.
      const orgs = await import("@/modules/organizations/server");
      const [city] = await sql<{ id: string }[]>`select id from geo.cities where slug = 'ibadan'`;
      const ownerId = crypto.randomUUID();
      await sql`insert into auth.users (id, email, email_confirmed_at) values (${ownerId}, ${`bo-${ownerId.slice(0, 8)}@example.com`}, now())`;
      const { slug } = await orgs.registerBusiness(
        ownerId,
        { businessName: `Branch Pay ${ownerId.slice(0, 6)}`, vendorType: "restaurant", sellsOnMarketplace: true, usesLogistics: true, branchName: "Bodija", cityId: city!.id, line1: "2 Bodija Estate", area: "Bodija", landmark: "Near the gate", phone: "+2348031230010", latitude: 7.4353, longitude: 3.9153, accuracyM: null },
        "req",
      );
      const [org] = await sql<{ id: string; branch: string }[]>`
        select o.id, (select id from org.vendor_branches b where b.organization_id = o.id limit 1) as branch from org.organizations o where o.slug = ${slug}`;
      orgId = org!.id;
      branchA = org!.branch;
      const [second] = await sql<{ id: string }[]>`
        insert into org.vendor_branches (organization_id, vendor_id, name, code, address_id, point, city_id, phone_e164)
        select organization_id, vendor_id, 'Dugbe', 'dugbe', address_id, point, city_id, phone_e164 from org.vendor_branches where id = ${branchA}
        returning id`;
      branchB = second!.id;
      owner = { userId: ownerId, platformRoles: [], memberships: [{ organizationId: orgId, role: "owner", branchIds: null }], driverId: null, customerId: null, mfaVerifiedAt: null };
      managerA = await branchManager(branchA);
      managerB = await branchManager(branchB);
      await payments.saveWithdrawalPin(managerA, "135791", null, "req_pin_a");
      await payments.saveWithdrawalPin(managerB, "246802", null, "req_pin_b");
    });

    it("saves a bank account that a rider, the business and a branch all share, each as its own record", async () => {
      const shared = `01${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
      // Paystack gives all three the same recipient code for the same account.
      await payments.savePayoutAccount(rider, me(), { bankCode: "058", accountNumber: shared }, "req");
      await payments.savePayoutAccount(owner, { kind: "organization", organizationId: orgId }, { bankCode: "058", accountNumber: shared }, "req");
      await payments.savePayoutAccount(managerA, { kind: "branch", organizationId: orgId, branchId: branchA }, { bankCode: "058", accountNumber: shared }, "req");

      const rows = await sql<{ owner_type: string; driver_id: string | null; branch_id: string | null }[]>`
        select owner_type, driver_id, branch_id from finance.payout_accounts where provider_recipient_code = ${`RCP_${shared}`} order by owner_type`;
      expect(rows.map((r) => r.owner_type)).toEqual(["branch", "driver", "organization"]);
      expect(rows.find((r) => r.owner_type === "driver")!.driver_id).toBe(rider.driverId);
      expect(rows.find((r) => r.owner_type === "branch")!.branch_id).toBe(branchA);
      // Each owner sees its own saved account after a fresh read (a refresh).
      expect((await payments.getPayoutAccount(owner, { kind: "organization", organizationId: orgId }))?.last4).toBe(shared.slice(-4));
      expect((await payments.getPayoutAccount(managerA, { kind: "branch", organizationId: orgId, branchId: branchA }))?.last4).toBe(shared.slice(-4));
      expect((await payments.getPayoutAccount(rider, me()))?.last4).toBe(shared.slice(-4));
      // Saving it again reuses the owner's own record instead of adding another.
      await payments.savePayoutAccount(managerA, { kind: "branch", organizationId: orgId, branchId: branchA }, { bankCode: "058", accountNumber: shared }, "req");
      const [mine] = await sql<{ n: number }[]>`select count(*)::int as n from finance.payout_accounts where branch_id = ${branchA}`;
      expect(mine?.n).toBe(1);
    });

    it("keeps branch sales from the last 24 hours out of the withdrawable balance", async () => {
      await branchSale(branchA, 300_000n, 25); // settled
      await branchSale(branchA, 200_000n, 1); // still settling
      const summary = await payments.payoutSummary(managerA, { kind: "branch", organizationId: orgId, branchId: branchA });
      expect(summary.available.amount_minor).toBe("300000");
      expect(summary.pendingSettlement.amount_minor).toBe("200000");
      await expect(payments.withdraw(managerA, { kind: "branch", organizationId: orgId, branchId: branchA }, 400_000n, "135791", "req"))
        .rejects.toMatchObject({ code: "payout.more_than_balance" });
    });

    it("lets each branch manager withdraw only for their branch, shows each branch only its own history, and keeps the owner from withdrawing branch money", async () => {
      const a = { kind: "branch" as const, organizationId: orgId, branchId: branchA };
      const b = { kind: "branch" as const, organizationId: orgId, branchId: branchB };
      await branchSale(branchB, 150_000n, 30);
      // With test keys, Paystack's test bank (001) is offered and can be saved.
      expect((await payments.bankList())[0]).toEqual({ name: "Paystack test bank (test mode only)", code: "001" });
      await payments.savePayoutAccount(managerB, b, { bankCode: "001", accountNumber: "0123456722" }, "req");

      // The owner can see a branch's balance but cannot withdraw it.
      expect((await payments.payoutSummary(owner, a)).available.amount_minor).toBe("300000");
      await expect(payments.withdraw(owner, a, 100_000n, "135791", "req")).rejects.toThrow();
      // A manager cannot reach another branch.
      await expect(payments.withdraw(managerA, b, 100_000n, "135791", "req")).rejects.toThrow();
      await expect(payments.listWithdrawals(managerA, b)).rejects.toThrow();

      expect(await payments.withdraw(managerA, a, 300_000n, "135791", "req")).toBe("processing");
      expect(await payments.withdraw(managerB, b, 150_000n, "246802", "req")).toBe("processing");

      const historyA = await payments.listWithdrawals(managerA, a);
      expect(historyA.map((w) => w.amount.amount_minor)).toEqual(["300000"]);
      expect(historyA[0]!.branchName).toBeNull();
      const historyB = await payments.listWithdrawals(managerB, b);
      expect(historyB.map((w) => w.amount.amount_minor)).toEqual(["150000"]);
      // The owner sees every withdrawal of the business, marked with its branch.
      const all = await payments.listWithdrawals(owner, { kind: "organization", organizationId: orgId });
      expect(all.filter((w) => w.branchName !== null).map((w) => w.amount.amount_minor).sort()).toEqual(["150000", "300000"]);
      // The audit trail records who started each withdrawal.
      const started = await sql<{ actor_id: string }[]>`
        select actor_id from platform.audit_log where action = 'payout.withdrawal_started' and actor_id in (${managerA.userId}, ${managerB.userId})`;
      expect(started).toHaveLength(2);
    });
  });
});
