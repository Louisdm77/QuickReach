import type { Metadata } from "next";
import type { Route } from "next";
import Link from "next/link";
import { listShops } from "@/modules/catalog/server";
import { listCities } from "@/modules/geo/server";
import { getProfile } from "@/modules/identity/server";
import { pushPublicKey } from "@/modules/notifications/server";
import { getMyAddress } from "@/modules/orders/server";
import { customerOrGate } from "../_components/customer-gate";
import { EmptyBox, RiderWithParcel } from "../_components/illustrations";
import { PushToggle } from "../_components/push-toggle";

export const metadata: Metadata = { title: "Discover shops" };

/** Mobile-first marketplace discovery. Existing single-store checkout and directory filters remain unchanged. */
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
        ...(home && home.city === city.name ? { latitude: home.latitude, longitude: home.longitude } : {}),
      })
    : { shops: [], total: 0, page: 1, pageSize: 24 };
  const shops = directory.shops;
  const kinds = [...new Set(shops.map((shop) => shop.kind))].slice(0, 8);
  const openShops = shops.filter((shop) => shop.openNow);
  const closedShops = shops.filter((shop) => !shop.openNow);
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
      <section className="flex flex-col gap-3">
        <Link href="/address" className="flex min-h-12 w-full items-center gap-3 rounded-2xl border border-border bg-bg px-3 py-2 shadow-sm">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
            <svg viewBox="0 0 24 24" className="h-5 w-5 fill-none stroke-current" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21Z" /><circle cx="12" cy="9.5" r="2.5" />
            </svg>
          </span>
          <span className="flex min-w-0 flex-1 flex-col text-left leading-tight">
            <span className="text-[11px] text-fg-muted">Delivering around</span>
            <span className="truncate text-sm font-bold">{home ? [home.area, home.city].filter(Boolean).join(", ") : city?.name ?? "Choose your location"}</span>
          </span>
          <span className="text-sm font-bold text-primary">Change</span>
          <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 fill-none stroke-current" strokeWidth="2.5" strokeLinecap="round" aria-hidden><path d="m8 5 7 7-7 7" /></svg>
        </Link>

        {!home && (
          <Link href="/address" className="flex items-center justify-between gap-3 rounded-2xl border border-primary/20 bg-primary-soft p-3">
            <span className="text-sm"><strong className="block">Add your delivery address</strong><span className="text-fg-muted">Find stores that can serve you.</span></span>
            <span className="shrink-0 text-sm font-bold text-primary">Add address →</span>
          </Link>
        )}
        {home && pushKey && <PushToggle publicKey={pushKey} variant="banner" reason="Get updates when your order or package moves." />}

        <div className="relative isolate overflow-hidden rounded-[26px] bg-primary-soft px-5 py-6 sm:px-7 sm:py-8">
          <div className="relative z-[1] max-w-[72%] sm:max-w-[60%]">
            <p className="mb-2 text-[10px] font-extrabold uppercase tracking-[0.16em] text-primary">Deliverr marketplace</p>
            <h1 className="text-[32px] leading-[1.04] sm:text-[42px]">Shop Local.<br /><span className="text-primary">Get it Fast.</span></h1>
            <p className="mt-3 text-sm leading-relaxed text-fg-muted sm:text-base">Discover great stores near you and get what you need delivered.</p>
            <Link href="#store-list" className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-full bg-primary px-5 text-sm font-bold text-primary-fg shadow-sm">Start shopping <span aria-hidden>→</span></Link>
          </div>
          <div className="pointer-events-none absolute -right-8 -bottom-10 flex h-56 w-56 items-center justify-center rounded-full bg-white/55 sm:right-3 sm:h-64 sm:w-64">
            <div className="absolute h-40 w-40 rounded-full border-[18px] border-primary/10 sm:h-48 sm:w-48" />
            <svg viewBox="0 0 220 180" className="relative h-40 w-44 text-primary sm:h-48 sm:w-52" fill="none" aria-hidden>
              <path d="M28 126h148" stroke="currentColor" strokeWidth="7" strokeLinecap="round" opacity=".16" />
              <circle cx="68" cy="132" r="23" fill="#fff" stroke="currentColor" strokeWidth="8" />
              <circle cx="161" cy="132" r="23" fill="#fff" stroke="currentColor" strokeWidth="8" />
              <path d="m68 132 29-48h39l25 48H68Zm29-48-14-22h28l15 22m-30 0 18 48m-3-48h33" stroke="currentColor" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M108 29h44l-5 39h-44l5-39Z" fill="#fff" stroke="currentColor" strokeWidth="7" strokeLinejoin="round" />
              <path d="M119 29v-9h22v9" stroke="currentColor" strokeWidth="7" strokeLinecap="round" />
              <path d="M119 45h17" stroke="#6941b8" strokeWidth="5" strokeLinecap="round" />
              <path d="m177 44 7-9m-2 26 12-2" stroke="currentColor" strokeWidth="6" strokeLinecap="round" />
            </svg>
          </div>
        </div>

        <form className="flex flex-col gap-2 sm:flex-row" role="search">
          {cities.length > 1 ? (
            <label className="flex min-h-12 items-center rounded-full border border-border bg-bg px-4 text-sm font-semibold text-fg shadow-sm sm:min-w-36"><span className="sr-only">City</span><select name="city" defaultValue={city?.id} aria-label="City" className="w-full bg-transparent outline-none">{cities.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          ) : city && <input type="hidden" name="city" value={city.id} />}
          <label className="relative flex-1">
            <span className="sr-only">Search stores, products or services</span>
            <svg viewBox="0 0 24 24" className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 fill-none stroke-fg-muted" strokeWidth="2.2" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input name="q" type="search" defaultValue={search} placeholder="Search stores, products or services..." className="min-h-12 w-full rounded-full border border-border bg-bg pl-11 pr-4 text-sm text-fg shadow-sm outline-none focus:border-primary" />
          </label>
          <button type="submit" className="min-h-12 rounded-full bg-primary px-6 text-sm font-bold text-primary-fg shadow-sm">Search</button>
        </form>
      </section>

      {kinds.length > 0 && (
        <section className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between gap-2"><h2 className="text-lg font-extrabold">Shop by category</h2><span className="text-xs text-fg-muted">Explore</span></div>
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
            {kinds.map((kind) => (
              <Link key={kind} href={categoryHref(kind)} className={`flex min-w-[104px] shrink-0 flex-col items-center gap-2 rounded-2xl border px-3 py-3 text-center text-xs font-bold transition ${search === kind ? "border-primary bg-primary-soft text-primary" : "border-border bg-bg text-fg"}`}>
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-primary-soft text-xl" aria-hidden>{categoryIcon(kind)}</span>
                <span className="max-w-24 truncate">{kind}</span>
              </Link>
            ))}
            <Link href={`/shop${cityParam ? `?${cityParam}` : ""}` as Route} className="flex min-w-[88px] shrink-0 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border px-3 py-3 text-xs font-bold text-primary"><span className="text-2xl" aria-hidden>＋</span>All stores</Link>
          </div>
        </section>
      )}

      <section id="store-list" className="flex flex-col gap-5 scroll-mt-28">
        <div className="flex items-end justify-between gap-3">
          <div><p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-primary">{city?.name ?? "Your area"}</p><h2 className="text-2xl font-extrabold">{search ? `Results for “${search}”` : "Stores near you"}</h2><p className="mt-1 text-xs text-fg-muted">{directory.total ? `Showing ${firstResult}–${lastResult} of ${directory.total} stores` : "Discover local businesses on Deliverr"}</p></div>
          {search && <Link href={`/shop${cityParam ? `?${cityParam}` : ""}` as Route} className="text-xs font-bold text-primary">Clear search</Link>}
        </div>

        {!city && <p className="rounded-2xl border border-border bg-bg p-5 text-sm text-fg-muted">Deliverr isn&apos;t delivering in any city yet. Please check back soon.</p>}
        {city && shops.length === 0 && <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border bg-bg p-8 text-center text-sm text-fg-muted"><EmptyBox /><p>{search ? `No stores in ${city.name} match “${search}”. Try another search or category.` : `No stores are listed in ${city.name} yet. Please check back soon.`}</p></div>}

        {openShops.length > 0 && <ShopSection title="Open now" subtitle="Ready to take your order" shops={openShops} />}
        {closedShops.length > 0 && <ShopSection title="Opening later" subtitle="These stores will open soon" shops={closedShops} />}
        {totalPages > 1 && (
          <nav aria-label="Store pages" className="flex items-center justify-between gap-3 border-t border-border pt-4">
            {directory.page > 1 ? <Link href={pageHref(directory.page - 1)} className="flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-bold">← Previous</Link> : <span />}
            <span className="text-xs text-fg-muted">Page {directory.page} of {totalPages}</span>
            {directory.page < totalPages ? <Link href={pageHref(directory.page + 1)} className="flex min-h-11 items-center rounded-full bg-primary px-5 text-sm font-bold text-primary-fg">Next →</Link> : <span />}
          </nav>
        )}
      </section>

      <Link href="/send/new" className="flex items-center gap-3 rounded-2xl border border-border bg-bg p-4">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-fg"><RiderWithParcel /></span>
        <span className="min-w-0 flex-1"><strong className="block text-sm">Need to send a package?</strong><span className="text-xs text-fg-muted">Send something to someone nearby.</span></span>
        <span className="text-lg font-bold text-primary" aria-hidden>→</span>
      </Link>
    </>
  );
}

function ShopSection({ title, subtitle, shops }: { title: string; subtitle: string; shops: Awaited<ReturnType<typeof listShops>>["shops"] }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2"><div><h3 className="text-lg font-extrabold">{title}</h3><p className="text-xs text-fg-muted">{subtitle}</p></div><span className="rounded-full bg-primary-soft px-3 py-1 text-xs font-bold text-primary">{shops.length}</span></div>
      <ul className="-mx-4 grid auto-cols-[minmax(270px,84%)] grid-flow-col gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid-flow-row sm:grid-cols-2 sm:overflow-visible sm:px-0">
        {shops.map((shop) => <ShopCard key={shop.slug} shop={shop} />)}
      </ul>
    </section>
  );
}

function ShopCard({ shop }: { shop: Awaited<ReturnType<typeof listShops>>["shops"][number] }) {
  return (
    <li className="min-w-0">
      <Link href={`/shop/${shop.slug}` as Route} className="group flex h-full min-h-[150px] gap-3 overflow-hidden rounded-2xl border border-border bg-bg p-3 shadow-sm transition hover:border-primary/40 hover:shadow-md">
        <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-xl bg-primary-soft">
          {shop.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- shop photos are served from configured storage.
            <img src={shop.imageUrl} alt="" loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]" />
          ) : <span className="flex h-full w-full items-center justify-center font-display text-4xl font-extrabold text-primary/60" aria-hidden>{shop.name.slice(0, 1)}</span>}
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-start justify-between gap-2"><h4 className="line-clamp-2 text-sm font-extrabold leading-snug">{shop.name}</h4><span className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-bold ${shop.openNow ? "bg-emerald-50 text-success" : "bg-surface text-fg-muted"}`}>{shop.openNow ? "Open" : "Closed"}</span></div>
          <p className="mt-1 truncate text-xs text-fg-muted">{shop.kind}{shop.area ? ` · ${shop.area}` : ""}</p>
          <p className="mt-1 text-[11px] text-fg-muted">{shop.productCount} {shop.productCount === 1 ? "product" : "products"}{shop.distanceKm !== null ? ` · ${shop.distanceKm} km` : ""}</p>
          <div className="mt-auto flex items-center justify-between gap-2 border-t border-border pt-2 text-xs"><span className="truncate text-fg-muted">{shop.openNow ? "Available now" : shop.opensNext ? `Opens ${shop.opensNext}` : "View store"}</span><span className="shrink-0 font-bold text-primary">Shop →</span></div>
        </div>
      </Link>
    </li>
  );
}

function categoryIcon(kind: string) {
  const value = kind.toLowerCase();
  if (value.includes("food") || value.includes("restaurant") || value.includes("drink")) return "🍽️";
  if (value.includes("grocery") || value.includes("market")) return "🛒";
  if (value.includes("pharmacy") || value.includes("health")) return "✚";
  if (value.includes("fashion") || value.includes("cloth")) return "👕";
  if (value.includes("beauty")) return "✦";
  if (value.includes("electronics") || value.includes("tech")) return "⌁";
  if (value.includes("home")) return "⌂";
  if (value.includes("gift")) return "🎁";
  return "▦";
}
