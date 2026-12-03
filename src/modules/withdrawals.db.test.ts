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
    return json({ account_name: "ADE RIDER OKONKWO", account_number: n });
  }
  if (u.includes("/bank?")) return json([{ name: "Test Bank", code: "058", active: true }, { name: "Closed Bank", code: "999", active: false }]);
  if (u.endsWith("/transferrecipient")) {
    const body = JSON.parse(String(init?.body)) as { account_number: string };
    return json({ recipient_code: `RCP_${body.account_number}_${Math.floor(Math.random() * 1e6)}`, details: { bank_name: "Test Bank" } });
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
    // ₦5,000 earned on two jobs that have already completed settlement.
    const settledDeliveryIds = [crypto.randomUUID(), crypto.randomUUID()];
    const { withTransaction } = await import("@/platform/db");
    const { money } = await import("@/platform/money");
    await withTransaction({ actorId: null, actorType: "system", requestId: "req" }, async (tx) => {
      await payments.recordRiderEarning(tx, { deliveryId: settledDeliveryIds[0]!, driverId: driver!.id, pay: money(300_000n, "NGN") });
      await payments.recordRiderEarning(tx, { deliveryId: settledDeliveryIds[1]!, driverId: driver!.id, pay: money(200_000n, "NGN") });
    });
    await sql `update finance.ledger_journals set created_at = now() - interval '25 hours'
      where idempotency_key = ${`rider_earning:${settledDeliveryIds[0]}`} or idempotency_key = ${`rider_earning:${settledDeliveryIds[1]}`}`;
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("checks the account name with the bank and keeps only the last 4 digits", async () => {
    await expect(payments.withdraw(rider, me(), 150_000n, "req")).rejects.toThrow(/bank account first/);
    await expect(payments.savePayoutAccount(rider, me(), { bankCode: "999", accountNumber: "0123456789" }, "req")).rejects.toThrow(/Choose your bank/);
    await expect(payments.savePayoutAccount(rider, me(), { bankCode: "058", accountNumber: "12345" }, "req")).rejects.toThrow(/10-digit/);
    await expect(payments.savePayoutAccount(rider, me(), { bankCode: "058", accountNumber: "0000000000" }, "req")).rejects.toThrow(/couldn't find that account/);
    const saved = await payments.savePayoutAccount(rider, me(), { bankCode: "058", accountNumber: "0123456789" }, "req");
    expect(saved).toEqual({ bankName: "Test Bank", last4: "6789", accountName: "ADE RIDER OKONKWO" });
    const stored = await sql`select 1 from finance.payout_accounts where account_last4 = '6789' and provider_recipient_code like 'RCP_%'`;
    expect(stored.length).toBeGreaterThan(0);
    const other: Actor = { ...rider, driverId: crypto.randomUUID() };
    await expect(payments.getPayoutAccount(other, me())).rejects.toThrow();
  });

  it("withdraws once at a time, within the balance, and marks it sent when Paystack confirms", async () => {
    expect(await balance()).toBe(500_000n);
    await expect(payments.withdraw(rider, me(), 50_000n, "req")).rejects.toThrow(/smallest withdrawal/);
    await expect(payments.withdraw(rider, me(), 600_000n, "req")).rejects.toThrow(/more than your balance/);
    expect(await payments.withdraw(rider, me(), 300_000n, "req")).toBe("processing");
    expect(await balance()).toBe(200_000n);
    expect(paystack.transfers.at(-1)?.amount).toBe("300000");
    await expect(payments.withdraw(rider, me(), 150_000n, "req")).rejects.toThrow(/still on its way/);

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
    await payments.withdraw(rider, me(), 150_000n, "req");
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
    await expect(payments.withdraw(rider, me(), 200_000n, "req")).rejects.toThrow(/balance is unchanged/);
    const [refused] = await payments.listRecentWithdrawals(admin);
    expect(refused?.failure).toContain("Your balance is not enough");
    paystack.transferFails = false;
    expect(await balance()).toBe(200_000n);

    // No answer from Paystack: it may have gone through, so it stays "on its way" until their webhook says.
    paystack.transferHangs = true;
    expect(await payments.withdraw(rider, me(), 100_000n, "req")).toBe("processing");
    paystack.transferHangs = false;
    expect(await balance()).toBe(100_000n);
    await transferEvent("transfer.reversed", paystack.transfers.at(-1)!.reference);
    expect(await balance()).toBe(200_000n);

    // Every ledger journal still balances.
    const [bad] = await sql<{ n: number }[]>`select count(*)::int as n from (select journal_id from finance.ledger_entries group by journal_id having sum(amount_minor) <> 0) x`;
    expect(bad?.n).toBe(0);
  });

  it("keeps rider earnings pending until 24 hours have passed", async () => {
    const deliveryId = crypto.randomUUID();
    const { withTransaction } = await import("@/platform/db");
    const { money } = await import("@/platform/money");
    await withTransaction({ actorId: null, actorType: "system", requestId: "req" }, async (tx) => {
      await payments.recordRiderEarning(tx, { deliveryId, driverId: rider.driverId!, pay: money(100_000n, "NGN") });
    });

    const unsettled = await payments.payoutSummary(rider, me());
    expect(unsettled.available.amount_minor).toBe("200000");
    expect(unsettled.pendingSettlement.amount_minor).toBe("100000");
    await expect(payments.withdraw(rider, me(), 250_000n, "req")).rejects.toThrow(/more than your balance/);
    await expect(payments.recordManualRiderPayout(admin, rider.driverId!, 250_000n, "Manual payout fixture", "req")).rejects.toThrow(/withdrawable balance/);

    await sql `update finance.ledger_journals set created_at = now() - interval '25 hours'
      where idempotency_key = ${`rider_earning:${deliveryId}`}`;
    const settled = await payments.payoutSummary(rider, me());
    expect(settled.available.amount_minor).toBe("300000");
    expect(settled.pendingSettlement.amount_minor).toBe("0");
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
    await expect(payments.withdraw(rider, biz, 100_000n, "req")).rejects.toThrow();
  });
});
