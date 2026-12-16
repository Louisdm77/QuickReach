import type { Route } from "next";
import Link from "next/link";
import { requireSession } from "@/modules/identity/server";
import { getSupportContact, listMyTickets, SUPPORT_TOPICS } from "@/modules/support/server";
import { formatPhoneNational } from "@/platform/phone";
import { Card } from "@/ui";
import { PageTitle } from "../_components/app-shell";
import { STATUS_FOR_PERSON, whenText } from "../_components/ticket-thread";
import { openTicketAction } from "./actions";
import { NewTicketForm } from "./help-forms";

const TOPICS = Object.entries(SUPPORT_TOPICS).map(([value, label]) => ({ value, label }));

/** Help and support: ways to reach Dehlivar, a message form, and your conversations. */
export default async function HelpPage({ searchParams }: Partial<PageProps<"/help">> = {}) {
  const session = await requireSession("/help");
  const start = startingValues(searchParams ? await searchParams : {});
  const [contact, tickets] = await Promise.all([getSupportContact(), listMyTickets(session.userId)]);
  const ways = [
    contact.phone && { href: `tel:${contact.phone}`, label: "Call us", detail: formatPhoneNational(contact.phone), icon: PHONE },
    contact.whatsapp && { href: `https://wa.me/${contact.whatsapp.replace(/^\+/, "")}`, label: "WhatsApp", detail: formatPhoneNational(contact.whatsapp), icon: CHAT },
    contact.email && { href: `mailto:${contact.email}`, label: "Email", detail: contact.email, icon: MAIL },
  ].filter((w): w is { href: string; label: string; detail: string; icon: string } => Boolean(w));

  return (
    <>
      <PageTitle sub="We're here to help with orders, deliveries, payments and your account.">Help and support</PageTitle>

      {ways.length > 0 && (
        <section className="flex flex-col gap-2" aria-label="Contact Dehlivar">
          <div className={`grid gap-2 ${ways.length === 3 ? "sm:grid-cols-3" : ways.length === 2 ? "sm:grid-cols-2" : ""}`}>
            {ways.map((w) => (
              <a key={w.label} href={w.href} className="flex items-center gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-4" {...(w.href.startsWith("https") ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
                  <svg viewBox="0 0 24 24" className="h-5 w-5 fill-none stroke-current" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d={w.icon} />
                  </svg>
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="font-bold">{w.label}</span>
                  <span className="truncate text-sm text-fg-muted">{w.detail}</span>
                </span>
              </a>
            ))}
          </div>
          {contact.hours && <p className="text-sm text-fg-muted">Hours: {contact.hours}</p>}
        </section>
      )}

      {tickets.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg">Your conversations</h2>
          <ul className="flex flex-col gap-2">
            {tickets.map((t) => (
              <li key={t.reference}>
                <Link href={`/help/${t.reference}` as Route} className="flex items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-4">
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate font-bold">{t.subject}</span>
                    <span className="text-sm text-fg-muted">
                      {t.topic} · {whenText(t.lastMessageAt)}
                    </span>
                  </span>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${t.needsAttention ? "bg-danger text-white" : "bg-surface text-fg-muted"}`}>
                    {t.needsAttention ? "New reply" : STATUS_FOR_PERSON[t.status]}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div id="message" className="scroll-mt-4">
        <Card className="flex flex-col gap-3">
          <h2 className="text-lg">Send us a message</h2>
          <p className="text-sm text-fg-muted">We reply here and send a notification to your phone if you&apos;ve turned them on. You can keep chatting in the same conversation.</p>
          <NewTicketForm action={openTicketAction} topics={TOPICS} start={start} />
        </Card>
      </div>
    </>
  );
}

const PHONE = "M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2";
const CHAT = "M4 12a8 8 0 1 1 3.3 6.5L4 20l1.2-3.6A8 8 0 0 1 4 12Z";
const MAIL = "M3 6h18v12H3ZM3 7l9 6 9-6";

/** A link from elsewhere in the app (for example a rider's job page) can fill in the topic and number. Anything unexpected is ignored. */
function startingValues(params: Record<string, string | string[] | undefined>): { topic?: string; reference?: string } {
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
  const topic = one(params.topic);
  const reference = one(params.ref)?.trim().toUpperCase();
  return {
    ...(topic && topic in SUPPORT_TOPICS ? { topic } : {}),
    ...(reference && /^[A-Z]{2,4}-[2-9A-HJKMNP-Z]{7}$/.test(reference) ? { reference } : {}),
  };
}
