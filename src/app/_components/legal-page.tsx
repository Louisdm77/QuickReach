import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/ui";

export const LEGAL_LINKS = [
  { href: "/terms", label: "Terms of use" },
  { href: "/privacy", label: "Privacy notice" },
  { href: "/refunds", label: "Refund policy" },
] as const;

/** The frame for the public Terms, Privacy and Refund pages (readable signed in or out). */
export function LegalPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-1 flex-col bg-surface">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between px-4 py-4">
        <Logo size="lg" />
        <Link href="/" className="flex min-h-11 items-center rounded-full border-2 border-border bg-bg px-4 text-sm font-bold">
          Home
        </Link>
      </header>
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 px-4 pb-12">
        <div className="flex flex-col gap-1">
          <h1 className="text-3xl">{title}</h1>
          <p className="text-sm text-fg-muted">Last updated {updated}</p>
        </div>
        <p className="rounded-[var(--radius-md)] bg-accent-soft p-4 text-sm">
          Draft: this page explains how QuickReach works today in plain words. It is being reviewed by a lawyer and may change. We will say on this page
          when it does.
        </p>
        <article className="flex flex-col gap-5 rounded-[var(--radius-lg)] border border-border bg-bg p-5 leading-relaxed [&_h2]:text-xl [&_h2]:font-extrabold [&_li]:ml-5 [&_li]:list-disc [&_section]:flex [&_section]:flex-col [&_section]:gap-2 [&_ul]:flex [&_ul]:flex-col [&_ul]:gap-1">
          {children}
        </article>
        <LegalLinks />
      </main>
    </div>
  );
}

export function LegalLinks() {
  return (
    <nav aria-label="Legal" className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-fg-muted">
      {LEGAL_LINKS.map((l) => (
        <Link key={l.href} href={l.href} className="underline-offset-4 hover:underline">
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
