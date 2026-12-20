import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/access";

/**
 * People sending a package to someone else, against a real database, with a
 * stand-in Paystack. Skipped without TEST_DATABASE_URL.
 */
const url = process.env.TEST_DATABASE_URL;
const SECRET = "sk_test_quickreach_sends_test";
type FakeRefund = { id: number; reference: string | null; transaction: string; amount: number; status: string };
const paystack = {
  refunds: 0,
  refuseRefunds: false,
  /** "timeout"/"server_error": the request gets no clear answer. With createdAnyway, Paystack still made the refund. */
  refundAnswer: "ok" as "ok" | "timeout" | "server_error",
  createdAnyway: false,
  store: [] as FakeRefund[],
  /** Paystack transaction id -> transaction reference, filled when a charge is paid. */
  txRef: new Map<string, string>(),
};
const txId = () => Date.now() * 1000 + Math.floor(Math.random() * 1000);
const fakeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const u = new URL(String(input));
  const json = (data: unknown) => new Response(JSON.stringify({ status: true, message: "ok", data }), { status: 200 });
  if (u.pathname.endsWith("/transaction/initialize")) {
    const body = JSON.parse(String(init?.body)) as { reference: string };
    return json({ authorization_url: `https://checkout.paystack.com/${body.reference}` });
  }
  if (u.pathname === "/refund" && init?.method === "POST") {
    if (paystack.refuseRefunds) return new Response(JSON.stringify({ status: false, message: "Refund could not be processed" }), { status: 400 });
    const body = JSON.parse(String(init.body)) as { transaction: string; amount: string; reference?: string };
    const made: FakeRefund = { id: txId(), reference: body.reference ?? null, transaction: body.transaction, amount: Number(body.amount), status: "pending" };
    if (paystack.refundAnswer !== "ok") {
      if (paystack.createdAnyway) paystack.store.push(made);
      if (paystack.refundAnswer === "timeout") throw new TypeError("fetch failed: The operation was aborted due to timeout");
      return new Response(JSON.stringify({ status: false, message: "Something went wrong" }), { status: 502 });
    }
    paystack.refunds++;
    paystack.store.push(made);
    return json({ id: made.id, status: made.status });
  }
  if (u.pathname === "/refund" && (init?.method ?? "GET") === "GET") {
    const ref = u.searchParams.get("reference");
    const tx = u.searchParams.get("transaction");
    const txReference = tx ? paystack.txRef.get(tx) : null;
    return json(paystack.store.filter((r) => (ref ? r.reference === ref : txReference ? r.transaction === txReference : false)));
  }
  const one = /^\/refund\/(\d+)$/.exec(u.pathname);
  if (one) {
    const found = paystack.store.find((r) => String(r.id) === one[1]);
    return found ? json(found) : new Response(JSON.stringify({ status: false, message: "Refund not found" }), { status: 404 });
  }
  return new Response("not found", { status: 404 });
});
/** What Paystack holds for one payment (latest first). */
const paystackRefundsFor = (paymentReference: string) => paystack.store.filter((r) => r.transaction === paymentReference).reverse();
const sign = (body: string) => createHmac("sha512", SECRET).update(body).digest("hex");

describe.skipIf(!url)("sending a package (database)", () => {
  let logistics: typeof import("@/modules/logistics/server");
  let payments: typeof import("@/modules/payments/server");
  let sql: import("@/platform/db").Sql;
  let sender: Actor;
  let ibadanId = "";
  const admin: Actor = { userId: "00000000-0000-4000-8000-0000000000e1", platformRoles: [{ role: "super_admin", cityIds: null }], memberships: [], driverId: null, customerId: null, mfaVerifiedAt: new Date() };

  const send = (overrides: Record<string, unknown> = {}) => ({
    senderName: "Ade Sender",
    senderPhone: "+2348031112222",
    pickupLine1: "4 Bodija Road",
    pickupArea: "Bodija",
    pickupLandmark: "Beside the market gate",
    pickupLatitude: 7.4352,
    pickupLongitude: 3.9133,
    pickupAccuracyM: null,
    recipientName: "Bola Receiver",
    recipientPhone: "+2348059993333",
    line1: "5 Dugbe Market Road",
    area: "Dugbe",
    landmark: "Beside the filling station",
    instructions: null,
    latitude: 7.3886,
    longitude: 3.8912,
    accuracyM: 20,
    sizeClass: "small" as const,
    packageDescription: "A phone charger",
    ...overrides,
  });
  const makeCustomer = async (): Promise<Actor> => {
    const userId = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at) values (${userId}, ${`sender-${userId.slice(0, 8)}@example.com`}, now())`;
    const orders = await import("@/modules/orders/server");
    await orders.becomeCustomer(userId, "req");
    const [c] = await sql<{ id: string }[]>`select id from identity.customers where user_id = ${userId}`;
    return { userId, platformRoles: [], memberships: [], driverId: null, customerId: c!.id, mfaVerifiedAt: null };
  };
  const pay = async (reference: string) => {
    const [intent] = await sql<{ ref: string; amount: bigint }[]>`
      select i.provider_reference as ref, i.amount_minor as amount from finance.payment_intents i
      join logistics.deliveries d on d.id = i.delivery_id where d.reference = ${reference} order by i.created_at desc limit 1`;
    const chargeId = txId();
    paystack.txRef.set(String(chargeId), intent!.ref);
    const body = JSON.stringify({ event: "charge.success", data: { id: chargeId, reference: intent!.ref, amount: Number(intent!.amount), currency: "NGN", fees: 1500, paid_at: new Date().toISOString() } });
    expect((await logistics.handlePaystackWebhook(body, sign(body), "req")).status).toBe(200);
    return intent!;
  };

  beforeAll(async () => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
    vi.stubEnv("PAYSTACK_SECRET_KEY", SECRET);
    vi.stubEnv("PAYSTACK_PUBLIC_KEY", "pk_test_quickreach_sends_test");
    vi.stubGlobal("fetch", fakeFetch);
    logistics = await import("@/modules/logistics/server");
    payments = await import("@/modules/payments/server");
    sql = (await import("@/platform/db")).db();
    const seeded = await sql`select 1 from org.organizations where slug = 'amala-spot'`;
    if (seeded.length === 0) await sql`select tests.seed()`;
    const [city] = await sql<{ id: string }[]>`select id from geo.cities where slug = 'ibadan'`;
    ibadanId = city!.id;
    const geo = await import("@/modules/geo/server");
    const pricing = await import("@/modules/pricing/server");
    await geo.setDeliveryArea(admin, ibadanId, { latitude: 7.3775, longitude: 3.947, radiusKm: 25 }, "req");
    await pricing.savePriceSettings(admin, ibadanId, { baseFeeMinor: 50_000n, perKmMinor: 15_000n, minimumMinor: 100_000n, maximumMinor: null, expressSurchargeMinor: null, largeSurchargeMinor: null, bulkySurchargeMinor: null }, "req");
    await geo.setCityStatus(admin, ibadanId, "pilot", "req").catch(() => undefined);
    await sql`update logistics.deliveries set status = 'cancelled' where status = 'searching_for_driver'`;
    sender = await makeCustomer();
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("prices from pin to pin and refuses pins outside the area", async () => {
    const quote = await logistics.quotePersonalDelivery(sender, send(), "req");
    expect(BigInt(quote.total.amount_minor)).toBeGreaterThanOrEqual(100_000n);
    await expect(logistics.quotePersonalDelivery(sender, send({ pickupLatitude: 6.5244, pickupLongitude: 3.3792 }), "req")).rejects.toThrow(/doesn't collect from there/);
    await expect(logistics.quotePersonalDelivery(sender, send({ latitude: 6.5244, longitude: 3.3792 }), "req")).rejects.toThrow(/outside the area/);
    await expect(logistics.quotePersonalDelivery(sender, send({ latitude: 7.4352, longitude: 3.9133 }), "req")).rejects.toThrow(/same place/);
    const business: Actor = { ...sender, customerId: null };
    await expect(logistics.quotePersonalDelivery(business, send(), "req")).rejects.toThrow();
  });

  it("waits for payment, then goes to riders; the receiver gets a text naming the sender", async () => {
    const quote = await logistics.quotePersonalDelivery(sender, send(), "req");
    await expect(logistics.createPersonalDelivery(sender, quote.quoteId, send({ latitude: 7.39 }), "req")).rejects.toThrow(/addresses changed/);
    const { reference, checkoutUrl } = await logistics.createPersonalDelivery(sender, quote.quoteId, send(), "req");
    expect(checkoutUrl).toContain("checkout.paystack.com/QRP-");
    expect((await logistics.createPersonalDelivery(sender, quote.quoteId, send(), "req")).reference).toBe(reference); // pressing twice
    expect((await logistics.getMySend(sender, reference)).status).toBe("pending");

    await pay(reference);
    const detail = await logistics.getMySend(sender, reference);
    expect(detail.status).toBe("searching_for_driver");
    expect(detail.payment.status).toBe("paid");
    expect(detail.pickupCode).toMatch(/^\d{4}$/);
    // The receiver may not have Doorly: the sender gets their code to pass on.
    expect(detail.dropoffCode).toMatch(/^\d{4}$/);
    expect(detail.dropoffCode).not.toBe(detail.pickupCode);
    const [text] = await sql<{ n: number }[]>`
      select count(*)::int as n from engagement.notifications
      where template_code = 'delivery.customer_on_the_way' and recipient_phone_e164 = '+2348059993333'
        and variables ->> 'deliveryId' = ${detail.id}`;
    expect(text?.n).toBe(1);

    // Riders see the sender's name, not a business.
    const fleet = await import("@/modules/fleet/server");
    const riderUser = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at) values (${riderUser}, ${`srider-${riderUser.slice(0, 8)}@example.com`}, now())`;
    await fleet.applyAsRider(riderUser, { phone: `+23482${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`, cityId: ibadanId, vehicleType: "motorcycle", plateNumber: `SP${riderUser.slice(0, 6).toUpperCase()}`, make: null, model: null, color: "Green" }, "req");
    const [driver] = await sql<{ id: string }[]>`select id from fleet.drivers where user_id = ${riderUser}`;
    await sql`update fleet.drivers set profile_photo_path = ${driver!.id + "/profile-fixture.jpg"} where id = ${driver!.id}`;
    await fleet.reviewRider(admin, driver!.id, { decision: "approve", note: null, checkedInPerson: true }, "req");
    const rider: Actor = { userId: riderUser, platformRoles: [], memberships: [], driverId: driver!.id, customerId: null, mfaVerifiedAt: null };
    await logistics.setRiderOnline(rider, true, "req");
    const job = (await logistics.getRiderDashboard(rider)).openJobs.find((j) => j.reference === reference);
    expect(job?.businessName).toBe("Ade Sender (personal send)");
    // The sender can see free riders and ask this one; nobody else can for this send.
    // The app looks by itself for the first minute; after that the sender can choose a rider.
    expect((await logistics.ridersToChoose(sender, reference)).canChoose).toBe(false);
    await sql`update logistics.deliveries set status_changed_at = now() - interval '61 seconds' where reference = ${reference}`;
    expect((await logistics.ridersToChoose(sender, reference)).riders.map((r) => r.driverId)).toContain(driver!.id);
    await logistics.requestRider(sender, reference, driver!.id, "req");
    expect((await logistics.getRiderDashboard(rider)).openJobs.find((j) => j.reference === reference)?.requestedUntil).toBeInstanceOf(Date);
    await logistics.acceptJob(rider, reference, "req");
    await logistics.arriveAtPickup(rider, reference, "req");
    await logistics.confirmPickup(rider, reference, detail.pickupCode!, "req");
    await logistics.confirmDropoff(rider, reference, detail.dropoffCode!, "req");
    await logistics.setRiderOnline(rider, false, "req");
    expect((await logistics.getMySend(sender, reference)).status).toBe("delivered");
    const tracking = await logistics.getTrackingView(detail.trackingToken);
    expect(tracking?.businessName).toBe("Ade Sender");

    // The sender can rate the rider on a completed personal send, once only.
    const reviews = await import("@/modules/reviews/server");
    const ratingBefore = await reviews.sendRatingState(sender, reference);
    expect(ratingBefore.canRate).toBe(true);
    expect(ratingBefore.riderRating).toBeNull();
    expect(ratingBefore.riderName).toBeTruthy();
    await sql`
      insert into engagement.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
      values (${rider.userId}, ${`https://push.example.test/${crypto.randomUUID()}`},
              'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', 'AAAAAAAAAAAAAAAAAAA=', 'test')
    `;
    await reviews.rateSend(sender, reference, { riderRating: 5, comment: "Quick and careful delivery." }, "req");
    expect((await reviews.sendRatingState(sender, reference)).riderRating).toBe(5);
    const ratingNotice = await sql<{ title: string; body: string }[]>`
      select variables->>'title' as title, variables->>'body' as body
      from engagement.notifications
      where recipient_user_id = ${rider.userId} and template_code = 'review.rider_rated'
      order by created_at desc limit 1
    `;
    expect(ratingNotice[0]?.title).toBe("You received a new rating");
    expect(ratingNotice[0]?.body).toContain("5 out of 5 stars");
    // Repeated submission cannot replace the original rating.
    await reviews.rateSend(sender, reference, { riderRating: 2, comment: "Changed my mind." }, "req");
    expect((await reviews.sendRatingState(sender, reference)).riderRating).toBe(5);
    const stranger = await makeCustomer();
    await expect(reviews.sendRatingState(stranger, reference)).rejects.toThrow();

  });

  it("refunds in full when the sender cancels before pickup, and keeps sends private", async () => {
    const quote = await logistics.quotePersonalDelivery(sender, send(), "req");
    const { reference } = await logistics.createPersonalDelivery(sender, quote.quoteId, send(), "req");
    const intent = await pay(reference);
    const stranger = await makeCustomer();
    await expect(logistics.getMySend(stranger, reference)).rejects.toThrow();
    await expect(logistics.cancelMySend(stranger, reference, "req")).rejects.toThrow();
    expect(await logistics.listMySends(stranger)).toHaveLength(0);

    const before = paystack.refunds;
    await logistics.cancelMySend(sender, reference, "req");
    expect(paystack.refunds).toBe(before + 1);
    expect((await logistics.getMySend(sender, reference)).payment.status).toBe("refund_pending");
    const done = JSON.stringify({ event: "refund.processed", data: { id: txId(), transaction_reference: intent.ref, amount: Number(intent.amount) } });
    expect((await logistics.handlePaystackWebhook(done, sign(done), "req")).status).toBe(200);
    expect((await logistics.getMySend(sender, reference)).payment.status).toBe("refunded");
    expect((await logistics.listMySends(sender)).map((s) => s.reference)).toContain(reference);
  });

  it("records and fully refunds a payment that arrives after an unpaid send was cancelled", async () => {
    const quote = await logistics.quotePersonalDelivery(sender, send(), "req");
    const { reference } = await logistics.createPersonalDelivery(sender, quote.quoteId, send(), "req");
    const before = paystack.refunds;
    await logistics.cancelMySend(sender, reference, "req");
    expect(paystack.refunds).toBe(before); // nothing paid yet, nothing to refund
    const [cancelled] = await sql<{ status: string }[]>`
      select i.status from finance.payment_intents i join logistics.deliveries d on d.id = i.delivery_id where d.reference = ${reference}`;
    expect(cancelled!.status).toBe("cancelled");

    // The sender still had Paystack's page open and paid on it: the money is recorded and goes straight back.
    const intent = await pay(reference);
    expect(paystack.refunds).toBe(before + 1);
    const view = await logistics.getMySend(sender, reference);
    expect(view.status).toBe("cancelled"); // never offered to riders
    expect(view.payment.status).toBe("refund_pending");
    const [offers] = await sql<{ n: number }[]>`
      select count(*)::int as n from logistics.delivery_assignments a join logistics.deliveries d on d.id = a.delivery_id where d.reference = ${reference}`;
    expect(offers!.n).toBe(0);
    const again = JSON.stringify({ event: "charge.success", data: { id: txId(), reference: intent.ref, amount: Number(intent.amount), currency: "NGN", fees: 1500, paid_at: new Date().toISOString() } });
    expect((await logistics.handlePaystackWebhook(again, sign(again), "req")).status).toBe(200); // a repeat changes nothing
    expect(paystack.refunds).toBe(before + 1);

    const done = JSON.stringify({ event: "refund.processed", data: { id: txId(), transaction_reference: intent.ref, amount: Number(intent.amount) } });
    expect((await logistics.handlePaystackWebhook(done, sign(done), "req")).status).toBe(200);
    expect((await logistics.getMySend(sender, reference)).payment.status).toBe("refunded");
    const [unbalanced] = await sql<{ n: number }[]>`
      select count(*)::int as n from (select journal_id from finance.ledger_entries group by journal_id having sum(amount_minor) <> 0) x`;
    expect(unbalanced!.n).toBe(0);
  });

  it("refunds the extra payment in full when a send is paid on two checkout pages", async () => {
    const quote = await logistics.quotePersonalDelivery(sender, send(), "req");
    const { reference } = await logistics.createPersonalDelivery(sender, quote.quoteId, send(), "req");
    const intents = async () => sql<{ ref: string; amount: bigint; status: string }[]>`
      select i.provider_reference as ref, i.amount_minor as amount, i.status from finance.payment_intents i
      join logistics.deliveries d on d.id = i.delivery_id where d.reference = ${reference} order by i.created_at`;
    // The first page is about to expire, so tapping Pay again opens a second one; both stay payable at Paystack.
    await sql`update finance.payment_intents i set expires_at = now() + interval '1 minute' from logistics.deliveries d where d.id = i.delivery_id and d.reference = ${reference}`;
    await logistics.payForSend(sender, reference, "req");
    const [first, second] = await intents();
    expect(second).toBeDefined();
    const charge = (i: { ref: string; amount: bigint }) =>
      JSON.stringify({ event: "charge.success", data: { id: txId(), reference: i.ref, amount: Number(i.amount), currency: "NGN", fees: 1500, paid_at: new Date().toISOString() } });

    const before = paystack.refunds;
    const paidSecond = charge(second!);
    expect((await logistics.handlePaystackWebhook(paidSecond, sign(paidSecond), "req")).status).toBe(200);
    expect((await logistics.getMySend(sender, reference)).status).toBe("searching_for_driver");
    const paidFirst = charge(first!); // the old tab, paid as well
    expect((await logistics.handlePaystackWebhook(paidFirst, sign(paidFirst), "req")).status).toBe(200);
    expect(paystack.refunds).toBe(before + 1); // the extra payment goes straight back
    expect((await logistics.handlePaystackWebhook(paidFirst, sign(paidFirst), "req")).status).toBe(200); // replay: nothing new
    expect(paystack.refunds).toBe(before + 1);

    const after = await intents();
    expect(after.map((i) => i.status)).toEqual(["cancelled", "successful"]);
    const view = await logistics.getMySend(sender, reference);
    expect(view.status).toBe("searching_for_driver"); // the send carries on as paid
    expect(view.payment.status).toBe("paid");

    const returned = JSON.stringify({ event: "refund.processed", data: { id: txId(), transaction_reference: first!.ref, amount: Number(first!.amount) } });
    expect((await logistics.handlePaystackWebhook(returned, sign(returned), "req")).status).toBe(200);
    const [dup] = await sql<{ status: string }[]>`
      select r.status from finance.refunds r join finance.payment_intents i on i.id = r.payment_intent_id where i.provider_reference = ${first!.ref}`;
    expect(dup!.status).toBe("succeeded");
    expect((await logistics.getMySend(sender, reference)).payment.status).toBe("paid");
    const [held] = await sql<{ balance: bigint }[]>`
      select coalesce(sum(e.amount_minor), 0)::bigint as balance from finance.ledger_entries e
      join finance.ledger_accounts a on a.id = e.account_id
      join finance.ledger_journals j on j.id = e.journal_id
      where a.purpose = 'duplicate_payments_held' and j.reference_id in (
        select i.id from finance.payment_intents i where i.provider_reference = ${first!.ref}
        union select r.id from finance.refunds r join finance.payment_intents i on i.id = r.payment_intent_id where i.provider_reference = ${first!.ref})`;
    expect(held!.balance).toBe(0n); // held, then returned: nothing left over
    const [unbalanced] = await sql<{ n: number }[]>`
      select count(*)::int as n from (select journal_id from finance.ledger_entries group by journal_id having sum(amount_minor) <> 0) x`;
    expect(unbalanced!.n).toBe(0);
  });

  const cancelPaidSend = async () => {
    const quote = await logistics.quotePersonalDelivery(sender, send(), "req");
    const { reference } = await logistics.createPersonalDelivery(sender, quote.quoteId, send(), "req");
    const intent = await pay(reference);
    await logistics.cancelMySend(sender, reference, "req");
    const refundRow = async () => (await sql<{ id: string; status: string; provider_status: string | null; attempts: number; provider_reference: string | null; failure_reason: string | null }[]>`
      select r.id, r.status, r.provider_status, r.attempts, r.provider_reference, r.failure_reason
      from finance.refunds r join finance.payment_intents i on i.id = r.payment_intent_id where i.provider_reference = ${intent.ref}`)[0]!;
    return { reference, intent, refundRow };
  };
  const withPaystack = async <T,>(settings: Partial<Pick<typeof paystack, "refuseRefunds" | "refundAnswer" | "createdAnyway">>, run: () => Promise<T>): Promise<T> => {
    Object.assign(paystack, settings);
    try {
      return await run();
    } finally {
      Object.assign(paystack, { refuseRefunds: false, refundAnswer: "ok", createdAnyway: false });
    }
  };
  const ageAttempt = (refundId: string, minutes: number) =>
    sql`update finance.refunds set last_attempt_at = now() - make_interval(mins => ${minutes}), provider_checked_at = null where id = ${refundId}`;

  it("sends every refund with our own reference and records Paystack's id", async () => {
    const { intent, refundRow } = await cancelPaidSend();
    const row = await refundRow();
    expect(row).toMatchObject({ status: "processing", provider_status: "pending", attempts: 1 });
    expect(row.provider_reference).toBe(`rf_${row.id.replaceAll("-", "")}_1`);
    expect(paystackRefundsFor(intent.ref)[0]!.reference).toBe(row.provider_reference);
  });

  it("finds a refund Paystack created despite no clear answer, and never lets it be retried", async () => {
    for (const answer of ["timeout", "server_error"] as const) {
      const { reference, intent, refundRow } = await withPaystack({ refundAnswer: answer, createdAnyway: true }, cancelPaidSend);
      const row = await refundRow();
      expect(row).toMatchObject({ status: "requested", provider_status: "unconfirmed" }); // may still go through: not failed
      expect((await payments.listFailedRefunds(admin)).map((r) => r.forReference)).not.toContain(reference);
      await expect(payments.retryFailedRefund(admin, row.id, "Customer chased", "req")).rejects.toThrow(/nothing to retry/);
      // The scheduled check (or an admin's "Check with Paystack") finds it by our reference.
      await ageAttempt(row.id, 15);
      expect(await payments.reconcileStaleRefunds("req", 50)).toBeGreaterThan(0);
      expect(await refundRow()).toMatchObject({ status: "processing", provider_status: "pending" });
      expect((await payments.listRefundsAwaitingConfirmation(admin)).map((r) => r.forReference)).toContain(reference);
      // Paystack finishes it: recorded exactly once, ledger included.
      paystackRefundsFor(intent.ref)[0]!.status = "processed";
      const result = await payments.checkRefundWithProvider(admin, row.id, "req");
      expect(result).toMatchObject({ status: "succeeded", providerStatus: "processed" });
      expect((await logistics.getMySend(sender, reference)).payment.status).toBe("refunded");
      const done = JSON.stringify({ event: "refund.processed", data: { id: paystackRefundsFor(intent.ref)[0]!.id, transaction_reference: intent.ref, amount: Number(intent.amount) } });
      expect((await logistics.handlePaystackWebhook(done, sign(done), "req")).status).toBe(200); // the webhook arriving later changes nothing
      expect(paystackRefundsFor(intent.ref)).toHaveLength(1); // only ever one refund at Paystack
    }
    await expect(payments.checkRefundWithProvider(sender, (await sql<{ id: string }[]>`select id from finance.refunds limit 1`)[0]!.id, "req")).rejects.toThrow();
  });

  it("marks a refund failed only when Paystack has no record of it after the grace period, then retries it with a reason", async () => {
    const { reference, intent, refundRow } = await withPaystack({ refundAnswer: "timeout", createdAnyway: false }, cancelPaidSend);
    const row = await refundRow();
    await ageAttempt(row.id, 15); // too soon to conclude anything
    await payments.reconcileStaleRefunds("req", 50);
    expect((await refundRow()).status).toBe("requested");
    await ageAttempt(row.id, payments.UNCONFIRMED_GRACE_MINUTES + 5);
    await payments.reconcileStaleRefunds("req", 50);
    const failed = await refundRow();
    expect(failed).toMatchObject({ status: "failed", provider_status: "not_found" });
    expect(failed.failure_reason).toMatch(/no record/);
    const listed = (await payments.listFailedRefunds(admin)).find((r) => r.id === row.id);
    expect(listed).toMatchObject({ forReference: reference, paymentReference: intent.ref, attempts: 1, providerStatus: "not_found" });

    await expect(payments.retryFailedRefund(admin, row.id, "", "req")).rejects.toThrow(/Say why/); // a reason is required
    await expect(payments.retryFailedRefund(sender, row.id, "Please", "req")).rejects.toThrow();
    await expect(payments.retryFailedRefund({ ...admin, mfaVerifiedAt: null }, row.id, "Retrying", "req")).rejects.toThrow(); // fresh two-step sign-in
    expect(await payments.retryFailedRefund(admin, row.id, "Paystack never got it", "req")).toBe("sent");
    const retried = await refundRow();
    expect(retried).toMatchObject({ status: "processing", attempts: 2 });
    expect(retried.provider_reference).toBe(`rf_${row.id.replaceAll("-", "")}_2`); // a fresh reference per attempt
    const [audit] = await sql<{ actor_id: string; reason: string }[]>`select actor_id, reason from platform.audit_log where action = 'payment.refund_retried' and resource_id = ${row.id}`;
    expect(audit).toMatchObject({ actor_id: admin.userId, reason: "Paystack never got it" });
    await expect(payments.retryFailedRefund(admin, row.id, "Again", "req")).rejects.toThrow(/nothing to retry/); // no double sending
    expect(paystackRefundsFor(intent.ref)).toHaveLength(1);
  });

  it("refuses a retry while Paystack shows a refund for the payment still in progress", async () => {
    const { intent, refundRow } = await cancelPaidSend(); // Paystack has a pending refund
    const row = await refundRow();
    // Our record says failed (for example a stale failure report), but Paystack is still working on it.
    const failed = JSON.stringify({ event: "refund.failed", data: { id: txId(), transaction_reference: intent.ref, amount: Number(intent.amount) } });
    await logistics.handlePaystackWebhook(failed, sign(failed), "req");
    await sql`update finance.refunds set provider_refund_id = null where id = ${row.id}`; // even without its id
    await sql`update finance.refunds set provider_reference = null where id = ${row.id}`;
    expect((await refundRow()).status).toBe("failed");
    await expect(payments.retryFailedRefund(admin, row.id, "Customer chased", "req")).rejects.toThrow(/in progress|nothing to retry/);
    expect(paystackRefundsFor(intent.ref)).toHaveLength(1);
    expect((await refundRow()).status).not.toBe("requested");
  });

  it("keeps a refund Paystack needs help with (needs-attention) in progress, never retried", async () => {
    const { intent, refundRow } = await cancelPaidSend();
    const row = await refundRow();
    paystackRefundsFor(intent.ref)[0]!.status = "needs-attention";
    expect(await payments.checkRefundWithProvider(admin, row.id, "req")).toMatchObject({ status: "processing", providerStatus: "needs-attention" });
    await expect(payments.retryFailedRefund(admin, row.id, "Retry", "req")).rejects.toThrow(/nothing to retry/);
  });

  it("retries a refund Paystack clearly refused, and an unclear answer to the retry isn't marked failed again", async () => {
    const { intent, refundRow } = await withPaystack({ refuseRefunds: true }, cancelPaidSend);
    const row = await refundRow();
    expect(row).toMatchObject({ status: "failed", provider_status: "refused" });
    expect(row.failure_reason).toMatch(/Refund could not be processed/);
    expect(await withPaystack({ refuseRefunds: true }, () => payments.retryFailedRefund(admin, row.id, "Bank was offline", "req"))).toBe("failed");
    expect(await withPaystack({ refundAnswer: "timeout" }, () => payments.retryFailedRefund(admin, row.id, "Trying once more", "req"))).toBe("unconfirmed");
    expect((await refundRow()).status).toBe("requested");
    await expect(payments.retryFailedRefund(admin, row.id, "And again", "req")).rejects.toThrow(/nothing to retry/);
    expect(paystackRefundsFor(intent.ref)).toHaveLength(0);
  });

  it("tells the customer once when their refund completes or fails", async () => {
    await sql`
      insert into engagement.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
      values (${sender.userId}, ${`https://push.example.test/${crypto.randomUUID()}`},
              'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', 'AAAAAAAAAAAAAAAAAAA=', 'test')`;
    const notices = async (template: string, reference: string) => sql<{ body: string; url: string }[]>`
      select variables->>'body' as body, variables->>'url' as url from engagement.notifications
      where recipient_user_id = ${sender.userId} and template_code = ${template} and variables->>'body' like ${`%${reference}%`}`;

    const { reference, intent, refundRow } = await cancelPaidSend();
    expect(await notices("refund.completed", reference)).toHaveLength(0); // sent, not confirmed yet
    const id = paystackRefundsFor(intent.ref)[0]!.id;
    const done = JSON.stringify({ event: "refund.processed", data: { id, transaction_reference: intent.ref, amount: Number(intent.amount) } });
    await logistics.handlePaystackWebhook(done, sign(done), "req");
    const again = JSON.stringify({ event: "refund.processed", data: { id, transaction_reference: intent.ref, amount: Number(intent.amount) }, extra: 1 });
    await logistics.handlePaystackWebhook(again, sign(again), "req"); // a repeat report changes nothing
    expect((await refundRow()).status).toBe("succeeded");
    const completed = await notices("refund.completed", reference);
    expect(completed).toHaveLength(1);
    expect(completed[0]!.url).toBe(`/send/${reference}`);
    expect(await notices("refund.failed", reference)).toHaveLength(0);

    const refused = await withPaystack({ refuseRefunds: true }, cancelPaidSend);
    expect((await refused.refundRow()).status).toBe("failed");
    expect(await notices("refund.failed", refused.reference)).toHaveLength(1);
    expect(await notices("refund.completed", refused.reference)).toHaveLength(0);
  });

  it("lets staff refund a collected send after review, charging the rider once Paystack confirms", async () => {
    const support = await import("@/modules/support/server");
    const fleet = await import("@/modules/fleet/server");
    const quote = await logistics.quotePersonalDelivery(sender, send(), "req");
    const { reference } = await logistics.createPersonalDelivery(sender, quote.quoteId, send(), "req");
    const intent = await pay(reference);
    const detail = await logistics.getMySend(sender, reference);

    // Before pickup: no review (the delivery is cancelled instead).
    const early = await support.openTicket(sender.userId, { topic: "delivery_issue", message: "Where is my rider?", reference }, "req");
    expect((await payments.getSendRefundContext(admin, early.reference))?.eligible).toBe(false);
    await expect(payments.decideSendRefund(admin, early.reference, { decision: "approve", amount: "500", costBearer: "platform", reason: "Too early" }, "req")).rejects.toThrow(/hasn't collected/);

    const riderUser = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at) values (${riderUser}, ${`rrider-${riderUser.slice(0, 8)}@example.com`}, now())`;
    await fleet.applyAsRider(riderUser, { phone: `+23483${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`, cityId: ibadanId, vehicleType: "motorcycle", plateNumber: `RR${riderUser.slice(0, 6).toUpperCase()}`, make: null, model: null, color: "Green" }, "req");
    const [driver] = await sql<{ id: string }[]>`select id from fleet.drivers where user_id = ${riderUser}`;
    await sql`update fleet.drivers set profile_photo_path = ${driver!.id + "/profile-fixture.jpg"} where id = ${driver!.id}`;
    await fleet.reviewRider(admin, driver!.id, { decision: "approve", note: null, checkedInPerson: true }, "req");
    const rider: Actor = { userId: riderUser, platformRoles: [], memberships: [], driverId: driver!.id, customerId: null, mfaVerifiedAt: null };
    await logistics.setRiderOnline(rider, true, "req");
    await logistics.acceptJob(rider, reference, "req");
    await logistics.arriveAtPickup(rider, reference, "req");
    await logistics.confirmPickup(rider, reference, detail.pickupCode!, "req");
    await logistics.confirmDropoff(rider, reference, detail.dropoffCode!, "req");
    await logistics.setRiderOnline(rider, false, "req");

    const owed = async () => {
      const [row] = await sql<{ balance: bigint }[]>`
        select b.balance_minor as balance from finance.account_balances b join finance.ledger_accounts a on a.id = b.account_id
        where a.owner_type = 'driver' and a.owner_id = ${driver!.id} and a.purpose = 'earnings_payable'`;
      return -(row?.balance ?? 0n);
    };
    const earned = await owed();
    expect(earned).toBeGreaterThan(0n);

    const ticket = await support.openTicket(sender.userId, { topic: "delivery_issue", message: "The charger arrived broken.", reference }, "req");
    const context = await payments.getSendRefundContext(admin, ticket.reference);
    expect(context).toMatchObject({ eligible: true, canReview: true, deliveryStatus: "delivered", riderOwedMinor: earned.toString() });
    expect(await payments.getPostHandoffRefundContext(admin, ticket.reference)).toBeNull(); // not a shop order
    // Needs refund permission with fresh MFA, a reason, and no more than was paid.
    await expect(payments.decideSendRefund({ ...admin, platformRoles: [{ role: "ops_agent", cityIds: null }] }, ticket.reference, { decision: "approve", amount: "500", costBearer: "rider", reason: "Broken item" }, "req")).rejects.toThrow();
    await expect(payments.decideSendRefund({ ...admin, mfaVerifiedAt: new Date(Date.now() - 60 * 60_000) }, ticket.reference, { decision: "approve", amount: "500", costBearer: "rider", reason: "Broken item" }, "req")).rejects.toThrow(/authenticator/);
    await expect(payments.decideSendRefund(admin, ticket.reference, { decision: "approve", amount: "500", costBearer: "rider", reason: " " }, "req")).rejects.toThrow(/reason/);
    await expect(payments.decideSendRefund(admin, ticket.reference, { decision: "approve", amount: String(Number(intent.amount) / 100 + 1), costBearer: "rider", reason: "Broken item" }, "req")).rejects.toThrow(/exceeds/);

    const before = paystackRefundsFor(intent.ref).length;
    expect(await payments.decideSendRefund(admin, ticket.reference, { decision: "approve", amount: "500", costBearer: "rider", reason: "Rider dropped the package" }, "req_send_review"))
      .toEqual({ decision: "approved", refundStatus: "processing" });
    expect(paystackRefundsFor(intent.ref)).toHaveLength(before + 1);
    await expect(payments.decideSendRefund(admin, ticket.reference, { decision: "approve", amount: "500", costBearer: "rider", reason: "Again" }, "req")).rejects.toThrow(/already/);
    expect(await owed()).toBe(earned); // nothing taken until Paystack confirms

    const id = paystackRefundsFor(intent.ref)[0]!.id;
    const done = JSON.stringify({ event: "refund.processed", data: { id, transaction_reference: intent.ref, amount: 50_000 } });
    expect((await logistics.handlePaystackWebhook(done, sign(done), "req")).status).toBe(200);
    expect((await logistics.handlePaystackWebhook(done, sign(done), "req")).status).toBe(200); // a repeat changes nothing
    expect(await owed()).toBe(earned - 50_000n);
    const [refund] = await sql<{ status: string; cost_bearer: string; driver_id: string }[]>`
      select r.status, r.cost_bearer, r.driver_id from finance.refunds r where r.payment_intent_id = (select id from finance.payment_intents where provider_reference = ${intent.ref})`;
    expect(refund).toMatchObject({ status: "succeeded", cost_bearer: "rider", driver_id: driver!.id });
    const [journal] = await sql<{ n: number }[]>`select count(*)::int as n from finance.ledger_journals where kind = 'post_handoff_rider_refund' and reference_id in (select id from finance.refunds where driver_id = ${driver!.id})`;
    expect(journal!.n).toBe(1);
    const decided = await payments.getSendRefundContext(admin, ticket.reference);
    expect(decided?.decision).toMatchObject({ status: "approved", costBearer: "rider", refundStatus: "succeeded" });
    const [audit] = await sql<{ n: number }[]>`select count(*)::int as n from platform.audit_log where action = 'refund.send_review_approved' and actor_id = ${admin.userId}`;
    expect(audit!.n).toBeGreaterThanOrEqual(1);
  });

  it("lets staff hide an abusive rider review (with a reason) so it stops counting, and restore it", async () => {
    const reviews = await import("@/modules/reviews/server");
    const [row] = await sql<{ id: string; driver_id: string; user_id: string }[]>`
      select r.id, r.driver_id, d.user_id from engagement.reviews r join fleet.drivers d on d.id = r.driver_id
      where r.comment = 'Quick and careful delivery.' and r.status = 'published' order by r.created_at desc limit 1`;
    const rider: Actor = { userId: row!.user_id, platformRoles: [], memberships: [], driverId: row!.driver_id, customerId: null, mfaVerifiedAt: null };
    const before = await reviews.getMyRiderReviews(rider);
    expect((await reviews.listReviewsForStaff(admin, "recent")).map((r) => r.id)).toContain(row!.id);
    await expect(reviews.setReviewHidden(admin, row!.id, true, "req", "")).rejects.toThrow(/reason/);
    const agent: Actor = { ...admin, platformRoles: [{ role: "ops_agent", cityIds: null }] };
    await expect(reviews.setReviewHidden(agent, row!.id, true, "req", "Abusive language")).rejects.toThrow();
    await expect(reviews.listReviewsForStaff(sender, "recent")).rejects.toThrow();
    await reviews.setReviewHidden(admin, row!.id, true, "req", "Wrong rider, customer confirmed");
    expect((await reviews.getMyRiderReviews(rider)).count).toBe(before.count - 1);
    expect((await reviews.listReviewsForStaff(admin, "hidden")).map((r) => r.id)).toContain(row!.id);
    const [audit] = await sql<{ reason: string }[]>`select reason from platform.audit_log where action = 'review.hidden' and resource_id = ${row!.id}`;
    expect(audit?.reason).toBe("Wrong rider, customer confirmed");
    await reviews.setReviewHidden(admin, row!.id, false, "req", "Hidden by mistake");
    expect((await reviews.getMyRiderReviews(rider)).count).toBe(before.count);
  });

  it("records card disputes from Paystack and lists them for admins only", async () => {
    const quote = await logistics.quotePersonalDelivery(sender, send(), "req");
    const { reference } = await logistics.createPersonalDelivery(sender, quote.quoteId, send(), "req");
    const intent = await pay(reference);
    const disputeId = txId();
    const event = (type: string, extra: Record<string, unknown>) =>
      JSON.stringify({ event: type, data: { id: disputeId, refund_amount: Number(intent.amount), currency: "NGN", transaction: { reference: intent.ref, amount: Number(intent.amount) }, ...extra } });
    const opened = event("charge.dispute.create", { status: "awaiting-merchant-feedback", resolution: null });
    expect((await logistics.handlePaystackWebhook(opened, sign(opened), "req")).status).toBe(200);
    let mine = (await payments.listCardDisputes(admin)).find((d) => d.disputeId === String(disputeId));
    expect(mine).toMatchObject({ lastEvent: "opened", forReference: reference, kind: "delivery", resolution: null });
    expect(mine!.amount!.amount_minor).toBe(intent.amount.toString());
    await expect(payments.listCardDisputes(sender)).rejects.toThrow();

    const resolved = event("charge.dispute.resolve", { status: "resolved", resolution: "declined" });
    expect((await logistics.handlePaystackWebhook(resolved, sign(resolved), "req")).status).toBe(200);
    mine = (await payments.listCardDisputes(admin)).find((d) => d.disputeId === String(disputeId));
    expect(mine).toMatchObject({ lastEvent: "resolved", resolution: "declined" });
    // Nothing about the payment or the send changes on its own.
    expect((await logistics.getMySend(sender, reference)).payment.status).toBe("paid");

    const stranger = JSON.stringify({ event: "charge.dispute.create", data: { id: txId(), transaction: { reference: "NOT-OURS" } } });
    expect((await logistics.handlePaystackWebhook(stranger, sign(stranger), "req")).status).toBe(200); // acknowledged, ignored
  });

  it("lets sender and rider chat, but stops one person flooding the chat", async () => {
    const quote = await logistics.quotePersonalDelivery(sender, send(), "req");
    const { reference } = await logistics.createPersonalDelivery(sender, quote.quoteId, send(), "req");
    await pay(reference);
    const fleet = await import("@/modules/fleet/server");
    const riderUser = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at) values (${riderUser}, ${`chat-${riderUser.slice(0, 8)}@example.com`}, now())`;
    await fleet.applyAsRider(riderUser, { phone: `+23482${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`, cityId: ibadanId, vehicleType: "motorcycle", plateNumber: `CH${riderUser.slice(0, 6).toUpperCase()}`, make: null, model: null, color: "Red" }, "req");
    const [driver] = await sql<{ id: string }[]>`select id from fleet.drivers where user_id = ${riderUser}`;
    await sql`update fleet.drivers set profile_photo_path = ${driver!.id + "/profile-fixture.jpg"} where id = ${driver!.id}`;
    await fleet.reviewRider(admin, driver!.id, { decision: "approve", note: null, checkedInPerson: true }, "req");
    const rider: Actor = { userId: riderUser, platformRoles: [], memberships: [], driverId: driver!.id, customerId: null, mfaVerifiedAt: null };
    await logistics.setRiderOnline(rider, true, "req");
    try {
      await logistics.acceptJob(rider, reference, "req");
      for (let i = 0; i < logistics.CHAT_MESSAGES_PER_MINUTE; i++) await logistics.sendDeliveryChatMessage(sender, reference, `Message ${i + 1}`, "req");
      await expect(logistics.sendDeliveryChatMessage(sender, reference, "One too many", "req")).rejects.toThrow(/very fast/);
      // The limit is per person: the rider can still reply.
      await expect(logistics.sendDeliveryChatMessage(rider, reference, "On my way", "req")).resolves.toMatchObject({ body: "On my way" });
      // A minute later the sender can write again.
      await sql`update logistics.delivery_chat_messages m set created_at = m.created_at - interval '2 minutes'
                from logistics.deliveries d where d.id = m.delivery_id and d.reference = ${reference} and m.sender_user_id = ${sender.userId}`;
      await expect(logistics.sendDeliveryChatMessage(sender, reference, "Thanks!", "req")).resolves.toMatchObject({ body: "Thanks!" });
    } finally {
      await logistics.setRiderOnline(rider, false, "req").catch(() => undefined);
    }
  });

  it("can't be sent without online payment", async () => {
    vi.stubEnv("PAYSTACK_SECRET_KEY", "");
    try {
      const quote = await logistics.quotePersonalDelivery(sender, send(), "req");
      expect(quote.canPay).toBe(false);
      await expect(logistics.createPersonalDelivery(sender, quote.quoteId, send(), "req")).rejects.toThrow(/payment isn't set up/);
    } finally {
      vi.stubEnv("PAYSTACK_SECRET_KEY", SECRET);
    }
  });

  it("cancels sends never paid for after an hour", async () => {
    const quote = await logistics.quotePersonalDelivery(sender, send(), "req");
    const { reference } = await logistics.createPersonalDelivery(sender, quote.quoteId, send(), "req");
    const recent = await logistics.createPersonalDelivery(sender, (await logistics.quotePersonalDelivery(sender, send(), "req")).quoteId, send(), "req");
    await sql`update logistics.deliveries set created_at = now() - interval '2 hours' where reference = ${reference}`;
    expect(await logistics.expireUnpaidDeliveries("req")).toBeGreaterThanOrEqual(1);
    expect((await logistics.getMySend(sender, reference)).status).toBe("cancelled");
    expect((await logistics.getMySend(sender, recent.reference)).status).toBe("pending"); // still inside the hour
  });
});
