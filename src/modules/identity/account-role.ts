import "server-only";
import { db, type Sql, type Tx } from "@/platform/db";
import { AppError } from "@/platform/errors";
import { canCombineAccountRoles, type AccountRole } from "./role-compatibility";

/**
 * Operating roles remain exclusive, but the customer profile can coexist with
 * a business membership. The database enforces the same compatibility rule.
 */
export type { AccountRole } from "./role-compatibility";

export async function getAccountRole(sql: Sql | Tx, userId: string): Promise<AccountRole | null> {
  const [row] = await sql<{ role: AccountRole | null }[]>`select identity.account_role(${userId}) as role`;
  return row?.role ?? null;
}

const WHAT: Record<AccountRole, string> = {
  staff: "a Deliverr admin account",
  business: "a business account",
  rider: "a rider account",
  customer: "a shopping account",
};

/** Throws a friendly error if the account already has a different role. */
export async function assertCanBecome(sql: Sql | Tx, userId: string, wanted: AccountRole): Promise<void> {
  const current = await getAccountRole(sql, userId);
  if (current && !canCombineAccountRoles(current, wanted)) {
    throw new AppError(
      "forbidden",
      "account.one_role",
      `This account is already ${WHAT[current]}. Customer and business profiles can share one login, but this role cannot be combined with the selected role.`,
    );
  }
}

/** What someone chose ("buy or send", "business", "deliver") before signing up with email, if anything. */
export async function getIntendedRole(userId: string): Promise<"customer" | "business" | "rider" | null> {
  let role: string | null | undefined;
  try {
    const [row] = await db()<{ role: string | null }[]>`select raw_user_meta_data ->> 'intended_role' as role from auth.users where id = ${userId}`;
    role = row?.role;
  } catch {
    return null; // only a convenience: without it, people choose again on the start page
  }
  return role === "customer" || role === "business" || role === "rider" ? role : null;
}
