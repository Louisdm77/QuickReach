import { type NextRequest, NextResponse } from "next/server";
import { getActor, getSession } from "@/modules/identity/server";
import { getMoneyReport } from "@/modules/payments/server";
import { isAppError } from "@/platform/errors";
import { logger } from "@/platform/logging";
import { buildMoneyReportPdf, COMPANY_NAME } from "./pdf";

/**
 * GET /ops/money/report?from=YYYY-MM-DD&to=YYYY-MM-DD → the money report as a
 * PDF download. QuickReach staff with two-step verification and money-report
 * rights only; everyone else gets "not found".
 */
export async function GET(request: NextRequest) {
  const notFound = new NextResponse("Not found", { status: 404 });
  const session = await getSession();
  if (!session || session.assuranceLevel !== "aal2") return notFound;
  const actor = await getActor();
  if (!actor || actor.platformRoles.length === 0) return notFound;

  const url = new URL(request.url);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date());
  const from = url.searchParams.get("from") || today;
  const to = url.searchParams.get("to") || from;
  try {
    const report = await getMoneyReport(actor, { from, to });
    const pdf = await buildMoneyReportPdf(report);
    const name = `${COMPANY_NAME}-money-report-${report.from}${report.to !== report.from ? `-to-${report.to}` : ""}.pdf`;
    return new NextResponse(new Blob([pdf as BlobPart], { type: "application/pdf" }), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${name}"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    if (isAppError(error)) {
      if (error.kind === "forbidden") return notFound;
      return new NextResponse(error.publicMessage, { status: 400 });
    }
    logger.error({ err: error, operation: "money_report_pdf" }, "could not build the money report");
    return new NextResponse("Something went wrong. Please try again.", { status: 500 });
  }
}
