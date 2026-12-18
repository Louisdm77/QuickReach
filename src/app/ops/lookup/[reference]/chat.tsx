"use client";

import { useActionState } from "react";
import { Alert, SubmitButton } from "@/ui";
import type { ChatState } from "./actions";

type Action = (prev: ChatState, form: FormData) => Promise<ChatState>;
const time = new Intl.DateTimeFormat("en-NG", { hour: "numeric", minute: "2-digit", day: "numeric", month: "short", timeZone: "Africa/Lagos" });

/** Opens the rider–customer chat after asking why (recorded in Admin activity). */
export function DeliveryChat({ action, count }: { action: Action; count: number }) {
  const [state, formAction] = useActionState(action, {} as ChatState);
  if (state.messages) {
    return (
      <ol className="flex flex-col gap-2 text-sm">
        {state.messages.length === 0 && <li className="text-fg-muted">No messages.</li>}
        {state.messages.map((m, i) => (
          <li key={i} className="rounded-[var(--radius-md)] border border-border p-2">
            <span className="text-xs text-fg-muted">
              {m.from} ({m.role}) · {time.format(new Date(m.at))}
            </span>
            <p className="whitespace-pre-wrap">{m.body}</p>
          </li>
        ))}
      </ol>
    );
  }
  return (
    <form action={formAction} className="flex flex-col gap-2 sm:max-w-md" noValidate>
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <p className="text-sm text-fg-muted">
        {count} message{count === 1 ? "" : "s"}. This is a private conversation: opening it is recorded with your name and reason.
      </p>
      <input
        name="reason"
        required
        minLength={5}
        maxLength={300}
        placeholder="Why? For example: customer says rider was rude (ST-...)"
        className="rounded-[var(--radius-md)] border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-primary"
      />
      <SubmitButton pendingLabel="Opening..." variant="secondary">
        Open chat
      </SubmitButton>
    </form>
  );
}
