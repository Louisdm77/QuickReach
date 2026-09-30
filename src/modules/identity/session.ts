import type { Route } from "next";
import "server-only";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import type { Actor } from "@/modules/access";
import { db } from "@/platform/db";
import { supabaseServer } from "@/platform/supabase";
import { buildActor, mfaVerifiedAtFromClaims } from "./actor";
import { loadActorRows } from "./actor-repository";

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
  // A slow sign-in service must not leave pages loading forever: after 10
  // seconds this fails, and the page shows its error screen with "Try again".
  const result = await Promise.race([
    supabase.auth.getClaims(),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("sign-in check timed out")), 10_000)),
  ]);
  const { data, error } = result;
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
  return buildActor(await loadActorRows(session.userId), session.mfaVerifiedAt);
});

export type Profile = { displayName: string; email: string | null; phone: string | null; status: string };

export const getProfile = cache(async (userId: string): Promise<Profile | null> => {
  const rows = await db()<{ display_name: string; email: string | null; phone: string | null; status: string }[]>`
    select display_name, email::text as email, phone_e164 as phone, status from identity.users where id = ${userId}`;
  const row = rows[0];
  return row ? { displayName: row.display_name, email: row.email, phone: row.phone, status: row.status } : null;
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
 * Pages for QuickReach staff (the operations center). Requires a platform role
 * AND a second factor in this session (constitution section 36: MFA for
 * privileged users). People without a role get a plain 404, so the admin area
 * does not even reveal that it exists.
 */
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
