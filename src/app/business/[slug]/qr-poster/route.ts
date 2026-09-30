import { type NextRequest, NextResponse } from "next/server";
import { getActor } from "@/modules/identity/server";
import { getBusinessOverview } from "@/modules/organizations/server";
import { coreEnv } from "@/platform/config/env";
import { isAppError } from "@/platform/errors";
import { logger } from "@/platform/logging";
import { buildShopPoster } from "./poster";

/** GET /business/<slug>/qr-poster → a printable A4 PDF poster with the shop's QR code (members of the business only). */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const notFound = new NextResponse("Not found", { status: 404 });
  const actor = await getActor();
  if (!actor) return notFound;
  const { slug } = await params;
  try {
    const business = await getBusinessOverview(actor, slug);
    const pdf = await buildShopPoster({ shopName: business.name, url: `${coreEnv().APP_URL}/b/${business.slug}` });
    return new NextResponse(new Blob([pdf as BlobPart], { type: "application/pdf" }), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${business.slug}-QuickReach-QR-poster.pdf"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    if (isAppError(error) && (error.kind === "not_found" || error.kind === "forbidden")) return notFound;
    logger.error({ err: error, operation: "shop_qr_poster" }, "could not build the QR poster");
    return new NextResponse("Something went wrong. Please try again.", { status: 500 });
  }
}
