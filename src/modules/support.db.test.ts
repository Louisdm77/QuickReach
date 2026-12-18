import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/access";

/**
 * Help and support: conversations between people and Dehlivar staff, and
 * the contact details on the Help page. Skipped without TEST_DATABASE_URL.
 */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("help and support (database)", () => {
  let support: typeof import("@/modules/support/server");
  let notifications: typeof import("@/modules/notifications/server");
  let sql: import("@/platform/db").Sql;
  let userId = "";
  let otherId = "";
  const nobody = (id: string): Actor => ({ userId: id, platformRoles: [], memberships: [], driverId: null, customerId: null, mfaVerifiedAt: null });
  let staff: Actor;
  const makeUser = async (prefix: string) => {
    const id = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at) values (${id}, ${`${prefix}-${id.slice(0, 8)}@example.com`}, now())`;
    return id;
  };

  beforeAll(async () => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
    support = await import("@/modules/support/server");
    notifications = await import("@/modules/notifications/server");
    sql = (await import("@/platform/db")).db();
    userId = await makeUser("help");
    otherId = await makeUser("help2");
    staff = { userId: await makeUser("agent"), platformRoles: [{ role: "super_admin", cityIds: null }], memberships: [], driverId: null, customerId: null, mfaVerifiedAt: new Date() };
  });

  it("lets anyone start a conversation and keeps it to them", async () => {
    await expect(support.openTicket(userId, { topic: "nonsense", message: "Hello there", reference: null }, "req")).rejects.toThrow(/Choose what/);
    await expect(support.openTicket(userId, { topic: "other", message: "hi", reference: null }, "req")).rejects.toThrow(/a bit more/);
    const { reference } = await support.openTicket(userId, { topic: "delivery_issue", message: "My package has not arrived.\nIt was due at noon.", reference: "QD-2345678" }, "req");
    expect(reference).toMatch(/^ST-[2-9A-HJKMNP-Z]{7}$/);
    const mine = await support.listMyTickets(userId);
    expect(mine[0]).toMatchObject({ reference, subject: "My package has not arrived.", status: "open", needsAttention: false });
    const view = await support.getMyTicket(userId, reference);
    expect(view.linkedTo).toBeNull(); // not their delivery, so not linked
    expect(view.messages).toHaveLength(1);
    expect(view.messages[0]?.from).toBe("you");
    await expect(support.getMyTicket(otherId, reference)).rejects.toThrow();
    await expect(support.replyToMyTicket(otherId, reference, "Let me in please", "req")).rejects.toThrow();
  });

  it("lets staff answer, tells the person, and counts unread replies", async () => {
    const { reference } = await support.openTicket(userId, { topic: "payment_issue", message: "I was charged twice for one order.", reference: null }, "req");
    await expect(support.listTickets(nobody(otherId), "waiting")).rejects.toThrow();
    await expect(support.replyAsAgent(nobody(otherId), reference, "Sneaky answer", false, "req")).rejects.toThrow();
    expect((await support.listTickets(staff, "waiting")).some((t) => t.reference === reference && t.needsAttention)).toBe(true);
    expect(await support.countOpenTickets(staff)).toBeGreaterThan(0);
    expect(await support.countOpenTickets(nobody(otherId))).toBe(0);

    await notifications.savePushSubscription(userId, { endpoint: `https://push.example.com/${crypto.randomUUID()}`, p256dh: `B${"b".repeat(86)}`, auth: "abcdefghijklmnopqrstuv" }, null);
    await support.replyAsAgent(staff, reference, "Sorry about that. We've refunded the second charge.", false, "req");
    const [push] = await sql<{ template: string; variables: { url: string } }[]>`
      select template_code as template, variables from engagement.notifications where recipient_user_id = ${userId} and channel = 'push' order by created_at desc limit 1`;
    expect(push?.template).toBe("support.reply");
    expect(push?.variables.url).toBe(`/help/${reference}`);

    expect(await support.countMyUnreadTickets(userId)).toBe(1);
    expect((await support.listMyTickets(userId)).find((t) => t.reference === reference)?.needsAttention).toBe(true);
    const view = await support.getMyTicket(userId, reference);
    expect(view.status).toBe("pending_customer");
    expect(view.messages.map((m) => m.from)).toEqual(["you", "support"]);
    expect(await support.countMyUnreadTickets(userId)).toBe(0);

    const staffView = await support.getTicket(staff, reference);
    expect(staffView.messages.map((m) => m.from)).toEqual(["support", "you"]);
    expect(staffView.requester?.role).toBe("Customer");

    // Their reply reopens it; closing stops replies.
    await support.replyToMyTicket(userId, reference, "Thanks, I can see it now.", "req");
    expect((await support.getTicket(staff, reference)).status).toBe("open");
    await support.setTicketStatus(staff, reference, "closed", "req");
    await expect(support.replyToMyTicket(userId, reference, "One more thing", "req")).rejects.toThrow(/closed/);
    expect((await support.listTickets(staff, "done")).some((t) => t.reference === reference)).toBe(true);
  });

  it("alerts support staff about new conversations and replies that put one back in their queue", async () => {
    const agentId = await makeUser("alerted");
    await sql`insert into identity.platform_role_grants (user_id, role_code) values (${agentId}, 'support_agent')`;
    await sql`insert into engagement.push_subscriptions (user_id, endpoint, p256dh, auth)
              values (${agentId}, ${`https://push.example.com/${agentId}`}, ${"B".repeat(87)}, ${"a".repeat(22)})`;
    const alerts = async () => sql<{ template_code: string; variables: { title: string; url: string } }[]>`
      select template_code, variables from engagement.notifications where recipient_user_id = ${agentId} and channel = 'push' order by created_at`;
    const asker = await makeUser("asker");

    const { reference } = await support.openTicket(asker, { topic: "other", message: "Where is my refund?\nIt has been two days.", reference: null }, "req");
    let got = await alerts();
    expect(got).toHaveLength(1);
    expect(got[0]!.template_code).toBe("support.staff_new_ticket");
    expect(got[0]!.variables.title).toBe(`New help request ${reference}`);
    expect(got[0]!.variables.url).toBe(`/ops/support/${reference}`);

    await support.replyToMyTicket(asker, reference, "Adding: it was order QD-1234567.", "req"); // still waiting for staff
    expect(await alerts()).toHaveLength(1);

    await support.replyAsAgent(staff, reference, "We're checking it now.", false, "req");
    await support.replyToMyTicket(asker, reference, "Thanks, any news?", "req"); // back in the staff queue
    got = await alerts();
    expect(got).toHaveLength(2);
    expect(got[1]!.template_code).toBe("support.staff_reply");
  });

  it("limits open conversations per person", async () => {
    const id = await makeUser("help3");
    for (let i = 0; i < 5; i++) await support.openTicket(id, { topic: "other", message: `Question number ${i}`, reference: null }, "req");
    await expect(support.openTicket(id, { topic: "other", message: "Question number 6", reference: null }, "req")).rejects.toThrow(/several open/);
  });

  it("keeps the contact details staff set, checked", async () => {
    await expect(support.saveSupportContact(nobody(otherId), { phone: "", whatsapp: "", email: "", hours: "" }, "req")).rejects.toThrow();
    await expect(support.saveSupportContact(staff, { phone: "123", whatsapp: "", email: "bad", hours: "" }, "req")).rejects.toThrow(/highlighted/);
    await support.saveSupportContact(staff, { phone: "0803 123 4567", whatsapp: "08031234567", email: "Help@Deliverr.ng", hours: "Mon to Sat, 8am to 8pm" }, "req");
    expect(await support.getSupportContact()).toEqual({ phone: "+2348031234567", whatsapp: "+2348031234567", email: "help@deliverr.ng", hours: "Mon to Sat, 8am to 8pm" });
    await support.saveSupportContact(staff, { phone: "", whatsapp: "", email: "", hours: "" }, "req");
    expect(await support.getSupportContact()).toEqual({ phone: null, whatsapp: null, email: null, hours: null });
  });
});
