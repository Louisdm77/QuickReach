"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Alert, Field, SubmitButton } from "@/ui";
import { type FormState, forgotPasswordAction, resetPasswordAction, signInAction, signUpAction } from "../actions";

const initial: FormState = {};

export function SignInForm({ next }: { next: string }) {
  const [state, action] = useActionState(signInAction, initial);
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <input type="hidden" name="next" value={next} />
      <Field label="Email" name="email" type="email" autoComplete="email" required defaultValue={state.values?.email} error={state.fieldErrors?.email} />
      <Field label="Password" name="password" type="password" autoComplete="current-password" required error={state.fieldErrors?.password} />
      <SubmitButton pendingLabel="Signing in...">Sign in</SubmitButton>
      <div className="flex flex-wrap justify-between gap-2 text-sm">
        <Link href="/forgot-password" className="text-primary underline-offset-4 hover:underline">
          Forgot password?
        </Link>
        <Link href="/sign-up" className="text-primary underline-offset-4 hover:underline">
          Create an account
        </Link>
      </div>
    </form>
  );
}

export function SignUpForm({ role }: { role: string }) {
  const [state, action] = useActionState(signUpAction, initial);
  if (state.message) return (
    <div className="flex flex-col gap-3">
      <Alert tone="success" title="Next step">{state.message}</Alert>
      <p className="text-sm text-fg-muted">
        <Link href="/sign-in" className="font-semibold text-primary underline-offset-4 hover:underline">Sign in</Link>
        {" "}or{" "}
        <Link href="/forgot-password" className="font-semibold text-primary underline-offset-4 hover:underline">reset your password</Link>.
      </p>
    </div>
  );
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="role" value={role} />
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <Field label="Your name" name="displayName" autoComplete="name" required defaultValue={state.values?.displayName} error={state.fieldErrors?.displayName} />
      <Field label="Email" name="email" type="email" autoComplete="email" required defaultValue={state.values?.email} error={state.fieldErrors?.email} />
      <Field
        label="Password"
        name="password"
        type="password"
        autoComplete="new-password"
        required
        hint="At least 10 characters, with letters and numbers."
        error={state.fieldErrors?.password}
      />
      <Field label="Confirm password" name="confirmPassword" type="password" autoComplete="new-password" required error={state.fieldErrors?.confirmPassword} />
      <SubmitButton pendingLabel="Creating account...">Create account</SubmitButton>
      <p className="text-sm text-fg-muted">
        By creating an account you agree to our{" "}
        <Link href="/terms" className="text-primary underline-offset-4 hover:underline">
          Terms of use
        </Link>
        ,{" "}
        <Link href="/privacy" className="text-primary underline-offset-4 hover:underline">
          Privacy notice
        </Link>{" "}
        and{" "}
        <Link href="/refunds" className="text-primary underline-offset-4 hover:underline">
          Refund policy
        </Link>
        .
      </p>
      <p className="text-sm text-fg-muted">
        Already have an account?{" "}
        <Link href="/sign-in" className="text-primary underline-offset-4 hover:underline">
          Sign in
        </Link>
        {" "}or{" "}
        <Link href="/forgot-password" className="text-primary underline-offset-4 hover:underline">
          reset your password
        </Link>
        .
      </p>
    </form>
  );
}

export function ForgotPasswordForm() {
  const [state, action] = useActionState(forgotPasswordAction, initial);
  if (state.message) return <Alert tone="success">{state.message}</Alert>;
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <Field label="Email" name="email" type="email" autoComplete="email" required defaultValue={state.values?.email} error={state.fieldErrors?.email} />
      <SubmitButton pendingLabel="Sending...">Send reset link</SubmitButton>
    </form>
  );
}

export function ResetPasswordForm() {
  const [state, action] = useActionState(resetPasswordAction, initial);
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <Field
        label="New password"
        name="password"
        type="password"
        autoComplete="new-password"
        required
        hint="At least 10 characters, with letters and numbers."
        error={state.fieldErrors?.password}
      />
      <Field label="Confirm new password" name="confirmPassword" type="password" autoComplete="new-password" required error={state.fieldErrors?.confirmPassword} />
      <SubmitButton pendingLabel="Saving...">Save new password</SubmitButton>
    </form>
  );
}
