import type { TicketMessage, TicketStatus } from "@/modules/support";

const TIME = new Intl.DateTimeFormat("en-NG", { timeZone: "Africa/Lagos", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
export const whenText = (d: Date) => TIME.format(d);

export const STATUS_FOR_PERSON: Record<TicketStatus, string> = {
  open: "Waiting for QuickReach",
  pending_internal: "We're looking into it",
  pending_customer: "QuickReach replied",
  resolved: "Solved",
  closed: "Closed",
};

export const STATUS_FOR_STAFF: Record<TicketStatus, string> = {
  open: "Needs a reply",
  pending_internal: "Needs a reply",
  pending_customer: "Answered",
  resolved: "Solved",
  closed: "Closed",
};

/** A support conversation as chat bubbles: yours on the right, the other side on the left. */
export function TicketThread({ messages }: { messages: TicketMessage[] }) {
  return (
    <ol className="flex flex-col gap-3" aria-label="Messages">
      {messages.map((m) => {
        const mine = m.from === "you";
        return (
          <li key={m.id} className={`flex flex-col gap-1 ${mine ? "items-end" : "items-start"}`}>
            <span className="px-1 text-xs text-fg-muted">
              {mine ? "You" : (m.authorName ?? "QuickReach")} · {whenText(m.at)}
            </span>
            <div
              className={`max-w-[85%] whitespace-pre-wrap break-words rounded-[var(--radius-lg)] px-4 py-3 text-[15px] ${
                mine ? "rounded-br-sm bg-primary text-primary-fg" : "rounded-bl-sm border border-border bg-bg"
              }`}
            >
              {m.body}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
