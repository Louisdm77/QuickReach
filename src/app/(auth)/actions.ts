"use server";

import type { Route } from "next";
import { redirect } from "next/navigation";
import type { z } from "zod";
import {
  forgotPasswordSchema,
  resetPasswordSchema,
  safeNextPath,
  signInSchema,
  signUpSchema,
  totpCodeSchema,
} from "@/modules/identity";
import { getProfile, getSession } from "@/modules/identity/server";
import { coreEnv } from "@/platform/config/env";
import { logger } from "@/platform/logging";
import { supabaseServer } from "@/platform/supabase";
import { FIRST_PAGE, isSignUpRole } from "../_components/role-choices";
import { limitMfa, limitPasswordReset, limitSignIn, limitSignUp } from "./attempt-limits";

/**
 * Account server actions. Every input is re-validated here (the browser checks
 * are only for convenience). Messages never reveal whether an email address
 * has an account, so accounts cannot be discovered by trying addresses.
 */
export type FormState = {
  error?: string;
  message?: string;
  fieldErrors?: Record<string, string>;
  values?: Record<string, string>;
};

const log = logger.child({ module: "identity" });

function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.map(String).join(".");
    out[key] ??= issue.message;
  }
  return out;
}

const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};

const callbackUrl = (next: string) => `${coreEnv().APP_URL}/auth/callback?next=${encodeURIComponent(next)}`;

// ------------------------------------------------------------------ sign up
export async function signUpAction(_prev: FormState, form: FormData): Promise<FormState> {
  const values = { displayName: text(form, "displayName"), email: text(form, "email") };
  const parsed = signUpSchema.safeParse({ ...values, password: text(form, "password"), confirmPassword: text(form, "confirmPassword") });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error), values };
  const limited = await limitSignUp();
  if (limited) return { error: limited, values };

  // What they chose before signing up decides where the new account goes first.
  const role = text(form, "role");
  const first = isSignUpRole(role) ? FIRST_PAGE[role] : "/start";
  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: { data: { display_name: parsed.data.displayName, ...(isSignUpRole(role) ? { intended_role: role } : {}) }, emailRedirectTo: callbackUrl(first) },
  });
  if (error) {
    log.warn({ operation: "sign_up", code: error.code, status: error.status }, "sign up failed");
    if (error.code === "weak_password") return { fieldErrors: { password: "Choose a stronger password." }, values };
    if (error.status === 429) return { error: "Too many attempts. Please wait a few minutes and try again.", values };
    if (error.code === "user_already_exists") return { error: "We couldn't create that account. If you already have one, sign in instead.", values };
    return { error: "We couldn't create your account right now. Please try again.", values };
  }
  // When email confirmation is switched off (test environments), the person is signed in straight away.
  if (data.session) redirect(first as Route);
  // Supabase intentionally obscures existing accounts to prevent account enumeration.
  // Give the same useful next steps for both new and already-registered addresses.
  return {
    message: "If this is a new account, check your inbox for a confirmation link. If you already have an account, sign in or reset your password. If no email arrives, try either option below.",
  };
}

// ------------------------------------------------------------------ sign in
export async function signInAction(_prev: FormState, form: FormData): Promise<FormState> {
  const values = { email: text(form, "email") };
  const parsed = signInSchema.safeParse({ email: values.email, password: text(form, "password") });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error), values };
  const limited = await limitSignIn(parsed.data.email);
  if (limited) {
    log.info({ operation: "sign_in", code: "attempt_limit" }, "sign in attempt limit reached");
    return { error: limited, values };
  }

  const supabase = await supabaseServer();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    log.info({ operation: "sign_in", code: error.code, status: error.status }, "sign in rejected");
    if (error.code === "email_not_confirmed") return { error: "Please confirm your email first. Check your inbox for the link.", values };
    if (error.status === 429) return { error: "Too many attempts. Please wait a few minutes and try again.", values };
    return { error: "That email and password don't match an account.", values };
  }
  const session = await getSession();
  const profile = session ? await getProfile(session.userId) : null;
  if (!profile || profile.status !== "active") {
    await supabase.auth.signOut({ scope: "local" });
    return {
      error: profile?.status === "suspended"
        ? "Your Dehlivar account has been suspended. You cannot sign in while this suspension is active. Please contact Dehlivar support if you believe this is a mistake."
        : "This account is not available. Please contact Dehlivar support.",
      values,
    };
  }
  redirect(safeNextPath(text(form, "next")) as Route);
}

export async function signOutAction(): Promise<void> {
  const supabase = await supabaseServer();
  await supabase.auth.signOut({ scope: "local" });
  redirect("/sign-in?signed_out=1" as Route);
}

// ----------------------------------------------------------- password reset
export async function forgotPasswordAction(_prev: FormState, form: FormData): Promise<FormState> {
  const values = { email: text(form, "email") };
  const parsed = forgotPasswordSchema.safeParse(values);
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error), values };
  const limited = await limitPasswordReset(parsed.data.email);
  if (limited) return { error: limited, values };

  const supabase = await supabaseServer();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, { redirectTo: callbackUrl("/reset-password") });
  if (error) log.warn({ operation: "forgot_password", code: error.code, status: error.status }, "reset email failed");
  if (error?.status === 429) return { error: "Too many attempts. Please wait a few minutes and try again.", values };
  return { message: "If that address has an account, we've sent a link to reset the password. It works in this browser only." };
}

export async function resetPasswordAction(_prev: FormState, form: FormData): Promise<FormState> {
  const session = await getSession();
  if (!session) return { error: "This reset link has expired. Request a new one." };

  const parsed = resetPasswordSchema.safeParse({ password: text(form, "password"), confirmPassword: text(form, "confirmPassword") });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    log.warn({ operation: "reset_password", code: error.code, status: error.status }, "password update failed");
    if (error.code === "same_password") return { fieldErrors: { password: "Choose a password you haven't used here before." } };
    if (error.code === "insufficient_aal") return { error: "Verify with your authenticator app first, then try again." };
    return { error: "We couldn't update your password. Please try again." };
  }
  redirect("/account?password_updated=1" as Route);
}

// --------------------------------------------------------------------- MFA
export type EnrollmentState = FormState & { factorId?: string; qrCode?: string; secret?: string };

/** Starts authenticator-app setup. Clears any half-finished attempts first. */
export async function startTotpEnrollmentAction(_prev: EnrollmentState): Promise<EnrollmentState> {
  const session = await getSession();
  if (!session) return { error: "Please sign in again." };

  const supabase = await supabaseServer();
  const { data: factors } = await supabase.auth.mfa.listFactors();
  for (const f of factors?.all ?? []) {
    if (f.factor_type === "totp" && f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
  }

  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: "totp",
    // Supabase requires a unique name per factor, so include the time.
    friendlyName: `Dehlivar ${new Date().toISOString().slice(0, 16).replace("T", " ")}`,
    issuer: "Dehlivar",
  });
  if (error || !data) {
    log.warn({ operation: "mfa_enroll", code: error?.code }, "mfa enroll failed");
    return { error: "We couldn't start the setup. Please try again." };
  }
  return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret };
}

export async function confirmTotpEnrollmentAction(_prev: FormState, form: FormData): Promise<FormState> {
  const code = totpCodeSchema.safeParse(text(form, "code"));
  if (!code.success) return { fieldErrors: { code: code.error.issues[0]?.message ?? "Invalid code." } };

  const supabase = await supabaseServer();
  // The factor id comes from the form, so confirm it is one of THIS user's pending factors.
  const factorId = text(form, "factorId");
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const pending = (factors?.all ?? []).find((f) => f.id === factorId && f.factor_type === "totp" && f.status === "unverified");
  if (!pending) return { error: "This setup has expired. Reload the page and start again." };

  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: pending.id, code: code.data });
  if (error) {
    log.info({ operation: "mfa_enroll_verify", code: error.code }, "mfa enrollment code rejected");
    if (error.status === 429) return { error: "Too many attempts. Please wait a few minutes and try again." };
    return { fieldErrors: { code: "That code didn't work. Check your phone's time is correct and try the newest code." } };
  }
  redirect(safeNextPath(text(form, "next")) as Route);
}

export async function verifyTotpAction(_prev: FormState, form: FormData): Promise<FormState> {
  const code = totpCodeSchema.safeParse(text(form, "code"));
  if (!code.success) return { fieldErrors: { code: code.error.issues[0]?.message ?? "Invalid code." } };

  const session = await getSession();
  if (session) {
    const limited = await limitMfa(session.userId);
    if (limited) return { error: limited };
  }
  const supabase = await supabaseServer();
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const factor = (factors?.totp ?? []).find((f) => f.status === "verified");
  if (!factor) redirect(`/mfa/setup?next=${encodeURIComponent(safeNextPath(text(form, "next")))}` as Route);

  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code: code.data });
  if (error) {
    log.info({ operation: "mfa_verify", code: error.code }, "mfa code rejected");
    if (error.status === 429) return { error: "Too many attempts. Please wait a few minutes and try again." };
    return { fieldErrors: { code: "That code didn't work. Try the newest code in your authenticator app." } };
  }
  redirect(safeNextPath(text(form, "next")) as Route);
}
