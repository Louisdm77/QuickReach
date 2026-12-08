import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { advanceDispatch, expireLateRiderArrivals } from "@/modules/logistics/server";
import { sendQueuedPush, sendQueuedSms } from "@/modules/notifications/server";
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
    await advanceDispatch(id, undefined, 25);
    // A small catch-up batch keeps this 30-second cron invocation bounded.
    // The notification senders claim rows with SKIP LOCKED, so concurrent
    // invocations and the existing immediate-send paths cannot double-send.
    await Promise.all([sendQueuedPush(1), sendQueuedSms(1)]);
    return NextResponse.json({ ok: true, requestId: id }, { headers: { "x-request-id": id } });
  } catch (error) {
    logger.error({ err: error, module: "logistics", requestId: id }, "scheduled dispatch advancement failed");
    return NextResponse.json({ ok: false, requestId: id }, { status: 500, headers: { "x-request-id": id } });
  }
}
