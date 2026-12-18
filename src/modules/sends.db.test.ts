import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/access";

/**
 * People sending a package to someone else, against a real database, with a
 * stand-in Paystack. Skipped without TEST_DATABASE_URL.
 */
const url = process.env.TEST_DATABASE_URL;
const SECRET = "sk_test_quickreach_sends_test";
const paystack = { refunds: 0, refuseRefunds: false, refundAnswer: "ok" as "ok" | "timeout" | "server_error" };
const txId = () => Date.now() * 1000 + Math.floor(Math.random() * 1000);
const fakeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const u = String(input);
  const json = (data: unknown) => new Response(JSON.stringify({ status: true, message: "ok", data }), { status: 200 });
  if (u.endsWith("/transaction/initialize")) {
    const body = JSON.parse(String(init?.body)) as { reference: string };
    return json({ authorization_url: `https://checkout.paystack.com/${body.reference}` });
  }
  if (u.endsWith("/refund")) {
    if (paystack.refuseRefunds) return new Response(JSON.stringify({ status: false, message: "Refund could not be processed" }), { status: 400 });
    if (paystack.refundAnswer === "timeout") throw new TypeError("fetch failed: The operation was aborted due to timeout");
    if (paystack.refundAnswer === "server_error") return new Response(JSON.stringify({ status: false, message: "Something went wrong" }), { status: 502 });
    paystack.refunds++;
    return json({ id: txId(), status: "pending" });
  }
  return new Response("not found", { status: 404 });
});
const sign = (body: string) => createHmac("sha512", SECRET).update(body).digest("hex");

describe.skipIf(!url)("sending a package (database)", () => {
  let logistics: typeof import("@/modules/logistics/server");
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
    const body = JSON.stringify({ event: "charge.success", data: { id: txId(), reference: intent!.ref, amount: Number(intent!.amount), currency: "NGN", fees: 1500, paid_at: new Date().toISOString() } });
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
    // The receiver may not have Dehlivar: the sender gets their code to pass on.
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

  it("never treats a timeout or Paystack server error as a failed refund, so it can't be retried twice", async () => {
    const payments = await import("@/modules/payments/server");
    for (const answer of ["timeout", "server_error"] as const) {
      const quote = await logistics.quotePersonalDelivery(sender, send(), "req");
      const { reference } = await logistics.createPersonalDelivery(sender, quote.quoteId, send(), "req");
      const intent = await pay(reference);
      paystack.refundAnswer = answer;
      try {
        await logistics.cancelMySend(sender, reference, "req"); // the refund request gets no clear answer
      } finally {
        paystack.refundAnswer = "ok";
      }
      const [row] = await sql<{ id: string; status: string }[]>`
        select r.id, r.status from finance.refunds r join finance.payment_intents i on i.id = r.payment_intent_id where i.provider_reference = ${intent.ref}`;
      expect(row!.status).toBe("requested"); // may still go through at Paystack: not "failed"
      expect((await payments.listFailedRefunds(admin)).map((r) => r.forReference)).not.toContain(reference);
      await expect(logistics.retryRefund(admin, row!.id, "req")).rejects.toThrow(/nothing to retry/);
      expect((await logistics.getMySend(sender, reference)).payment.status).toBe("refund_pending");
      // Paystack's webhook later settles it as usual.
      const done = JSON.stringify({ event: "refund.processed", data: { id: txId(), transaction_reference: intent.ref, amount: Number(intent.amount) } });
      expect((await logistics.handlePaystackWebhook(done, sign(done), "req")).status).toBe(200);
      expect((await logistics.getMySend(sender, reference)).payment.status).toBe("refunded");
    }
  });

  it("reports an unclear answer to an admin retry without marking it failed again", async () => {
    const quote = await logistics.quotePersonalDelivery(sender, send(), "req");
    const { reference } = await logistics.createPersonalDelivery(sender, quote.quoteId, send(), "req");
    const intent = await pay(reference);
    paystack.refuseRefunds = true; // a clear refusal: failed, retryable
    try {
      await logistics.cancelMySend(sender, reference, "req");
    } finally {
      paystack.refuseRefunds = false;
    }
    const [row] = await sql<{ id: string; status: string }[]>`
      select r.id, r.status from finance.refunds r join finance.payment_intents i on i.id = r.payment_intent_id where i.provider_reference = ${intent.ref}`;
    expect(row!.status).toBe("failed");
    paystack.refundAnswer = "timeout";
    try {
      expect(await logistics.retryRefund(admin, row!.id, "req")).toBe("unconfirmed");
    } finally {
      paystack.refundAnswer = "ok";
    }
    const [after] = await sql<{ status: string }[]>`select status from finance.refunds where id = ${row!.id}`;
    expect(after!.status).toBe("requested");
    await expect(logistics.retryRefund(admin, row!.id, "req")).rejects.toThrow(/nothing to retry/); // no second attempt
  });

  it("marks refunds Paystack reports as failed, and lets an admin retry them once", async () => {
    const quote = await logistics.quotePersonalDelivery(sender, send(), "req");
    const { reference } = await logistics.createPersonalDelivery(sender, quote.quoteId, send(), "req");
    const intent = await pay(reference);
    await logistics.cancelMySend(sender, reference, "req"); // refund sent to Paystack
    const refundRow = async () => (await sql<{ id: string; status: string }[]>`
      select r.id, r.status from finance.refunds r join finance.payment_intents i on i.id = r.payment_intent_id where i.provider_reference = ${intent.ref}`)[0]!;
    expect((await refundRow()).status).toBe("processing");

    // Paystack later says it failed: it no longer sits at "processing" forever.
    const failed = JSON.stringify({ event: "refund.failed", data: { id: txId(), transaction_reference: intent.ref, amount: Number(intent.amount) } });
    expect((await logistics.handlePaystackWebhook(failed, sign(failed), "req")).status).toBe(200);
    const { id: refundId, status } = await refundRow();
    expect(status).toBe("failed");
    const payments = await import("@/modules/payments/server");
    expect((await payments.listFailedRefunds(admin)).map((r) => r.forReference)).toContain(reference);
    await expect(payments.listFailedRefunds(sender)).rejects.toThrow();
    await expect(logistics.retryRefund(sender, refundId, "req")).rejects.toThrow();
    await expect(logistics.retryRefund({ ...admin, mfaVerifiedAt: null }, refundId, "req")).rejects.toThrow(); // fresh two-step sign-in needed

    // Paystack refuses the retry too: it stays failed and is listed again.
    paystack.refuseRefunds = true;
    try {
      expect(await logistics.retryRefund(admin, refundId, "req")).toBe("failed");
    } finally {
      paystack.refuseRefunds = false;
    }
    expect((await refundRow()).status).toBe("failed");

    const before = paystack.refunds;
    expect(await logistics.retryRefund(admin, refundId, "req")).toBe("sent");
    expect(paystack.refunds).toBe(before + 1);
    expect((await refundRow()).status).toBe("processing");
    await expect(logistics.retryRefund(admin, refundId, "req")).rejects.toThrow(/nothing to retry/); // no double sending
    expect(paystack.refunds).toBe(before + 1);
    const [audited] = await sql<{ n: number }[]>`select count(*)::int as n from platform.audit_log where action = 'payment.refund_retried' and resource_id = ${refundId}`;
    expect(audited!.n).toBe(2);

    const done = JSON.stringify({ event: "refund.processed", data: { id: txId(), transaction_reference: intent.ref, amount: Number(intent.amount) } });
    expect((await logistics.handlePaystackWebhook(done, sign(done), "req")).status).toBe(200);
    expect((await refundRow()).status).toBe("succeeded");
    expect((await logistics.getMySend(sender, reference)).payment.status).toBe("refunded");
    expect((await payments.listFailedRefunds(admin)).map((r) => r.forReference)).not.toContain(reference);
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
    const payments = await import("@/modules/payments/server");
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
