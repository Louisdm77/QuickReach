import { type NextRequest, NextResponse } from "next/server";
import { getAccountRole, getSession } from "@/modules/identity/server";
import { becomeCustomer } from "@/modules/orders/server";
import { db } from "@/platform/db";
import { currentRequestId } from "@/platform/request";

/**
 * First stop for someone who chose "I want to buy or send" before signing up:
 * makes the new account a customer account, then opens the app. Does nothing
 * for accounts that are already something else.
 */
export async function GET(request: NextRequest) {
  const origin = new URL(request.url).origin;
  const session = await getSession();
  if (!session) return NextResponse.redirect(new URL("/sign-in?next=/start/customer", origin));
  const role = await getAccountRole(db(), session.userId);
  if (role === null) await becomeCustomer(session.userId, await currentRequestId());
  return NextResponse.redirect(new URL(role === null || role === "customer" ? "/shop" : "/home", origin));
}
