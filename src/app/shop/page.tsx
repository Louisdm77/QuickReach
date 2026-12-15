import type { Metadata } from "next";
import type { Route } from "next";
import Link from "next/link";
import { listShops } from "@/modules/catalog/server";
import { listCities } from "@/modules/geo/server";
import { getProfile } from "@/modules/identity/server";
import { pushPublicKey } from "@/modules/notifications/server";
import { getMyAddress } from "@/modules/orders/server";
import { customerOrGate } from "../_components/customer-gate";
import { EmptyBox, RiderWithParcel, ShoppingBag } from "../_components/illustrations";
import { PushToggle } from "../_components/push-toggle";

export const metadata: Metadata = { title: "Discover shops" };

/** Marketplace home: discover verified shops while preserving the existing single-shop checkout. */
export default async function ShopsPage({ searchParams }: PageProps<"/shop">) {
  const { actor, gate } = await customerOrGate("/shop");
  if (!actor) return gate;
  const query = await searchParams;
  const cities = (await listCities()).filter((c) => c.status === "pilot" || c.status === "live");
  const wanted = typeof query.city === "string" ? query.city : "";
  const search = typeof query.q === "string" ? query.q.slice(0, 60) : "";
  const [profile, home, pushKey] = await Promise.all([
    getProfile(actor.userId),
    getMyAddress(actor),
    pushPublicKey().catch(() => null),
  ]);
  const city = cities.find((c) => c.id === wanted) ?? cities.find((c) => c.name === home?.city) ?? cities[0] ?? null;
  const rawPage = typeof query.page === "string" ? Number(query.page) : 1;
  const requestedPage = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const directory = city
    ? await listShops(city.id, search || null, {
        page: requestedPage,
        ...(home && home.city === city.name
          ? { latitude: home.latitude, longitude: home.longitude }
          : {}),
      })
    : { shops: [], total: 0, page: 1, pageSize: 24 };
  const shops = directory.shops;
  const firstName = profile?.displayName.split(" ")[0] ?? "";
  const kinds = [...new Set(shops.map((s) => s.kind))].slice(0, 8);
  const openShops = shops.filter((s) => s.openNow);
  const closedShops = shops.filter((s) => !s.openNow);
  const cityParam = city ? `city=${encodeURIComponent(city.id)}` : "";
  const categoryHref = (kind: string): Route => `/shop?${cityParam}${cityParam ? "&" : ""}q=${encodeURIComponent(kind)}` as Route;
  const pageHref = (page: number): Route => {
    const params = new URLSearchParams();
    if (city) params.set("city", city.id);
    if (search) params.set("q", search);
    params.set("page", String(page));
    return `/shop?${params.toString()}` as Route;
  };
  const firstResult = directory.total === 0 ? 0 : (directory.page - 1) * directory.pageSize + 1;
  const lastResult = Math.min(directory.page * directory.pageSize, directory.total);
  const totalPages = Math.max(1, Math.ceil(directory.total / directory.pageSize));

  return (
    <>
      <section className="flex flex-col gap-4">
        <Link href="/address" className="flex w-fit max-w-full min-h-11 items-center gap-2 rounded-full border border-border bg-bg py-1.5 pl-1.5 pr-4 shadow-sm">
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
          <Link href="/address" className="flex items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-primary/20 bg-primary-soft p-4">
            <span className="flex flex-col">
              <span className="font-bold">Set your delivery address</span>
              <span className="text-sm text-fg-muted">See shops that can serve your location.</span>
            </span>
            <span className="shrink-0 font-bold text-primary">Add address →</span>
          </Link>
        )}
        {home && pushKey && <PushToggle publicKey={pushKey} variant="banner" reason="Know the moment your order or package moves on, without keeping the app open." />}

        <div className="rounded-[28px] bg-primary-soft p-5 sm:p-7">
          <p className="mb-2 text-xs font-extrabold uppercase tracking-[0.16em] text-primary">Deliverr marketplace</p>
          <h1 className="max-w-xl text-[32px] leading-[1.08] sm:text-[40px]">
            {firstName ? `Good to see you, ${firstName}.` : "Good things are closer than you think."}
          </h1>
          <p className="mt-2 max-w-lg text-sm leading-relaxed text-fg-muted sm:text-base">
            Discover trusted local stores, find what you need and get it delivered.
          </p>
          <form className="mt-5 flex flex-col gap-2 sm:flex-row" role="search">
            {cities.length > 1 ? (
              <select name="city" defaultValue={city?.id} aria-label="City" className="min-h-12 rounded-full border border-border bg-bg px-4 font-semibold text-fg">
                {cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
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
              <input name="q" type="search" defaultValue={search} placeholder="Search stores, products and more" className="min-h-12 w-full rounded-full border border-border bg-bg pl-11 pr-4 text-base text-fg outline-none focus:border-primary" />
            </label>
            <button type="submit" className="min-h-12 rounded-full bg-primary px-6 font-bold text-primary-fg shadow-sm">Search</button>
          </form>
        </div>
      </section>

      <section className="grid grid-cols-2 gap-3">
        <Link href="#shops" className="group flex min-h-28 items-center gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-4 transition hover:border-primary/40">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary-soft text-primary"><ShoppingBag /></span>
          <span className="flex flex-col gap-1"><span className="font-bold leading-tight">Shop local</span><span className="text-xs text-fg-muted">Browse stores and products</span></span>
        </Link>
        <Link href="/send/new" className="group flex min-h-28 items-center gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-4 transition hover:border-primary/40">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent-fg"><RiderWithParcel /></span>
          <span className="flex flex-col gap-1"><span className="font-bold leading-tight">Send a package</span><span className="text-xs text-fg-muted">Deliver to anyone nearby</span></span>
        </Link>
      </section>

      {kinds.length > 0 && (
        <section className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-xl font-extrabold">Explore categories</h2>
            <span className="text-xs text-fg-muted">Browse by store type</span>
          </div>
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
            <Link href={`/shop${cityParam ? `?${cityParam}` : ""}` as Route} className={`whitespace-nowrap rounded-full border px-4 py-2.5 text-sm font-bold ${search ? "border-border bg-bg text-fg" : "border-primary bg-primary text-primary-fg"}`}>All stores</Link>
            {kinds.map((kind) => (
              <Link key={kind} href={categoryHref(kind) as Route} className={`whitespace-nowrap rounded-full border px-4 py-2.5 text-sm font-bold ${search === kind ? "border-primary bg-primary text-primary-fg" : "border-border bg-bg text-fg"}`}>{kind}</Link>
            ))}
          </div>
        </section>
      )}

      <section id="shops" className="flex flex-col gap-4">
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-primary">{city?.name ?? "Your area"}</p>
            <h2 className="text-2xl font-extrabold">{search ? `Results for “${search}”` : "Discover stores"}</h2>
            <p className="mt-1 text-sm text-fg-muted">Showing ${firstResult}–${lastResult} of ${directory.total} stores{home && city?.name === home.city ? " · Nearest first" : ""}</p>
          </div>
          {search && <Link href={`/shop${cityParam ? `?${cityParam}` : ""}` as Route} className="text-sm font-bold text-primary">Clear search</Link>}
        </div>

        {!city && <p className="rounded-2xl border border-border bg-bg p-5 text-fg-muted">Deliverr isn&apos;t delivering in any city yet. Please check back soon.</p>}
        {city && shops.length === 0 && (
          <div className="flex flex-col items-center gap-2 rounded-[var(--radius-lg)] border border-dashed border-border bg-bg p-8 text-center text-fg-muted">
            <EmptyBox />
            <p>{search ? `No stores in ${city.name} match “${search}”. Try another search or category.` : `No stores are listed in ${city.name} yet. Please check back soon.`}</p>
          </div>
        )}

        {openShops.length > 0 && (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between"><h3 className="font-extrabold">Open now</h3><span className="text-xs font-semibold text-success">{openShops.length} available</span></div>
            <ul className="grid gap-3 sm:grid-cols-2">
              {openShops.map((shop, index) => <ShopCard key={shop.slug} shop={shop} index={index} />)}
            </ul>
          </div>
        )}
        {closedShops.length > 0 && (
          <div className="flex flex-col gap-3">
            <h3 className="font-extrabold">{openShops.length ? "Opening later" : "Store hours"}</h3>
            <ul className="grid gap-3 sm:grid-cols-2">
              {closedShops.map((shop, index) => <ShopCard key={shop.slug} shop={shop} index={index + openShops.length} />)}
            </ul>
          </div>
        )}
        {totalPages > 1 && (
          <nav aria-label="Store pages" className="flex items-center justify-between gap-3 border-t border-border pt-4">
            {directory.page > 1
              ? <Link href={pageHref(directory.page - 1)} className="min-h-11 rounded-full border border-border px-4 py-2 text-sm font-bold">← Previous</Link>
              : <span />}
            <span className="text-sm text-fg-muted">Page {directory.page} of {totalPages}</span>
            {directory.page < totalPages
              ? <Link href={pageHref(directory.page + 1)} className="min-h-11 rounded-full bg-primary px-4 py-2 text-sm font-bold text-primary-fg">Next →</Link>
              : <span />}
          </nav>
        )}
      </section>
    </>
  );
}

function ShopCard({ shop, index }: { shop: Awaited<ReturnType<typeof listShops>>["shops"][number]; index: number }) {
  const tints = ["bg-primary-soft text-primary", "bg-accent-soft text-accent-fg", "bg-surface text-fg"];
  return (
    <li>
      <Link href={`/shop/${shop.slug}` as Route} className="group block h-full overflow-hidden rounded-[var(--radius-lg)] border border-border bg-bg transition hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md">
        <div className={`relative flex h-36 items-center justify-center ${tints[index % tints.length]}`}>
          {shop.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- photos come from our storage
            <img src={shop.imageUrl} alt="" loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]" />
          ) : (
            <span className="font-display text-5xl font-extrabold opacity-60" aria-hidden>{shop.name.slice(0, 1)}</span>
          )}
          <span className={`absolute left-3 top-3 rounded-full px-2.5 py-1 text-[11px] font-bold ${shop.openNow ? "bg-white text-success" : "bg-white text-fg-muted"}`}>
            {shop.openNow ? "Open now" : "Closed"}
          </span>
          <span className="absolute right-3 top-3 rounded-full bg-white/95 px-2.5 py-1 text-[11px] font-bold text-fg">Verified</span>
        </div>
        <div className="flex flex-col gap-1 p-4">
          <span className="text-base font-bold">{shop.name}</span>
          <span className="text-sm text-fg-muted">{shop.kind}{shop.area ? ` · ${shop.area}` : ""}</span>
          <div className="mt-1 flex items-center justify-between gap-2 border-t border-border pt-2 text-xs text-fg-muted">
            <span>{shop.productCount} {shop.productCount === 1 ? "product" : "products"}{shop.distanceKm !== null ? ` · ${shop.distanceKm} km away` : ""}</span>
            <span className={shop.openNow ? "font-semibold text-success" : "font-semibold"}>{shop.openNow ? "Order now" : shop.opensNext ? `Opens ${shop.opensNext}` : "View store"}</span>
          </div>
        </div>
      </Link>
    </li>
  );
}
