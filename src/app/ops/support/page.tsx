import type { Metadata, Route } from "next";
import Link from "next/link";
import { getActor } from "@/modules/identity/server";
import { getSupportContact, listTickets, type TicketFilter } from "@/modules/support/server";
import { formatPhoneNational } from "@/platform/phone";
import { Card } from "@/ui";
import { AutoRefresh } from "../../_components/action-button";
import { STATUS_FOR_STAFF, whenText } from "../../_components/ticket-thread";
import { DetailsForm } from "../../account/profile-forms";
import { fullestTab } from "../_components/queue-tabs";
import { supportContactAction } from "../support-actions";

export const metadata: Metadata = { title: "Support" };

const FILTERS: { key: TicketFilter; label: string }[] = [
  { key: "waiting", label: "Needs a reply" },
  { key: "answered", label: "Answered" },
  { key: "done", label: "Solved" },
];

/** The support inbox: conversations waiting for an answer first, and the contact details everyone sees. */
export default async function OpsSupportPage({ searchParams }: PageProps<"/ops/support">) {
  const actor = await getActor();
  if (!actor) return null;
  const { view: raw } = await searchParams;
  const [waiting, answered, done, contact] = await Promise.all([
    listTickets(actor, "waiting"),
    listTickets(actor, "answered"),
    listTickets(actor, "done"),
    getSupportContact(),
  ]);
  const lists: Record<TicketFilter, typeof waiting> = { waiting, answered, done };
  const view = fullestTab<TicketFilter>(raw, { waiting: waiting.length, answered: answered.length, done: done.length }, ["waiting", "answered", "done"]);
  const tickets = lists[view];

  return (
    <>
      <AutoRefresh seconds={30} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Support</h1>
        <div className="flex gap-1 rounded-[var(--radius-md)] border border-border bg-bg p-1 text-sm font-semibold">
          {FILTERS.map((f) => (
            <Link
              key={f.key}
              href={`/ops/support?view=${f.key}` as Route}
              className={`rounded-[var(--radius-sm)] px-3 py-1.5 ${view === f.key ? "bg-primary text-primary-fg" : "text-fg-muted"}`}
            >
              {f.label} ({lists[f.key].length})
            </Link>
          ))}
        </div>
      </div>

      {tickets.length === 0 ? (
        <Card>
          <p className="text-fg-muted">{view === "waiting" ? "Nobody is waiting for a reply. " : "Nothing here yet."}</p>
        </Card>
      ) : (
        <ul className="flex flex-col gap-2">
          {tickets.map((t) => (
            <li key={t.reference}>
              <Link href={`/ops/support/${t.reference}` as Route} className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-4">
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate font-bold">{t.subject}</span>
                  <span className="text-sm text-fg-muted">
                    {t.requester?.name} ({t.requester?.role}) · {t.topic} · {whenText(t.lastMessageAt)}
                  </span>
                </span>
                <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${t.needsAttention ? "bg-danger text-white" : "bg-surface text-fg-muted"}`}>
                  {STATUS_FOR_STAFF[t.status]}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <Card className="flex flex-col gap-3">
        <h2 className="font-semibold">Contact details on the Help page</h2>
        <p className="text-sm text-fg-muted">
          Everyone sees these on their Help page, with buttons to call, WhatsApp or email. Leave a box empty to hide it.
          {!contact.phone && !contact.whatsapp && !contact.email ? " None are set yet, so people can only send a message." : ""}
        </p>
        <DetailsForm
          action={supportContactAction}
          fields={[
            { name: "phone", label: "Phone to call", type: "tel", value: contact.phone ? formatPhoneNational(contact.phone) : "" },
            { name: "whatsapp", label: "WhatsApp number", type: "tel", value: contact.whatsapp ? formatPhoneNational(contact.whatsapp) : "" },
            { name: "email", label: "Email", type: "email", value: contact.email ?? "" },
            { name: "hours", label: "Opening hours", value: contact.hours ?? "", hint: "For example: Mon to Sat, 8am to 8pm" },
          ]}
        />
      </Card>
    </>
  );
}
