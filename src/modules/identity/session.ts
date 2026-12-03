import type { Route } from "next";
import "server-only";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import type { Actor } from "@/modules/access";
import { db } from "@/platform/db";
import { AppError } from "@/platform/errors";
import { AuthDeadlineError, supabaseServer, withinDeadline } from "@/platform/supabase";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { buildActor, mfaVerifiedAtFromClaims } from "./actor";
import { loadActorRows } from "./actor-repository";

/** Longest a page waits to learn who is signed in before showing "try again". */
export const SESSION_CHECK_DEADLINE_MS = 6_000;

export type Session = {
  userId: string;
  email: string | null;
  assuranceLevel: "aal1" | "aal2";
  mfaVerifiedAt: Date | null;
};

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

export const getActor = cache(async (): Promise<Actor | null> => {
  const session = await getSession();
  if (!session) return null;
  return buildActor(await loadActorRows(session.userId), session.mfaVerifiedAt);
});

export type Profile = { displayName: string; email: string | null; phone: string | null; status: string };

export const getProfile = cache(async (userId: string): Promise<Profile | null> => {
  const rows = await db()<{ display_name: string; email: string | null; phone: string | null; status: string }[]>`
    select display_name, email::text as email, phone_e164 as phone, status from identity.users where id = ${userId}`;
  const row = rows[0];
  return row ? { displayName: row.display_name, email: row.email, phone: row.phone, status: row.status };
});

const signInPath = (next: string) => `/sign-in?next=${encodeURIComponent(next)}`;

export async function requireSession(nextPath: string): Promise<Session> {
  const session = await getSession();
  if (!session) redirect(signInPath(nextPath) as Route);
  const profile = await getProfile(session.userId);
  if (!profile || profile.status !== "active") redirect("/sign-in?error=account_unavailable" as Route);
  return session;
}

export async function requirePlatformStaff(nextPath: string): Promise<{ session: Session; actor: Actor }> {
  const session = await requireSession(nextPath);
  const actor = await getActor();
  if (!actor || actor.platformRoles.length === 0) notFound();
  if (session.assuranceLevel !== "aal2") {
    const supabase = await supabaseServer();
    const { data } = await supabase.auth.mfa.listFactors();
    const hasVerifiedTotp = (data?.totp ?? []).some((f) => f.status === "verified");
    redirect(`${hasVerifiedTotp ? "/mfa/verify" : "/mfa/setup"}?next=${encodeURIComponent(nextPath)}` as Route);
  }
  return { session, actor };
}
