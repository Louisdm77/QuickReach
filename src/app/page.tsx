import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/modules/identity/server";
import { buttonClasses } from "@/ui";
import { Logo } from "./_components/app-shell";
import { RiderWithParcel, ShoppingBag } from "./_components/illustrations";
import { LegalLinks } from "./_components/legal-page";

export default async function LandingPage() {
  if (await getSession().catch(() => null)) redirect("/home");
  return (
    <div className="flex min-h-full flex-1 flex-col bg-surface">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 py-4">
        <Logo size="lg" />
        <Link href="/sign-in" className="flex min-h-11 items-center rounded-full border-2 border-border bg-bg px-4 text-sm font-bold">
          Sign in
        </Link>
      </header>
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-8 px-4 pb-12 pt-4">
        <section className="flex flex-col gap-6 rounded-[28px] bg-primary px-6 py-8 text-primary-fg sm:px-10 sm:py-12">
          <h1 className="max-w-2xl text-[40px] leading-[1.05] sm:text-6xl">Send it, sell it, get it delivered.</h1>
          <p className="max-w-xl text-lg opacity-90">
            Send a package to anyone in town, order from shops near you, or get riders for your business&apos;s orders. See the price upfront and track it to
            the door.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link href="/sign-up" className={buttonClasses("accent")}>
              Get started
            </Link>
            <Link href="/sign-in" className="inline-flex min-h-12 items-center justify-center rounded-[var(--radius-md)] border-2 border-primary-fg/40 px-5 font-bold">
              I have an account
            </Link>
          </div>
        </section>

        <section className="grid gap-3 sm:grid-cols-2">
          <Link href="/sign-up?as=customer" className="flex flex-col gap-2 rounded-[var(--radius-lg)] bg-accent p-5 text-accent-fg">
            <RiderWithParcel />
            <span className="font-display text-2xl font-extrabold">Send a package</span>
            <span>A rider collects it from you and takes it anywhere in town.</span>
          </Link>
          <Link href="/sign-up?as=customer" className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-border bg-bg p-5">
            <span className="text-primary">
              <ShoppingBag />
            </span>
            <span className="font-display text-2xl font-extrabold">Order from shops</span>
            <span className="text-fg-muted">Food, groceries and more from verified shops near you.</span>
          </Link>
        </section>

        <section className="grid gap-3 sm:grid-cols-3" aria-label="How it works">
          {[
            ["1", "Request", "Set where it's going and see the price."],
            ["2", "Rider collects", "A nearby rider picks up with a pickup code."],
            ["3", "Delivered", "The receiver gives the rider their delivery code."],
          ].map(([n, title, text]) => (
            <div key={n} className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-border bg-bg p-5">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-accent font-display font-extrabold text-accent-fg">{n}</span>
              <span className="font-display text-lg font-extrabold">{title}</span>
              <span className="text-sm text-fg-muted">{text}</span>
            </div>
          ))}
        </section>

        <div className="grid gap-3 sm:grid-cols-3">
          <Link href="/sign-up?as=customer" className="flex items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-5">
            <span className="flex flex-col">
              <span className="font-bold">Need something delivered?</span>
              <span className="text-sm text-fg-muted">Send packages and order from shops near you.</span>
            </span>
            <span className="font-bold text-primary">Join →</span>
          </Link>
          <Link href="/sign-up?as=business" className="flex items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-5">
            <span className="flex flex-col">
              <span className="font-bold">Have a business?</span>
              <span className="text-sm text-fg-muted">Get riders for your orders and sell in the Doorly shop.</span>
            </span>
            <span className="font-bold text-primary">Start →</span>
          </Link>
          <Link href="/sign-up?as=rider" className="flex items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-5">
            <span className="flex flex-col">
              <span className="font-bold">Want to ride with us?</span>
              <span className="text-sm text-fg-muted">Earn by delivering for people and businesses near you.</span>
            </span>
            <span className="font-bold text-primary">Apply →</span>
          </Link>
        </div>
      </main>
      <footer className="mx-auto w-full max-w-5xl px-4 pb-8">
        <LegalLinks />
      </footer>
    </div>
  );
}
