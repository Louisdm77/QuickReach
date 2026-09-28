import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getAccountRole, getProfile, requireSession } from "@/modules/identity/server";
import { db } from "@/platform/db";
import { AppShell, PageTitle } from "../_components/app-shell";

export const metadata: Metadata = { title: "Get started" };

/** New accounts choose what they are here for. Each account is one thing. */
export default async function StartPage() {
  const session = await requireSession("/start");
  if (await getAccountRole(db(), session.userId)) redirect("/home");
  const profile = await getProfile(session.userId);

  return (
    <AppShell homeHref="/start">
      <PageTitle sub="Choose one. You can't change this later on the same account.">Welcome{profile?.displayName ? `, ${profile.displayName}` : ""}. What do you want to do?</PageTitle>
      <div className="grid gap-4 sm:grid-cols-3">
        <ChoiceCard
          href="/shop"
          title="I want to buy"
          text="Order from shops near you and a rider brings it to your door."
          icon={<path d="M5 6h3l3 14h14l3-10H10M13 26a1.5 1.5 0 1 0 0 .1M24 26a1.5 1.5 0 1 0 0 .1" />}
        />
        <ChoiceCard
          href="/business/new"
          title="I have a business"
          text="Get riders to deliver your orders from WhatsApp, Instagram or your shop."
          icon={<path d="M4 10h24l-2-6H6l-2 6Zm2 0v16h20V10M12 26v-8h8v8" />}
        />
        <ChoiceCard
          href="/rider/apply"
          title="I want to deliver"
          text="Ride with QuickReach and earn by delivering for businesses near you."
          icon={
            <>
              <circle cx="8" cy="22" r="4" />
              <circle cx="24" cy="22" r="4" />
              <path d="M8 22l5-9h6l5 9M16 13l-2-5h-4" />
            </>
          }
        />
      </div>
    </AppShell>
  );
}

function ChoiceCard({ href, title, text, icon }: { href: "/business/new" | "/rider/apply" | "/shop"; title: string; text: string; icon: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="group flex flex-col gap-3 rounded-[var(--radius-lg)] border-2 border-border bg-bg p-6 transition hover:border-primary focus-visible:border-primary"
    >
      <svg viewBox="0 0 32 32" className="h-12 w-12 fill-none stroke-primary" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {icon}
      </svg>
      <span className="text-xl font-bold">{title}</span>
      <span className="text-fg-muted">{text}</span>
      <span className="mt-auto font-semibold text-primary">Continue →</span>
    </Link>
  );
}
