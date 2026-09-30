import type { Metadata } from "next";
import Link from "next/link";
import { listShops } from "@/modules/catalog/server";
import { listCities } from "@/modules/geo/server";
import { getProfile } from "@/modules/identity/server";
import { pushPublicKey } from "@/modules/notifications/server";
import { getMyAddress } from "@/modules/orders/server";
import { shopRatings } from "@/modules/reviews/server";
import { customerOrGate } from "../_components/customer-gate";
import { EmptyBox, RiderWithParcel, ShoppingBag } from "../_components/illustrations";
import { PushToggle } from "../_components/push-toggle";
import { RatingBadge } from "../_components/stars";

export const metadata: Metadata = { title: "Home" };

/** The customer's home: send a package, or order from verified shops in their city. */
export default async function ShopsPage({ searchParams }: PageProps<"/shop">) {
  const { actor, gate } = await customerOrGate("/shop");
  if (!actor) return gate;
  const query = await searchParams;
  const cities = (await listCities()).filter((c) => c.status === "pilot" || c.status === "live");
  const wanted = typeof query.city === "string" ? query.city : "";
  const city = cities.find((c) => c.id === wanted) ?? cities[0] ?? null;
  const search = typeof query.q === "string" ? query.q.slice(0, 60) : "";
  const [shops, profile, home, pushKey] = await Promise.all([
    city ? listShops(city.id, search || null) : Promise.resolve([]),
    getProfile(actor.userId),
    getMyAddress(actor),
    pushPublicKey().catch(() => null),
  ]);
  const firstName = profile?.displayName.split(" ")[0] ?? "";

  const kinds = [...new Set(shops.map((s) => s.kind))].slice(0, 8);
  // One query for every shop's stars; if it fails, the shops still show (without stars).
  const ratings = await shopRatings(shops.map((s) => s.id)).catch(() => new Map<string, { average: number | null; count: number }>());
  const cityParam = city ? `city=${city.id}&` : "";

  return (
    <>
      <Link href="/address" className="flex w-fit max-w-full min-h-11 items-center gap-2 rounded-full border border-border bg-bg py-1.5 pl-1.5 pr-4">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
          <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21Z" />
            <circle cx="12" cy="9.5" r="2.5" />
          </svg>
        </span>
        <span className="flex min-w-0 flex-col leading-tight">
          <span className="text-[11px] text-fg-muted">Deliver to</span>
          <span className="truncate text-sm font-bold">{home ? [home.line1, home.area].filter(Boolean).join(", ") : "Add your address"}</span>
        </span>
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0 fill-none stroke-current" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="m6 9 6 6 6-6" />
        </svg>
      </Link>

      {!home && (
        <Link href="/address" className="flex items-center justify-between gap-3 rounded-[var(--radius-lg)] border-2 border-primary bg-primary-soft p-4">
          <span className="flex flex-col">
            <span className="font-bold">Where should we deliver?</span>
            <span className="text-sm text-fg-muted">Save your address once, and we fill it in for every order.</span>
          </span>
          <span className="shrink-0 font-bold text-primary">Add →</span>
        </Link>
      )}
      {home && pushKey && <PushToggle publicKey={pushKey} variant="banner" reason="Know the moment your order or package moves on, without keeping the app open." />}

      <h1 className="text-[30px] leading-[1.1]">
        {greeting()}
        {firstName ? `, ${firstName}` : ""}.
        <br />
        What are we moving today?
      </h1>

      <div className="grid grid-cols-2 gap-3">
        <Link href="/send/new" className="flex min-h-48 flex-col gap-2.5 rounded-[var(--radius-lg)] bg-accent p-4 text-accent-fg">
          <RiderWithParcel />
          <span className="font-display text-xl font-extrabold leading-tight">Send a package</span>
          <span className="text-sm leading-snug">To anyone in {city?.name ?? "town"}. Picked up at your door.</span>
        </Link>
        <a href="#shops" className="flex min-h-48 flex-col gap-2.5 rounded-[var(--radius-lg)] bg-primary p-4 text-primary-fg">
          <ShoppingBag />
          <span className="font-display text-xl font-extrabold leading-tight">Order from shops</span>
          <span className="text-sm leading-snug opacity-90">Food, groceries and more, brought to you.</span>
        </a>
      </div>

      <form className="flex gap-2" role="search" id="shops">
        {cities.length > 1 ? (
          <select name="city" defaultValue={city?.id} aria-label="City" className="min-h-12 rounded-[var(--radius-md)] border border-border bg-bg px-3 font-bold">
            {cities.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        ) : (
          city && <input type="hidden" name="city" value={city.id} />
        )}
        <label className="relative flex-1">
          <span className="sr-only">Search shops or items</span>
          <svg viewBox="0 0 24 24" className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 fill-none stroke-fg-muted" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            name="q"
            type="search"
            defaultValue={search}
            placeholder="Search shops or items"
            className="min-h-12 w-full rounded-full border border-border bg-bg pl-11 pr-4 text-base outline-none focus:border-primary"
          />
        </label>
        <button type="submit" className="min-h-12 rounded-full bg-fg px-5 font-bold text-bg">
          Go
        </button>
      </form>

      {kinds.length > 1 && (
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
          <Link
            href={`/shop?${cityParam}`.replace(/[?&]$/, "") as "/shop"}
            className={`whitespace-nowrap rounded-full border px-4 py-2 text-sm font-bold ${search ? "border-border bg-bg" : "border-fg bg-fg text-bg"}`}
          >
            All
          </Link>
          {kinds.map((k) => (
            <Link
              key={k}
              href={`/shop?${cityParam}q=${encodeURIComponent(k)}` as "/shop"}
              className={`whitespace-nowrap rounded-full border px-4 py-2 text-sm font-bold ${search === k ? "border-fg bg-fg text-bg" : "border-border bg-bg"}`}
            >
              {k}
            </Link>
          ))}
        </div>
      )}

      <div className="flex items-baseline justify-between">
        <h2 className="text-xl font-extrabold">{search ? `Results for "${search}"` : "Shops near you"}</h2>
        {search && (
          <Link href="/shop" className="text-sm font-bold text-primary">
            Clear
          </Link>
        )}
      </div>

      {!city && <p className="text-fg-muted">QuickReach isn&apos;t delivering in any city yet. Please check back soon.</p>}
      {city && shops.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-[var(--radius-lg)] border border-dashed border-border bg-bg p-8 text-center text-fg-muted">
          <EmptyBox />
          <p>{search ? `No shops in ${city.name} match "${search}".` : `No shops are open in ${city.name} yet. Please check back soon.`}</p>
        </div>
      )}

      <ul className="grid gap-4 sm:grid-cols-2">
        {shops.map((s, i) => (
          <li key={s.slug}>
            <Link href={`/shop/${s.slug}`} className="block overflow-hidden rounded-[var(--radius-lg)] border border-border bg-bg transition hover:border-fg/30">
              <div className={`relative flex h-32 items-center justify-center ${TINTS[i % TINTS.length]}`}>
                {s.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- photos come from our storage
                  <img src={s.imageUrl} alt="" className="h-full w-full object-cover" />
                ) : (
                  <span className="font-display text-5xl font-extrabold opacity-70" aria-hidden>
                    {s.name.slice(0, 1)}
                  </span>
                )}
                <span className="absolute left-3 top-3 flex items-center gap-1 rounded-full bg-bg px-2.5 py-1 text-xs font-bold text-fg">
                  <svg viewBox="0 0 24 24" className="h-3 w-3 fill-none stroke-primary" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="m5 12 5 5 9-10" />
                  </svg>
                  Verified
                </span>
              </div>
              <div className="flex flex-col gap-0.5 px-4 py-3">
                <span className="flex items-center justify-between gap-2">
                  <span className="text-base font-bold">{s.name}</span>
                  <RatingBadge average={ratings.get(s.id)?.average ?? null} count={ratings.get(s.id)?.count ?? 0} />
                </span>
                {s.openNow ? (
                  <span className="flex items-center gap-1.5 text-xs font-bold text-success">
                    <span className="h-2 w-2 rounded-full bg-success" aria-hidden />
                    Open now
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5 text-xs font-bold text-danger">
                    <span className="h-2 w-2 rounded-full bg-danger" aria-hidden />
                    Closed{s.opensNext ? ` · opens ${s.opensNext}` : ""}
                  </span>
                )}
                <span className="text-sm text-fg-muted">
                  {s.kind}
                  {s.area ? ` · ${s.area}` : ""} · {s.productCount} {s.productCount === 1 ? "item" : "items"}
                </span>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

const TINTS = ["bg-accent-soft text-fg", "bg-primary-soft text-primary", "bg-surface text-fg"];

function greeting(): string {
  const hour = Number(new Intl.DateTimeFormat("en-NG", { hour: "numeric", hour12: false, timeZone: "Africa/Lagos" }).format(new Date()));
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}
