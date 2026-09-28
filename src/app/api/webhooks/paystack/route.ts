import { type NextRequest, NextResponse } from "next/server";
import { handlePaystackWebhook } from "@/modules/logistics/server";
import { requestId } from "@/platform/ids";
import { logger } from "@/platform/logging";
import { sendTextsSoon } from "../../../_lib/send-texts";

/**
 * Paystack calls this when a payment or refund completes. The body is checked
 * against Paystack's signature before anything is read from it.
 */
export async function POST(request: NextRequest) {
  const id = requestId();
  const raw = await request.text();
  if (raw.length > 100_000) return new NextResponse(null, { status: 413 });
  try {
    const { status } = await handlePaystackWebhook(raw, request.headers.get("x-paystack-signature"), id);
    if (status === 200) sendTextsSoon();
    return new NextResponse(null, { status, headers: { "x-request-id": id } });
  } catch (error) {
    // 500 makes Paystack retry later; the event is only recorded once it succeeds.
    logger.error({ err: error, module: "payments", requestId: id }, "paystack webhook failed");
    return new NextResponse(null, { status: 500, headers: { "x-request-id": id } });
  }
}
