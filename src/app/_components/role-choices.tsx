import type { Route } from "next";
import Link from "next/link";

/**
 * The three things people come to Dehlivar for. Chosen before signing up;
 * each account is one of them.
 */
export const SIGN_UP_ROLES = ["customer", "business", "rider"] as const;
export type SignUpRole = (typeof SIGN_UP_ROLES)[number];

export const isSignUpRole = (v: unknown): v is SignUpRole => typeof v === "string" && (SIGN_UP_ROLES as readonly string[]).includes(v);

/** Where a new account of each kind goes first. */
export const FIRST_PAGE: Record<SignUpRole, "/start/customer" | "/business/new" | "/rider/apply"> = {
  customer: "/start/customer",
  business: "/business/new",
  rider: "/rider/apply",
};

export const ROLE_CHOICE: Record<SignUpRole, { title: string; text: string; icon: React.ReactNode }> = {
  customer: {
    title: "I want to buy or send",
    text: "Order from shops near you, or send a package to someone. A rider brings it to the door.",
    icon: <path d="M5 6h3l3 14h14l3-10H10M13 26a1.5 1.5 0 1 0 0 .1M24 26a1.5 1.5 0 1 0 0 .1" />,
  },
  business: {
    title: "I have a business",
    text: "Get riders to deliver your orders from WhatsApp, Instagram or your shop, and sell in the Dehlivar shop.",
    icon: <path d="M4 10h24l-2-6H6l-2 6Zm2 0v16h20V10M12 26v-8h8v8" />,
  },
  rider: {
    title: "I want to deliver",
    text: "Ride with Dehlivar and earn by delivering for people and businesses near you.",
    icon: (
      <>
        <circle cx="8" cy="22" r="4" />
        <circle cx="24" cy="22" r="4" />
        <path d="M8 22l5-9h6l5 9M16 13l-2-5h-4" />
      </>
    ),
  },
};

const cardClass = "group flex h-full w-full flex-col gap-3 rounded-[var(--radius-lg)] border-2 border-border bg-bg p-5 text-left transition hover:border-primary focus-visible:border-primary";

/** One card per kind of account. Customer role assignment is an explicit POST. */
/** Customers green, businesses orange, riders purple (the same colours as icons elsewhere). */
const ROLE_TONE: Record<SignUpRole, string> = { customer: "stroke-tone-green", business: "stroke-tone-orange", rider: "stroke-tone-purple" };

export function RoleCards({ hrefFor, customerHref }: { hrefFor: (role: SignUpRole) => string; customerHref?: string }) {
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      {SIGN_UP_ROLES.map((role) => {
        const c = ROLE_CHOICE[role];
        const card = (
          <>
            <svg viewBox="0 0 32 32" className={`h-11 w-11 fill-none ${ROLE_TONE[role]}`} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              {c.icon}
            </svg>
            <span className="text-lg font-bold">{c.title}</span>
            <span className="text-sm text-fg-muted">{c.text}</span>
            <span className="mt-auto font-semibold text-primary">Continue →</span>
          </>
        );

        return role === "customer" && customerHref ? (
          <Link key={role} href={customerHref as Route} className={cardClass}>
            {card}
          </Link>
        ) : role === "customer" ? (
          <form key={role} action="/start/customer" method="post">
            <button type="submit" className={cardClass}>{card}</button>
          </form>
        ) : (
          <Link key={role} href={hrefFor(role) as Route} className={cardClass}>
            {card}
          </Link>
        );
      })}
    </div>
  );
}
