import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireSession } from "@/modules/identity/server";
import { getMyTicket } from "@/modules/support/server";
import { isAppError } from "@/platform/errors";
import { Alert, Card } from "@/ui";
import { AutoRefresh } from "../../_components/action-button";
import { PageTitle } from "../../_components/app-shell";
import { STATUS_FOR_PERSON, TicketThread } from "../../_components/ticket-thread";
import { replyTicketAction } from "../actions";
import { ReplyForm } from "../help-forms";

export const metadata: Metadata = { title: "Conversation" };

/** One conversation with QuickReach support. */
export default async function TicketPage({ params, searchParams }: PageProps<"/help/[reference]">) {
  const { reference } = await params;
  const { sent } = await searchParams;
  const session = await requireSession(`/help/${reference}`);
  const ticket = await getMyTicket(session.userId, reference).catch((error: unknown) => {
    if (isAppError(error) && error.kind === "not_found") notFound();
    throw error;
  });
  const done = ticket.status === "closed";
  return (
    <>
      <PageTitle back={{ href: "/help", label: "Help" }} sub={`${ticket.topic} · ${ticket.reference}${ticket.linkedTo ? ` · about ${ticket.linkedTo}` : ""}`}>
        {ticket.subject}
      </PageTitle>
      {sent && <Alert tone="success">Message sent. We&apos;ll reply here as soon as we can.</Alert>}
      <p className="w-fit rounded-full bg-bg px-3 py-1 text-sm font-bold text-fg-muted">{STATUS_FOR_PERSON[ticket.status]}</p>
      <TicketThread messages={ticket.messages} />
      {done ? (
        <Card>
          <p className="text-sm text-fg-muted">This conversation is closed. Start a new one from the Help page if you still need help.</p>
        </Card>
      ) : (
        <Card>
          <ReplyForm action={replyTicketAction.bind(null, ticket.reference)} />
        </Card>
      )}
      {!done && <AutoRefresh seconds={20} />}
    </>
  );
}
