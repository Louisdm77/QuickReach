"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { getDeliveryChatAction, sendDeliveryChatAction } from "../_lib/delivery-chat-actions";

type Message = { id: string; senderUserId: string; body: string; createdAt: Date; mine: boolean };
const clock = new Intl.DateTimeFormat("en-NG", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });

export function DeliveryChat({ reference }: { reference: string }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, startSending] = useTransition();

  const refresh = useCallback(async () => {
    const result = await getDeliveryChatAction(reference);
    if (result.error) { setError(result.error); return; }
    setError(null);
    setMessages((current) => {
      const merged = new Map(current.map((message) => [message.id, message]));
      for (const message of result.messages) merged.set(message.id, message as Message);
      return [...merged.values()].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()).slice(-100);
    });
  }, [reference]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const result = await getDeliveryChatAction(reference);
      if (!active) return;
      if (result.error) setError(result.error);
      else { setError(null); setMessages((result.messages as Message[]).reverse()); }
    };
    void load();
    const timer = window.setInterval(() => { void load(); }, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [reference]);

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = body.trim();
    if (!value || sending) return;
    startSending(async () => {
      const result = await sendDeliveryChatAction(reference, value);
      if (!result.ok) { setError(result.error); return; }
      setMessages((current) => [...current.filter((message) => message.id !== result.message.id), result.message as Message]);
      setBody("");
      setError(null);
      await refresh();
    });
  }

  return (
    <section className="flex flex-col gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-4" aria-label="Delivery chat">
      <div>
        <h2 className="font-semibold">Delivery chat</h2>
        <p className="text-xs text-fg-muted">Message the customer or rider to clarify directions and pickup details.</p>
      </div>
      <div className="flex max-h-72 min-h-20 flex-col gap-2 overflow-y-auto rounded-[var(--radius-md)] bg-surface p-3" aria-live="polite">
        {messages.length === 0 ? <p className="text-sm text-fg-muted">No messages yet. Start the conversation.</p> : messages.map((message) => (
          <div key={message.id} className={message.mine ? "ml-8 self-end rounded-xl bg-primary px-3 py-2 text-primary-fg" : "mr-8 self-start rounded-xl border border-border bg-bg px-3 py-2"}>
            <p className="whitespace-pre-wrap break-words text-sm">{message.body}</p>
            <p className={"mt-1 text-right text-[10px] " + (message.mine ? "opacity-75" : "text-fg-muted")}>{clock.format(new Date(message.createdAt))}</p>
          </div>
        ))}
      </div>
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      <form onSubmit={submit} className="flex items-end gap-2">
        <label className="min-w-0 flex-1">
          <span className="sr-only">Message</span>
          <textarea value={body} onChange={(event) => setBody(event.target.value)} maxLength={2000} rows={2} placeholder="Type a message..." className="w-full resize-y rounded-[var(--radius-md)] border border-border bg-bg p-3 text-sm" />
        </label>
        <button type="submit" disabled={!body.trim() || sending} className="rounded-[var(--radius-md)] bg-primary px-4 py-3 text-sm font-semibold text-primary-fg disabled:opacity-50">{sending ? "Sending..." : "Send"}</button>
      </form>
    </section>
  );
}
