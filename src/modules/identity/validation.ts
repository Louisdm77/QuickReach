import { z } from "zod";

/**
 * Input rules for account forms. The same schemas run in the browser for
 * instant feedback and on the server, where they are authoritative.
 */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email("Enter a valid email address.").max(254, "That email address is too long."));

// Supabase hashes with bcrypt, which only uses the first 72 bytes.
export const newPasswordSchema = z
  .string()
  .min(10, "Use at least 10 characters.")
  .max(72, "Use at most 72 characters.")
  .refine((p) => /[a-zA-Z]/.test(p) && /[0-9]/.test(p), "Use both letters and numbers.");

export const displayNameSchema = z
  .string()
  .trim()
  .min(2, "Enter your name.")
  .max(120, "That name is too long.")
  .refine((n) => !/[<>]/.test(n), "Names cannot contain < or >.");

export const signUpSchema = z
  .object({
    displayName: displayNameSchema,
    email: emailSchema,
    password: newPasswordSchema,
    confirmPassword: z.string(),
  })
  .refine((v) => v.password === v.confirmPassword, { path: ["confirmPassword"], message: "The passwords do not match." });

export const signInSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Enter your password.").max(72),
});

export const forgotPasswordSchema = z.object({ email: emailSchema });

export const resetPasswordSchema = z
  .object({ password: newPasswordSchema, confirmPassword: z.string() })
  .refine((v) => v.password === v.confirmPassword, { path: ["confirmPassword"], message: "The passwords do not match." });

export const totpCodeSchema = z
  .string()
  .trim()
  .transform((c) => c.replace(/\s+/g, ""))
  .pipe(z.string().regex(/^[0-9]{6}$/, "Enter the 6-digit code from your authenticator app."));

/**
 * Only same-site relative paths are allowed as post-login destinations.
 * Blocks open redirects such as "//evil.com", "https://evil.com" or "/\\evil.com".
 */
export function safeNextPath(raw: unknown, fallback = "/account"): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 512) return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return fallback;
  if (/[\r\n\t]/.test(raw) || raw.includes("://")) return fallback;
  return raw;
}
