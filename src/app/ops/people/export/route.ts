import { type NextRequest, NextResponse } from "next/server";
import { getActor, getSession } from "@/modules/identity/server";
import { exportPeople, PERSON_ROLES, type PersonRole, type PersonStatus } from "@/modules/operations/server";
import { isAppError } from "@/platform/errors";
import { logger } from "@/platform/logging";
import { currentRequestId } from "@/platform/request";
import { peopleCsv } from "./csv";

/**
 * GET /ops/people/export?q=...&role=... → everyone matching, as a spreadsheet
 * (CSV). Staff with two-step verification only; each download is audited.
 */
export async function GET(request: NextRequest) {
  const notFound = new NextResponse("Not found", { status: 404 });
  const session = await getSession();
  if (!session || session.assuranceLevel !== "aal2") return notFound;
  const actor = await getActor();
  if (!actor || actor.platformRoles.length === 0) return notFound;

  const params = new URL(request.url).searchParams;
  const rawRole = params.get("role") ?? "";
  const role = rawRole in PERSON_ROLES ? (rawRole as PersonRole) : null;
  const rawStatus = params.get("status");
  const status = rawStatus === "active" || rawStatus === "suspended" ? (rawStatus as PersonStatus) : null;
  try {
    const people = await exportPeople(actor, { q: params.get("q"), role, status }, await currentRequestId());
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date());
    return new NextResponse(peopleCsv(people), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="Dehlivar-people-${status ?? role ?? "all"}-${today}.csv"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    if (isAppError(error) && error.kind === "forbidden") return notFound;
    logger.error({ err: error, operation: "people_export" }, "could not export people");
    return new NextResponse("Something went wrong. Please try again.", { status: 500 });
  }
}
