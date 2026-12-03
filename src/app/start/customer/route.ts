import { type NextRequest, NextResponse } from "next/server";
import { getAccountRole, getSession } from "@/modules/identity/server";
import { becomeCustomer } from "@/modules/orders/server";
import { db } from "@/platform/db";
import { currentRequestId } from "@/platform/request";

/**
 * GET is navigation only. In particular, it must never assign an account role:
 * browsers can follow cross-site GET links without the user intending to choose
 * a permanent account type.
 */
export async function GET(request: NextRequest) {
  const origin = new URL(request.url).origin;
  const session = await getSession();
  if (!session) return NextResponse.redirect(new URL("/sign-in?next=/start", origin));

  const role = await getAccountRole(db(), session.userId);
  if (role === null) return NextResponse.redirect(new URL("/start", origin));

  return NextResponse.redirect(new URL(role === "customer" ? "/shop" : "/home", origin));
}

/**
 * The customer choice is an explicit, same-origin form submission. Requiring
 * Origin prevents another site from silently assigning a permanent role.
 */
export async function POST(request: NextRequest) {
  const requestOrigin = request.headers.get("origin");
  if (!requestOrigin || requestOrigin !== request.nextUrl.origin) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  const origin = request.nextUrl.origin;
  const session = await getSession();
  if (!session) return NextResponse.redirect(new URL("/sign-in?next=/start", origin), 303);

  const role = await getAccountRole(db(), session.userId);
  if (role === null) await becomeCustomer(session.userId, await currentRequestId());

  return NextResponse.redirect(new URL(role === null || role === "customer" ? "/shop" : "/home", origin), 303);
}
