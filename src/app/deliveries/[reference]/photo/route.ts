import { type NextRequest, NextResponse } from "next/server";
import { getActor } from "@/modules/identity/server";
import { deliveryPhotoUrl } from "@/modules/logistics/server";

/**
 * Opens the rider's proof-of-delivery photo for someone allowed to see it
 * (the business or person who sent it, or Deliverr staff): a short-lived
 * private link, made fresh each time.
 */
export async function GET(request: NextRequest, { params }: RouteContext<"/deliveries/[reference]/photo">) {
  const { reference } = await params;
  const actor = await getActor();
  if (!actor) return NextResponse.redirect(new URL(`/sign-in?next=${encodeURIComponent(request.nextUrl.pathname)}`, request.url));
  const url = await deliveryPhotoUrl(actor, reference).catch(() => null);
  if (!url) return new NextResponse("This photo isn't available. Photos are kept for 90 days.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  return NextResponse.redirect(url);
}
