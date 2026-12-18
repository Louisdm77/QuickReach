import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { advanceDispatch, expireLateRiderArrivals } from "@/modules/logistics/server";
import { sendQueuedPush, sendQueuedSms } from "@/modules/notifications/server";
import { expireUnacceptedOrders } from "@/modules/orders/server";
import { reconcileStaleRefunds } from "@/modules/payments/server";
import { claimInterval } from "@/platform/settings";
import { requestId } from "@/platform/ids";
import { logger } from "@/platform/logging";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * Called by Supabase pg_cron through pg_net. The bearer secret is stored in
 * Vercel and Supabase Vault; never expose this endpoint to anonymous callers.
 */
export async function POST(request: NextRequest) {
  const secret = process.env.DISPATCH_CRON_SECRET;
  const authorization = request.headers.get("authorization") ?? "";
  const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!secret || !supplied) return new NextResponse(null, { status: 401 });

  const expectedBytes = Buffer.from(secret);
  const suppliedBytes = Buffer.from(supplied);
  if (expectedBytes.length !== suppliedBytes.length || !timingSafeEqual(expectedBytes, suppliedBytes)) {
    return new NextResponse(null, { status: 401 });
  }

  const id = requestId();
  try {
    await expireLateRiderArrivals(id, 25);
    // Paid shop orders the shop never accepted: cancel and refund. Kept apart so a
    // Paystack hiccup here never stops riders being dispatched.
    await expireUnacceptedOrders(id, 10).catch((error: unknown) => {
      logger.error({ err: error, module: "orders", requestId: id }, "cancelling unaccepted shop orders failed");
    });
    // Run independent work together so a slow dispatch batch does not prevent
    // the notification queues from being serviced during this invocation.
    await Promise.all([
      advanceDispatch(id, undefined, 25),
      sendQueuedPush(1),
      sendQueuedSms(1),
      // Refunds still waiting on Paystack are checked every 2 minutes, two at a time.
      claimInterval("refunds.reconcile", 120)
        .then((due) => (due ? reconcileStaleRefunds(id, 2) : 0))
        .catch((error: unknown) => logger.error({ err: error, module: "payments", requestId: id }, "checking refunds with Paystack failed")),
    ]);
    return NextResponse.json({ ok: true, requestId: id }, { headers: { "x-request-id": id } });
  } catch (error) {
    logger.error({ err: error, module: "logistics", requestId: id }, "scheduled dispatch advancement failed");
    return NextResponse.json({ ok: false, requestId: id }, { status: 500, headers: { "x-request-id": id } });
  }
}
