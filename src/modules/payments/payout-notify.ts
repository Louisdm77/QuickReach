import "server-only";
import { notifyStaff, queuePush } from "@/modules/notifications/server";
import type { Tx } from "@/platform/db";
import { type CurrencyCode, format, money } from "@/platform/money";

/**
 * Tells the rider or the business owners that money was sent to their bank,
 * or that a withdrawal failed and the money is back in their balance. Failed
 * ones also alert the staff who look after payments.
 */
export async function notifyPayout(tx: Tx, payoutId: string, sourceEventId: string): Promise<void> {
  const [p] = await tx<{
    status: string;
    amount: bigint;
    currency: string;
    provider: string;
    driver_user: string | null;
    driver_city: string | null;
    organization_id: string | null;
    slug: string | null;
    who: string | null;
  }[]>`
    select p.status, p.amount_minor as amount, p.currency, p.provider, d.user_id as driver_user, d.home_city_id as driver_city,
           p.organization_id, o.slug::text as slug, coalesce(u.display_name, o.display_name) as who
    from finance.payouts p
    left join fleet.drivers d on d.id = p.driver_id
    left join identity.users u on u.id = d.user_id
    left join org.organizations o on o.id = p.organization_id
    where p.id = ${payoutId}`;
  if (!p) return;
  const amount = format(money(p.amount, p.currency as CurrencyCode), "en-NG", { hideZeroMinor: true });
  const url = p.driver_user ? "/rider/earnings" : `/business/${p.slug}/money`;
  const owners = p.organization_id
    ? (await tx<{ user_id: string }[]>`
        select user_id from org.organization_members where organization_id = ${p.organization_id} and role_code = 'owner' and status = 'active'`).map((r) => r.user_id)
    : [];
  const userIds = p.driver_user ? [p.driver_user] : owners;
  const failed = p.status === "failed" || p.status === "reversed";
  const message = failed
    ? { title: "Your withdrawal didn't go through", body: `${amount} is back in your balance. Check your bank details and try again.`, url }
    : p.provider === "manual"
      ? { title: `Deliverr paid you ${amount}`, body: "Sent to your bank account by transfer.", url }
      : { title: `${amount} sent to your bank`, body: "Your withdrawal went through.", url };
  await queuePush(tx, { userIds, template: failed ? "payout.failed" : "payout.paid", sourceEventId, organizationId: p.organization_id, message });
  if (failed) {
    const cityIds = p.driver_city
      ? [p.driver_city]
      : (await tx<{ city_id: string }[]>`select distinct city_id from org.vendor_branches where organization_id = ${p.organization_id}`).map((r) => r.city_id);
    await notifyStaff(tx, {
      permission: "settlements.view",
      cityIds,
      template: "ops.payout_failed",
      sourceEventId,
      message: { title: `Withdrawal failed: ${p.who ?? "unknown"}`, body: `${amount} went back to their balance.`, url: "/ops/money" },
    });
  }
}
