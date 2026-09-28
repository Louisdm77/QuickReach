import type { Metadata } from "next";
import Link from "next/link";
import { listShops } from "@/modules/catalog/server";
import { listCities } from "@/modules/geo/server";
import { Button, Card } from "@/ui";
import { customerOrGate } from "../_components/customer-gate";

export const metadata: Metadata = { title: "Shops" };

/** Verified businesses with an open shop, in the customer's city. */
export default async function ShopsPage({ searchParams }: PageProps<"/shop">) {
  const { actor, gate } = await customerOrGate("/shop");
  if (!actor) return gate;
  const query = await searchParams;
  const cities = (await listCities()).filter((c) => c.status === "pilot" || c.status === "live");
  const wanted = typeof query.city === "string" ? query.city : "";
  const city = cities.find((c) => c.id === wanted) ?? cities[0] ?? null;
  const search = typeof query.q === "string" ? query.q.slice(0, 60) : "";
  const shops = city ? await listShops(city.id, search || null) : [];

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">Order from a shop</h1>
        <p className="text-fg-muted">Choose a shop, add what you want, pay online, and a rider brings it to you.</p>
      </div>

      <Link href="/send/new" className="flex items-center justify-between gap-3 rounded-[var(--radius-lg)] border-2 border-primary/40 bg-primary/5 p-4">
        <span className="flex flex-col">
          <span className="font-bold">Send a package to someone</span>
          <span className="text-sm text-fg-muted">A rider collects it from you and delivers it anywhere in town.</span>
        </span>
        <span className="font-semibold text-primary">Send →</span>
      </Link>

      <form className="flex flex-col gap-2 sm:flex-row sm:items-end" role="search">
        {cities.length > 1 && (
          <label className="flex flex-col gap-1 text-sm font-medium">
            City
            <select name="city" defaultValue={city?.id} className="h-11 rounded-[var(--radius-md)] border border-border bg-bg px-3">
              {cities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {cities.length === 1 && city && <input type="hidden" name="city" value={city.id} />}
        <label className="flex flex-1 flex-col gap-1 text-sm font-medium">
          Search
          <input
            name="q"
            type="search"
            defaultValue={search}
            placeholder="Shop or item, for example shawarma"
            className="h-11 rounded-[var(--radius-md)] border border-border bg-bg px-3"
          />
        </label>
        <Button type="submit">Search</Button>
      </form>

      {!city && <p className="text-fg-muted">QuickReach isn&apos;t delivering in any city yet. Please check back soon.</p>}
      {city && shops.length === 0 && (
        <p className="text-fg-muted">{search ? `No shops in ${city.name} match "${search}".` : `No shops are open in ${city.name} yet. Please check back soon.`}</p>
      )}

      <ul className="grid gap-3 sm:grid-cols-2">
        {shops.map((s) => (
          <li key={s.slug}>
            <Link href={`/shop/${s.slug}`} className="block h-full">
              <Card className="flex h-full gap-3 transition hover:border-primary">
                <div className="h-20 w-20 shrink-0 overflow-hidden rounded-[var(--radius-md)] bg-surface">
                  {s.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- photos come from our storage
                    <img src={s.imageUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-2xl font-bold text-primary" aria-hidden>
                      {s.name.slice(0, 1)}
                    </div>
                  )}
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="font-semibold">{s.name}</p>
                  <p className="text-sm text-fg-muted">
                    {s.kind}
                    {s.area ? ` · ${s.area}` : ""}
                  </p>
                  <p className="text-xs text-fg-muted">
                    {s.productCount} {s.productCount === 1 ? "item" : "items"}
                  </p>
                </div>
              </Card>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
