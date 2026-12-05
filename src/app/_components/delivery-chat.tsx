"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Image from "next/image";
import {
  getDeliveryChatAction, markDeliveryChatReadAction, sendDeliveryChatAction,
  updateDeliveryChatPresenceAction,
} from "../_lib/delivery-chat-actions";

type Message = {
  id: string;
  senderUserId: string;
  body: string;
  createdAt: Date | string;
  deliveredAt: Date | string | null;
  readAt: Date | string | null;
  mine: boolean;
};
type Participant = {
  name: string;
  avatarUrl: string | null;
  online: boolean;
  typing: boolean;
  lastSeenAt: Date | string | null;
};
const clock = new Intl.DateTimeFormat("en-NG", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });

export function DeliveryChat({ reference }: { reference: string }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [participant, setParticipant] = useState<Participant | null>(null);
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [sending, startSending] = useTransition();
  const sectionRef = useRef<HTMLDivElement>(null);
  const typingRef = useRef(false);
  const lastTypingUpdateRef = useRef(0);

  const refresh = useCallback(async () => {
    const result = await getDeliveryChatAction(reference);
    if (result.error) { setError(result.error); return; }
    setError(null);
    setParticipant(result.otherParticipant as Participant | null);
    setMessages((result.messages as Message[]).reverse());
  }, [reference]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const result = await getDeliveryChatAction(reference);
      if (!active) return;
      if (result.error) { setError(result.error); return; }
      setError(null);
      setParticipant(result.otherParticipant as Participant | null);
      setMessages((result.messages as Message[]).reverse());
      void updateDeliveryChatPresenceAction(reference, typingRef.current);
    };
    void load();
    const timer = window.setInterval(() => { void load(); }, 3000);
    const presenceTimer = window.setInterval(() => {
      void updateDeliveryChatPresenceAction(reference, typingRef.current);
    }, 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.clearInterval(presenceTimer);
      void updateDeliveryChatPresenceAction(reference, false);
    };
  }, [reference]);

  // A message is marked read only while the chat is deliberately open and
  // that individual message is substantially visible in the message viewport.
  useEffect(() => {
    const node = sectionRef.current;
    if (!isOpen || document.visibilityState !== "visible" || !node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      const visibleIds = entries
        .filter((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.7)
        .map((entry) => (entry.target as HTMLElement).dataset.chatMessageId)
        .filter((id): id is string => Boolean(id));
      if (visibleIds.length > 0) {
        void markDeliveryChatReadAction(reference, visibleIds).then(() => refresh());
      }
    }, { root: node, threshold: [0.7] });
    node.querySelectorAll<HTMLElement>('[data-chat-message-id][data-unread="true"]').forEach((message) => observer.observe(message));
    return () => observer.disconnect();
  }, [isOpen, reference, refresh, messages]);

  function updateTyping(value: string) {
    setBody(value);
    const now = Date.now();
    if (value.trim() && (!typingRef.current || now - lastTypingUpdateRef.current > 2000)) {
      typingRef.current = true;
      lastTypingUpdateRef.current = now;
      void updateDeliveryChatPresenceAction(reference, true);
    } else if (!value.trim() && typingRef.current) {
      typingRef.current = false;
      void updateDeliveryChatPresenceAction(reference, false);
    }
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = body.trim();
    if (!value || sending) return;
    startSending(async () => {
      const result = await sendDeliveryChatAction(reference, value);
      if (!result.ok) { setError(result.error); return; }
      setMessages((current) => [...current.filter((message) => message.id !== result.message.id), result.message as Message]);
      setBody("");
      typingRef.current = false;
      void updateDeliveryChatPresenceAction(reference, false);
      setError(null);
      await refresh();
    });
  }

  const status = participant?.typing ? "Typing…" : participant?.online ? "Online" : "Offline";
  const unreadCount = messages.filter((message) => !message.mine && !message.readAt).length;

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        aria-label={isOpen ? "Close delivery chat" : unreadCount ? `Open delivery chat, ${unreadCount} unread messages` : "Open delivery chat"}
        aria-expanded={isOpen}
        className="fixed bottom-24 right-20 z-50 flex h-14 w-14 items-center justify-center rounded-full bg-primary text-primary-fg shadow-lg ring-2 ring-bg transition hover:scale-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8A8.5 8.5 0 0 1 8.7 3.9a8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z" />
        </svg>
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 flex h-6 min-w-6 items-center justify-center rounded-full border-2 border-bg bg-danger px-1 text-[11px] font-extrabold text-white" aria-hidden>
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <section className="fixed bottom-40 right-3 z-50 flex max-h-[min(70vh,34rem)] w-[min(92vw,24rem)] flex-col gap-3 overflow-hidden rounded-2xl border border-border bg-bg p-4 shadow-2xl" aria-label="Delivery chat">
          <header className="flex items-center gap-3 border-b border-border pb-3">
            {participant?.avatarUrl ? (
              <Image src={participant.avatarUrl} alt="" width={40} height={40} unoptimized className="h-10 w-10 rounded-full object-cover" />
            ) : (
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface text-sm font-bold text-fg-muted" aria-hidden>
                {participant?.name?.slice(0, 1).toUpperCase() ?? "?"}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <h2 className="font-semibold">Messages{unreadCount > 0 ? ` · ${unreadCount} unread` : ""}</h2>
              <p className="flex items-center gap-1.5 text-xs text-fg-muted">
                <span className={"h-2 w-2 rounded-full " + (participant?.online ? "bg-success" : "bg-border")} />
                {participant?.name ?? "Delivery participant"} · {status}
              </p>
            </div>
            <button type="button" onClick={() => setIsOpen(false)} aria-label="Close chat" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border text-lg text-fg-muted hover:bg-surface">×</button>
          </header>
          <div ref={sectionRef} className="flex min-h-24 flex-1 flex-col gap-2 overflow-y-auto rounded-[var(--radius-md)] bg-surface p-3" aria-live="polite">
            {messages.length === 0 ? <p className="text-sm text-fg-muted">No messages yet. Start the conversation.</p> : messages.map((message) => (
              <div key={message.id} data-chat-message-id={message.id} data-unread={!message.mine && !message.readAt ? "true" : "false"} className={message.mine ? "ml-8 self-end rounded-xl bg-primary px-3 py-2 text-primary-fg" : "mr-8 self-start rounded-xl border border-border bg-bg px-3 py-2"}>
                <p className="whitespace-pre-wrap break-words text-sm">{message.body}</p>
                <div className={"mt-1 flex items-center justify-end gap-1 text-[10px] " + (message.mine ? "opacity-75" : "text-fg-muted")}>
                  <span>{clock.format(new Date(message.createdAt))}</span>
                  {message.mine && (
                    <span aria-label={message.readAt ? "Read" : message.deliveredAt ? "Delivered" : "Sent"} title={message.readAt ? "Read" : message.deliveredAt ? "Delivered" : "Sent"}>
                      {message.deliveredAt ? (
                        <svg viewBox="0 0 18 12" className={"h-3 w-[18px] " + (message.readAt ? "text-sky-300" : "text-current")} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                          <path d="m1 6 3 3 6-6" /><path d="m7 6 3 3 7-7" />
                        </svg>
                      ) : (
                        <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                          <path d="m2 6 3 3 5-6" />
                        </svg>
                      )}
                    </span>
                  )}
                </div>
              </div>
            ))}
            {participant?.typing && <p className="text-xs text-fg-muted">{participant.name} is typing…</p>}
          </div>
          {error && <p className="text-sm text-danger" role="alert">{error}</p>}
          <form onSubmit={submit} className="flex items-end gap-2">
            <label className="min-w-0 flex-1">
              <span className="sr-only">Message</span>
              <textarea value={body} onChange={(event) => updateTyping(event.target.value)} onBlur={() => { typingRef.current = false; void updateDeliveryChatPresenceAction(reference, false); }} maxLength={2000} rows={2} placeholder="Type a message..." className="w-full resize-y rounded-[var(--radius-md)] border border-border bg-bg p-3 text-sm" />
            </label>
            <button type="submit" disabled={!body.trim() || sending} className="rounded-[var(--radius-md)] bg-primary px-4 py-3 text-sm font-semibold text-primary-fg disabled:opacity-50">{sending ? "Sending..." : "Send"}</button>
          </form>
        </section>
      )}
    </>
  );
}
