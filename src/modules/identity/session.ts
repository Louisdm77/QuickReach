import type { Route } from "next";
import "server-only";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { STEP_UP_MAX_AGE_MS, type Actor } from "@/modules/access";
import { accountLookup } from "./account-lookup";
import { AppError } from "@/platform/errors";
import { AuthDeadlineError, supabaseServer, withinDeadline } from "@/platform/supabase";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { buildActor, mfaVerifiedAtFromClaims } from "./actor";
import { loadActorRows } from "./actor-repository";
import { isActiveAccountStatus } from "./account-status";
import { myProfilePhotoUrl } from "./profile";

/** Longest a page waits to learn who is signed in before showing "try again". */
export const SESSION_CHECK_DEADLINE_MS = 6_000;

export type Session = {
  userId: string;
  email: string | null;
  /** "aal2" once the user has passed a second factor in this session. */
  assuranceLevel: "aal1" | "aal2";
  mfaVerifiedAt: Date | null;
};

/**
 * The verified session for this request, or null. The JWT signature is
 * checked by Supabase; nothing here trusts client-provided ids.
 * Cached per request so layouts and pages share one lookup.
 */
export const getSession = cache(async (): Promise<Session | null> => {
  const supabase = await supabaseServer();
  const unavailable = (cause: unknown) =>
    new AppError("integration", "auth.unavailable", "We couldn't check that you're signed in. Please try again in a moment.", { cause });
  const { data, error } = await withinDeadline(supabase.auth.getClaims(), SESSION_CHECK_DEADLINE_MS, "session check").catch((e: unknown) => {
    throw e instanceof AuthDeadlineError ? unavailable(e) : e;
  });
  if (error && isAuthRetryableFetchError(error)) throw unavailable(error);
  if (error || !data?.claims?.sub) return null;
  const claims = data.claims as { sub: string; email?: string; aal?: string; amr?: unknown };
  return {
    userId: claims.sub,
    email: claims.email ?? null,
    assuranceLevel: claims.aal === "aal2" ? "aal2" : "aal1",
    mfaVerifiedAt: mfaVerifiedAtFromClaims(claims),
  };
});

/** The Actor for this request, built from the verified session and database rows. */
export const getActor = cache(async (): Promise<Actor | null> => {
  const session = await getSession();
  if (!session) return null;
  const profile = await getProfile(session.userId);
  if (!profile || !isActiveAccountStatus(profile.status)) return null;
  return buildActor(await loadActorRows(session.userId), session.mfaVerifiedAt);
});

export type Profile = { displayName: string; email: string | null; phone: string | null; status: string; photoUrl?: string | null };

export const getProfile = cache(async (userId: string): Promise<Profile | null> => {
  const rows = await accountLookup("profile", (sql) => sql<{ display_name: string; email: string | null; phone: string | null; status: string; profile_photo_path: string | null }[]>`
    select display_name, email::text as email, phone_e164 as phone, status, profile_photo_path from identity.users where id = ${userId}`);
  const row = rows[0];
  return row ? { displayName: row.display_name, email: row.email, phone: row.phone, status: row.status, photoUrl: await myProfilePhotoUrl(row.profile_photo_path) } : null;
});

const signInPath = (next: string) => `/sign-in?next=${encodeURIComponent(next)}`;

/** Pages that need any signed-in user. */
export async function requireSession(nextPath: string): Promise<Session> {
  const session = await getSession();
  if (!session) redirect(signInPath(nextPath) as Route);
  const profile = await getProfile(session.userId);
  if (!profile || profile.status !== "active") redirect("/sign-in?error=account_unavailable" as Route);
  return session;
}

/**
 * Pages for Doorly staff (the operations center). Requires a platform role
 * AND a second factor in this session (constitution section 36: MFA for
 * privileged users). People without a role get a plain 404, so the admin area
 * does not even reveal that it exists.
 *
 * Sensitive actions can additionally require a recent second factor. AAL2
 * alone is not enough: Supabase keeps the session at AAL2 after our 15-minute
 * step-up window has expired.
 */
export async function requirePlatformStaff(
  nextPath: string,
  options: { requireRecentMfa?: boolean } = {},
): Promise<{ session: Session; actor: Actor }> {
  const session = await requireSession(nextPath);
  const actor = await getActor();
  if (!actor || actor.platformRoles.length === 0) notFound();

  const mfaAge = actor.mfaVerifiedAt === null ? Number.POSITIVE_INFINITY : Date.now() - actor.mfaVerifiedAt.getTime();
  const recentMfaRequired = options.requireRecentMfa === true && (mfaAge < 0 || mfaAge > STEP_UP_MAX_AGE_MS);
  if (session.assuranceLevel !== "aal2" || recentMfaRequired) {
    const supabase = await supabaseServer();
    const { data } = await supabase.auth.mfa.listFactors();
    const hasVerifiedTotp = (data?.totp ?? []).some((f) => f.status === "verified");
    redirect(`${hasVerifiedTotp ? "/mfa/verify" : "/mfa/setup"}?next=${encodeURIComponent(nextPath)}` as Route);
  }
  return { session, actor };
}
