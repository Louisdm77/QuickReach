import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/modules/identity/server";
import { buttonClasses } from "@/ui";
import { Logo } from "./_components/app-shell";

export default async function LandingPage() {
  if (await getSession()) redirect("/home");
  return (
    <div className="flex min-h-full flex-1 flex-col bg-surface">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 py-4">
        <Logo size="lg" />
        <Link href="/sign-in" className="text-sm font-semibold text-primary">
          Sign in
        </Link>
      </header>
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-10 px-4 py-10">
        <section className="flex max-w-2xl flex-col gap-5">
          <h1 className="text-4xl font-bold leading-tight sm:text-5xl">Deliveries for your business, done.</h1>
          <p className="text-lg text-fg-muted">
            Got an order on WhatsApp or Instagram? Request a QuickReach rider, see the price upfront, and track it to your customer&apos;s door.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link href="/sign-up" className={buttonClasses("primary")}>
              Create an account
            </Link>
            <Link href="/sign-in" className={buttonClasses("secondary")}>
              Sign in
            </Link>
          </div>
        </section>
        <section className="grid gap-4 sm:grid-cols-3">
          {[
            ["1", "Request", "Enter your customer's address and see the price."],
            ["2", "Rider collects", "A nearby rider picks up with your pickup code."],
            ["3", "Delivered", "Your customer gives the rider their delivery code."],
          ].map(([n, title, text]) => (
            <div key={n} className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-border bg-bg p-5">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary font-bold text-primary-fg">{n}</span>
              <span className="font-bold">{title}</span>
              <span className="text-sm text-fg-muted">{text}</span>
            </div>
          ))}
        </section>
        <p className="text-sm text-fg-muted">
          Want to ride with QuickReach?{" "}
          <Link href="/sign-up" className="font-semibold text-primary">
            Create an account and choose &quot;I want to deliver&quot;.
          </Link>
        </p>
      </main>
    </div>
  );
}
