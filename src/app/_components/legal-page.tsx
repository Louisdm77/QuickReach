import Link from "next/link";
import type { ReactNode } from "react";
import { getSupportContact } from "@/modules/support/server";
import { formatPhoneNational } from "@/platform/phone";
import { Logo } from "@/ui";

export const LEGAL_LINKS = [
  { href: "/terms", label: "Terms of use" },
  { href: "/privacy", label: "Privacy notice" },
  { href: "/refunds", label: "Refund policy" },
] as const;

/**
 * The frame for the public Terms, Privacy and Refund pages (readable signed in
 * or out). Small, compact text like most apps' legal pages; the support contact
 * details set in Admin, Support are shown at the bottom so people who aren't
 * signed in can still reach us.
 */
export async function LegalPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  const contact = await getSupportContact();
  const ways = [
    contact.phone && { href: `tel:${contact.phone}`, label: "Call", detail: formatPhoneNational(contact.phone) },
    contact.whatsapp && { href: `https://wa.me/${contact.whatsapp.replace(/^\+/, "")}`, label: "WhatsApp", detail: formatPhoneNational(contact.whatsapp) },
    contact.email && { href: `mailto:${contact.email}`, label: "Email", detail: contact.email },
  ].filter((w): w is { href: string; label: string; detail: string } => Boolean(w));

  return (
    <div className="flex min-h-full flex-1 flex-col bg-surface">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between px-4 py-3">
        <Logo />
        <Link href="/" className="flex min-h-10 items-center rounded-full border-2 border-border bg-bg px-4 text-sm font-bold">
          Home
        </Link>
      </header>
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-3 px-4 pb-10">
        <div className="flex flex-col">
          <h1 className="text-2xl">{title}</h1>
          <p className="text-xs text-fg-muted">Last updated {updated}</p>
        </div>
        <p className="rounded-[var(--radius-sm)] bg-accent-soft px-3 py-2 text-xs">Draft: being reviewed by a lawyer and may change. Changes will be dated here.</p>
        <article className="flex flex-col gap-4 rounded-[var(--radius-md)] border border-border bg-bg p-4 text-sm leading-normal [&_h2]:text-base [&_h2]:font-extrabold [&_li]:ml-4 [&_li]:list-disc [&_section]:flex [&_section]:flex-col [&_section]:gap-1 [&_ul]:flex [&_ul]:flex-col [&_ul]:gap-0.5">
          {children}
          <section>
            <h2>Contact us</h2>
            {ways.length > 0 ? (
              <ul>
                {ways.map((w) => (
                  <li key={w.label}>
                    {w.label}:{" "}
                    <a href={w.href} className="font-semibold text-primary" {...(w.href.startsWith("https") ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
                      {w.detail}
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
            {contact.hours && <p className="text-fg-muted">Hours: {contact.hours}</p>}
            <p>
              Have an account? You can also send us a message from{" "}
              <Link href="/help" className="font-semibold text-primary">
                Help
              </Link>{" "}
              in the app.
            </p>
          </section>
        </article>
        <LegalLinks />
      </main>
    </div>
  );
}

export function LegalLinks() {
  return (
    <nav aria-label="Legal" className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-muted">
      {LEGAL_LINKS.map((l) => (
        <Link key={l.href} href={l.href} className="underline-offset-4 hover:underline">
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
