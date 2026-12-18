"use client";

import { useActionState } from "react";
import { Alert, SubmitButton } from "@/ui";

type State = { error?: string; ok?: boolean };

/** Turns a banner off for everyone. */
export function StopBannerButton({ action }: { action: (prev: State) => Promise<State> }) {
  const [state, formAction] = useActionState(action, {} as State);
  if (state.ok) return <Alert tone="success">Turned off.</Alert>;
  return (
    <form action={formAction} className="flex flex-col gap-2">
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <SubmitButton pendingLabel="Turning off..." variant="danger">
        Turn off
      </SubmitButton>
    </form>
  );
}
