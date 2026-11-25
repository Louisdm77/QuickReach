import type { Route } from "next";
import Link from "next/link";
import { requireSession } from "@/modules/identity/server";
import { listMyNotifications } from "@/modules/notifications/server";
import { PageTitle } from "../_components/app-shell";
import { whenText } from "../_components/ticket-thread";
import { MarkRead } from "./mark-read";

/** Everything Deliverr told this person, newest first. Opening the list marks it read. */
export default async function NotificationsPage() {
  const session = await requireSession("/notifications");
  const items = await listMyNotifications(session.userId);
  const unread = items.filter((n) => !n.read).length;

  return (
    <>
      <PageTitle sub={unread > 0 ? `${unread} new` : "Updates about your account, orders, deliveries and money."}>Notifications</PageTitle>
      <MarkRead when={unread > 0} />

      {items.length === 0 ? (
        <div className="rounded-[var(--radius-lg)] border border-dashed border-border bg-bg p-6 text-center text-fg-muted">
          Nothing yet. When something happens that you need to know about, it shows up here.
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((n) => (
            <li key={n.id}>
              <Link
                href={n.url as Route}
                className={`flex gap-3 rounded-[var(--radius-lg)] border p-4 active:scale-[0.99] ${n.read ? "border-border bg-bg" : "border-primary/40 bg-primary-soft"}`}
              >
                <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${n.read ? "bg-transparent" : "bg-danger"}`} aria-hidden />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="font-bold">
                    {!n.read && <span className="sr-only">New: </span>}
                    {n.title}
                  </span>
                  {n.body && <span className="text-sm text-fg-muted">{n.body}</span>}
                  <span className="text-xs text-fg-muted">{whenText(n.createdAt)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <p className="text-sm text-fg-muted">
        Want these on your phone too, even when Deliverr is closed?{" "}
        <Link href="/account" className="font-bold text-primary">
          Turn on phone alerts on your Account page
        </Link>
        .
      </p>
    </>
  );
}
