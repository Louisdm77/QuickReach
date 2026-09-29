import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getActor } from "@/modules/identity/server";
import { getTicket } from "@/modules/support/server";
import { isAppError } from "@/platform/errors";
import { formatPhoneNational } from "@/platform/phone";
import { Card } from "@/ui";
import { AutoRefresh } from "../../../_components/action-button";
import { PageTitle } from "../../../_components/app-shell";
import { STATUS_FOR_STAFF, TicketThread, whenText } from "../../../_components/ticket-thread";
import { AgentReplyForm, StatusButton } from "../../_components/support-forms";
import { agentReplyAction, ticketStatusAction } from "../../support-actions";

export const metadata: Metadata = { title: "Conversation" };

/** One support conversation, with who wrote in and how to reach them. */
export default async function OpsTicketPage({ params }: PageProps<"/ops/support/[reference]">) {
  const { reference } = await params;
  const actor = await getActor();
  if (!actor) return null;
  const ticket = await getTicket(actor, reference).catch((error: unknown) => {
    if (isAppError(error) && error.kind === "not_found") notFound();
    throw error;
  });
  const who = ticket.requester;
  const statusAction = ticketStatusAction.bind(null, ticket.reference);
  return (
    <>
      <AutoRefresh seconds={30} />
      <PageTitle back={{ href: "/ops/support", label: "Support" }} sub={`${ticket.topic} · ${ticket.reference} · started ${whenText(ticket.createdAt)}`}>
        {ticket.subject}
      </PageTitle>
      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <div className="flex flex-col gap-5">
          <TicketThread messages={ticket.messages} />
          {ticket.status === "closed" ? (
            <Card>
              <p className="text-sm text-fg-muted">This conversation is closed. Reopen it to reply.</p>
            </Card>
          ) : (
            <Card>
              <AgentReplyForm action={agentReplyAction.bind(null, ticket.reference)} />
            </Card>
          )}
        </div>
        <div className="flex flex-col gap-3">
          <Card className="flex flex-col gap-2 text-sm">
            <h2 className="font-semibold">{STATUS_FOR_STAFF[ticket.status]}</h2>
            <p>
              <span className="font-bold">{who?.name}</span> <span className="text-fg-muted">({who?.role})</span>
            </p>
            {who?.phone && (
              <a href={`tel:${who.phone}`} className="font-bold text-primary">
                Call {formatPhoneNational(who.phone)}
              </a>
            )}
            {who?.email && (
              <a href={`mailto:${who.email}`} className="break-all font-bold text-primary">
                {who.email}
              </a>
            )}
            {ticket.linkedTo && <p className="text-fg-muted">About {ticket.linkedTo}</p>}
          </Card>
          {ticket.status !== "resolved" && ticket.status !== "closed" && <StatusButton action={statusAction} status="resolved" label="Mark as solved" />}
          {ticket.status !== "closed" && <StatusButton action={statusAction} status="closed" label="Close (no more replies)" />}
          {(ticket.status === "resolved" || ticket.status === "closed") && <StatusButton action={statusAction} status="open" label="Reopen" />}
        </div>
      </div>
    </>
  );
}
